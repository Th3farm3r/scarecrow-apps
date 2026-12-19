// The field: the network now, and as it was.

import { ShortId } from "@scarecrow/ui";
import { hashrate, span } from "@scarecrow/ui/words";
import { useEffect, useMemo, useRef, useState } from "react";
import { Chain, type Parts, SHARE_SECONDS, STEP, WINDOW } from "../field-chain";
import {
  cssOf,
  draw,
  find,
  onHead,
  type Plot,
  type Scene,
  type Spark,
} from "../field-draw";
import { Ask } from "../help";
import { type Bale, native, wordsOf } from "../native";
import { Title } from "../parts";
import { showSky, skyIsUp } from "../sky";
import { brief, count, many } from "../words";

const RANGES: [string, number][] = [
  ["6 hours", WINDOW],
  ["1 day", 4 * WINDOW],
  ["Everything", Number.POSITIVE_INFINITY],
];
/** From left to right. You are in the middle, and the largest is beside you. */
const ORDER = [11, 7, 9, 5, 3, 1, 0, 2, 4, 6, 8, 10, 12, 13];
const clock = (time: number) =>
  new Date(time * 1000).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/** How often the picture is drawn: often while something moves, seldom when only the wind does. */
const BUSY_MS = 40;
const QUIET_MS = 125;
/**
 * The share of one core the field may take. Where the window's whole cost can
 * be read, it is held to TOTAL; where only the field's own drawing can be
 * timed, that is held to OWN, for showing each picture costs about as much again.
 */
const TOTAL = 0.08;
const OWN = 0.05;
/** Fewer pictures a second than this, and the wind looks broken: the field
 * stands still. A share's glint, a bale and the light still move. */
const FEWEST = 8;
/** A still field is drawn when something changed, at most once a second. */
const STILL_MS = 1000;
/** When a glint is brightest, in seconds of its 1.6. */
const GLINT_PEAK = 0.8;
/** How long the light runs over the crop after a block, in seconds. */
const WAVE_S = 2.4;
/** How long the scarecrow's head is held. */
const HOLD_MS = 2000;
/** The longest the page sleeps before it looks whether anything changed. */
const LOOK_MS = 100;
/** How often the far half is drawn again when nothing else asks for it. */
const BACK_MS = 2000;

/** Pictures drawn and the time it took, for the measurement of the field's cost. */
const FIELD_COST = { frames: 0, ms: 0, backs: 0, still: false, spacing: 0, each: 0 };
Object.assign(globalThis, { fieldCost: FIELD_COST });

type Shown = {
  parts: Parts;
  addresses: Map<number, string>;
  time: number;
  work: number;
};

/** The window at the share `at`, between the two read around it. */
function shownAt(chain: Chain, at: number, live: boolean): Shown | null {
  if (live && chain.live) {
    const { parts, addresses } = chain.partsOf(chain.live);
    return { parts, addresses, time: chain.live.time, work: chain.live.work };
  }
  const [below, above] = chain.windowsAround(at);
  const one = below ?? above;
  if (!one) return null;
  const a = chain.partsOf(one);
  if (!below || !above) return { ...a, time: one.time, work: one.work };
  const b = chain.partsOf(above);
  const t = Math.max(
    0,
    Math.min(1, (at - below.height) / (above.height - below.height || 1)),
  );
  const parts: Parts = new Map();
  for (const miner of new Set([...a.parts.keys(), ...b.parts.keys()])) {
    parts.set(miner, (a.parts.get(miner) ?? 0) * (1 - t) + (b.parts.get(miner) ?? 0) * t);
  }
  return {
    parts,
    addresses: new Map([...b.addresses, ...a.addresses]),
    time: below.time + (above.time - below.time) * t,
    work: below.work + (above.work - below.work) * t,
  };
}

const overOf = (parts: Parts) => {
  for (const [miner, part] of parts) if (part > 0.5) return miner;
  return null;
};

export function FieldScreen() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const chain = useRef(new Chain()).current;
  const at = useRef(0);
  const goal = useRef<number | null>(null);
  const speed = useRef(0);
  const scene = useRef<Scene>(undefined);
  const pickedNow = useRef<Picked>(null);
  /** When the scarecrow's head began to be held, if it is held now. */
  const holding = useRef<number | null>(null);
  const newSparks = useRef<number[]>([]);
  const [shown, setShown] = useState(0);
  const [top, setTop] = useState(0);
  const [live, setLive] = useState(true);
  const liveNow = useRef(true);
  const [playing, setPlaying] = useState(0);
  const [range, setRange] = useState(1);
  const [picked, setPicked] = useState<Picked>(null);
  const [paid, setPaid] = useState<Bale>();
  const [wide, setWide] = useState(false);
  const [trouble, setTrouble] = useState<unknown>();
  const [, setRead] = useState(0);
  chain.onRead = () => setRead((read) => read + 1);
  pickedNow.current = picked;
  liveNow.current = live;

  // The tip, and the sparks of new shares: a miner whose part grew found one.
  useEffect(() => {
    let gone = false;
    let before: Parts | null = null;
    const look = async () => {
      const grew = await chain.readTip();
      if (gone) return;
      setTrouble(chain.trouble);
      if (at.current === 0 && chain.tipShare > 0) at.current = chain.tipShare;
      if (grew && chain.live) {
        const { parts } = chain.partsOf(chain.live);
        if (before) {
          for (const [miner, part] of parts) {
            if (part > (before.get(miner) ?? 0) + 1e-9) newSparks.current.push(miner);
          }
        }
        before = parts;
      }
    };
    look();
    const timer = setInterval(look, 3000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [chain]);

  useEffect(() => {
    const box = canvas.current;
    const g = box?.getContext("2d");
    const behind = document.createElement("canvas");
    const back = behind.getContext("2d", { alpha: false });
    if (!box || !g || !back) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    // Where showing a picture is costly, the field is a still picture that
    // changes with each share, as with reduced motion.
    let soft = false;
    const calm = {
      get matches() {
        return soft || reduced.matches;
      },
    };
    /** What a picture costs to draw, in milliseconds, on average. */
    let cost = 0;
    /** How long a quiet picture waits for the next, in milliseconds. */
    let spacing = QUIET_MS;
    let pictures = 0;
    let read: { seconds: number; processes: number; pictures: number } | null = null;
    let low = 0;
    // What one picture really costs, drawn and shown, sets how many there are.
    const weigh = async () => {
      const time = await native.webSeconds().catch(() => null);
      if (time === null) {
        spacing = Math.max(QUIET_MS, cost / OWN);
        read = null;
        return;
      }
      const { seconds, processes } = time;
      if (
        read?.processes === processes &&
        !soft &&
        !document.hidden &&
        pictures - read.pictures >= 3
      ) {
        const each = (seconds - read.seconds) / (pictures - read.pictures);
        const rate = TOTAL / Math.max(each, 0.0001);
        FIELD_COST.each = each;
        // Twice in a row, so that one slow moment doesn't stop the field.
        low = rate < FEWEST ? low + 1 : 0;
        if (low >= 2) soft = true;
        else spacing = Math.max(QUIET_MS, 1000 / Math.max(rate, FEWEST));
      }
      read = { seconds, processes, pictures };
      FIELD_COST.still = soft;
      FIELD_COST.spacing = spacing;
    };
    const weighing = setInterval(weigh, 3000);
    let frame = 0;
    let last = 0;
    let told = 0;
    let backAt = 0;
    let drawn = Number.NaN;
    let seen = 0;
    let roll = 0;
    let blockCame = Number.NEGATIVE_INFINITY;
    let lastBlock = 0;
    let target: Parts = new Map();
    const wide = new Map<number, number>();
    let sparks: Spark[] = [];
    let glints: Spark[] = [];
    let bird = 0;
    const birdFrom = performance.now() + 6000;
    let stillDrawn = "";
    let sleeping = 0;
    // Between pictures the page sleeps, for a frame asked for and not drawn
    // still costs the browser a pass. It looks in at least every LOOK_MS,
    // so that a click or the slider is answered at once.
    const later = (wait: number) => {
      sleeping = window.setTimeout(
        () => {
          sleeping = 0;
          frame = requestAnimationFrame(step);
        },
        Math.max(0, Math.min(LOOK_MS, wait)),
      );
    };
    const step = (ms: number) => {
      frame = 0;
      // Nothing is drawn while the window is hidden; it starts again when it shows.
      if (document.hidden) return;
      // Nor while the sky covers it.
      if (skyIsUp()) {
        later(LOOK_MS);
        return;
      }
      const end = chain.tipShare;
      if (end === 0) {
        later(LOOK_MS);
        return;
      }
      const moving =
        speed.current > 0 ||
        (goal.current !== null && Math.abs(goal.current - at.current) > 0.5) ||
        (!liveNow.current && goal.current === null && Math.abs(end - at.current) > 0.5);
      const rolling =
        Math.abs((chain.blockAt(Math.floor(at.current))?.height ?? 0) - roll) > 0.004;
      const held =
        holding.current === null ? 0 : Math.min(1, (ms - holding.current) / HOLD_MS);
      if (held >= 1) {
        holding.current = null;
        showSky(() => {});
      }
      const busy = moving || rolling || sparks.length > 0 || (bird > 0 && bird < 1);
      // A field that stands still for its cost still shows what comes: a bale
      // rolling in and the light over the crop, as smoothly as the computer
      // can, about two seconds in two minutes. A share's glint is in the one
      // picture of that share: moving, a share every ten seconds would cost
      // more than the field may.
      const coming = !reduced.matches && (rolling || (ms - blockCame) / 1000 < WAVE_S);
      // A head being held is answered at once, even where the field stands still.
      const wait =
        held > 0 || (soft && coming)
          ? BUSY_MS
          : soft
            ? STILL_MS
            : busy
              ? Math.max(BUSY_MS, spacing / 2)
              : spacing;
      if (ms - last < wait) {
        if (wait <= BUSY_MS) frame = requestAnimationFrame(step);
        else later(wait - (ms - last));
        return;
      }
      if (wait <= BUSY_MS) frame = requestAnimationFrame(step);
      else later(wait);
      const passed = Math.min(0.1, (ms - last) / 1000);
      last = ms;
      if (speed.current) {
        at.current = Math.min(end, at.current + speed.current * passed);
        if (at.current >= end) {
          speed.current = 0;
          goal.current = null;
          setPlaying(0);
          setLive(true);
        }
      } else {
        const way = (goal.current ?? end) - at.current;
        at.current +=
          calm.matches || Math.abs(way) < 0.01 ? way : way * Math.min(1, passed * 3.4);
      }
      bird = calm.matches
        ? Number(ms > birdFrom)
        : Math.max(0, Math.min(1, bird + (ms > birdFrom ? 1 : -1.6) * passed));
      const whole = Math.floor(at.current + 0.02);
      const isLive = liveNow.current && goal.current === null && speed.current === 0;
      const now = shownAt(chain, whole, isLive);
      if (now) target = now.parts;
      chain.balesAround(whole);
      if (isLive) {
        const fresh = newSparks.current.splice(0);
        for (const miner of fresh) {
          if (sparks.length < 6) sparks.push({ miner, place: whole, age: 0 });
        }
        // Standing still, the newest glints are shown at their brightest.
        if (fresh.length > 0) {
          glints = fresh
            .slice(0, 6)
            .map((miner) => ({ miner, place: whole, age: GLINT_PEAK }));
        }
      } else newSparks.current.length = 0;
      const newest = chain.blockAt(whole);
      const height = newest?.height ?? 0;
      if (height > lastBlock && lastBlock > 0 && whole - seen < 30) {
        if (goal.current === null || (speed.current > 0 && speed.current < 60)) {
          blockCame = ms;
          if (newest) setPaid(newest);
        }
      }
      lastBlock = height;
      seen = whole;
      sparks = sparks
        .map((spark) => ({ ...spark, age: spark.age + passed }))
        .filter(({ age }) => age < 1.6);
      const far = height - roll;
      roll =
        reduced.matches || roll === 0
          ? height
          : Math.abs(far) > 14
            ? height - Math.sign(far) * 14
            : Math.abs(far) < 0.003
              ? height
              : roll + far * Math.min(1, passed * 2.6);

      // The plots' edges move gently to where they belong.
      const ease = calm.matches ? 1 : Math.min(1, passed * 3);
      let sum = 0;
      for (const miner of ORDER) {
        const was = wide.get(miner) ?? 0;
        const next = was + ((target.get(miner) ?? 0) - was) * ease;
        wide.set(miner, next);
        sum += next;
      }
      let from = 0;
      const plots: Plot[] = [];
      for (const miner of ORDER) {
        const part = (wide.get(miner) ?? 0) / (sum || 1);
        if (part > 0.001) plots.push({ miner, from, to: from + part });
        from += part;
      }

      const ratio = Math.min(1.5, devicePixelRatio || 1);
      const W = box.clientWidth;
      const H = box.clientHeight;
      if (box.width !== Math.round(W * ratio) || box.height !== Math.round(H * ratio)) {
        box.width = Math.round(W * ratio);
        box.height = Math.round(H * ratio);
        stillDrawn = "";
      }
      const since = (ms - blockCame) / 1000;
      const picture: Scene = {
        at: at.current + 0.02,
        time: now?.time ?? Date.now() / 1000,
        yours: (block) => chain.bale(block)?.yours ?? false,
        shareOf: (block) => chain.bale(block)?.share_height,
        now: calm.matches ? 0 : ms / 1000,
        plots,
        roll,
        wave: since < WAVE_S && !reduced.matches ? since : null,
        sparks: reduced.matches ? [] : soft ? glints : sparks,
        picked: pickedNow.current,
        // Red goes with the plot as drawn, so that it agrees with its sign.
        over: plots.find(({ from, to }) => to - from > 0.5)?.miner ?? null,
        still: calm.matches,
        held: held >= 1 ? 0 : held,
        bird,
      };
      scene.current = picture;
      // Standing still, a picture that would be the same is not drawn again.
      if (calm.matches && !coming) {
        const key = JSON.stringify([
          whole,
          height,
          plots,
          picture.picked,
          W,
          H,
          bird,
          held,
        ]);
        if (key === stillDrawn) return;
        stillDrawn = key;
      }
      const began = performance.now();
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      // The far half changes so little that it is drawn now and then.
      if (
        Math.abs(at.current - drawn) > 2 ||
        ms - backAt > BACK_MS ||
        behind.width !== box.width ||
        behind.height !== box.height
      ) {
        if (behind.width !== box.width || behind.height !== box.height) {
          behind.width = box.width;
          behind.height = box.height;
        }
        back.setTransform(ratio, 0, 0, ratio, 0, 0);
        draw(back, W, H, picture, "back");
        FIELD_COST.backs += 1;
        backAt = ms;
        drawn = at.current;
      }
      g.drawImage(behind, 0, 0, W, H);
      draw(g, W, H, picture, "front");
      const took = performance.now() - began;
      cost = cost === 0 ? took : cost * 0.9 + took * 0.1;
      pictures += 1;
      FIELD_COST.frames += 1;
      FIELD_COST.ms += took;
      if (whole !== told) {
        told = whole;
        setShown(whole);
        setTop(end);
      }
    };
    const again = () => {
      if (!document.hidden && frame === 0 && sleeping === 0)
        frame = requestAnimationFrame(step);
    };
    document.addEventListener("visibilitychange", again);
    frame = requestAnimationFrame(step);
    return () => {
      clearInterval(weighing);
      document.removeEventListener("visibilitychange", again);
      cancelAnimationFrame(frame);
      clearTimeout(sleeping);
    };
  }, [chain]);

  useEffect(() => {
    if (paid === undefined) return;
    const timer = setTimeout(() => setPaid(undefined), 4000);
    return () => clearTimeout(timer);
  }, [paid]);
  useEffect(() => {
    const out = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setPicked(null);
      setWide(false);
    };
    addEventListener("keydown", out);
    return () => removeEventListener("keydown", out);
  }, []);

  const go = (to: number | null) => {
    speed.current = 0;
    goal.current = to;
    setPlaying(0);
    setLive(to === null);
    setPicked(null);
    setPaid(undefined);
  };
  const play = (rate: number) => {
    if (playing === rate) return go(at.current);
    if (live) at.current = Math.max(1, at.current - 720);
    goal.current = at.current;
    speed.current = rate;
    setPlaying(rate);
    setLive(false);
  };
  const now = shownAt(chain, shown, live && goal.current === null);
  const parts = now?.parts ?? new Map<number, number>();
  const mine = parts.get(0) ?? 0;
  const over = overOf(parts);
  const from = Math.max(1, Math.round(top - (RANGES[range]?.[1] ?? 0)));
  const topTime = chain.live?.time ?? now?.time ?? 0;
  const ago = now ? topTime - now.time : 0;
  const newest = chain.blockAt(shown);

  return (
    <div className={wide ? "field-screen is-wide" : "field-screen"}>
      <div className="title-row">
        <Title>The field</Title>
        <Ask page="pool" at="shares">
          Each miner has a plot, as wide as their part of the last 2,160 shares. The next
          block pays by it. The bales are the newest blocks, and a golden band marks one
          you found.
        </Ask>
        <button type="button" className="small" onClick={() => setWide(true)}>
          Fill the window
        </button>
      </div>
      {(top === 0 || trouble !== undefined) && (
        <p className={trouble === undefined ? "notice" : "notice is-bad"}>
          {trouble === undefined ? "The field waits for the node." : wordsOf(trouble)}
        </p>
      )}
      <div className="field-view">
        <canvas
          ref={canvas}
          role="img"
          aria-label={`Farmland with ${many(parts.size, "plot")}, one for each miner. Yours is ${(mine * 100).toFixed(1)}% of it.${newest ? ` The newest block is ${count(newest.height)}.` : ""}`}
          onPointerDown={(event) => {
            if (event.button !== 0 || !scene.current) return;
            const edge = event.currentTarget.getBoundingClientRect();
            const x = event.clientX - edge.left;
            const y = event.clientY - edge.top;
            if (onHead(x, y, edge.width, edge.height) && !skyIsUp()) {
              event.currentTarget.setPointerCapture(event.pointerId);
              holding.current = performance.now();
              return;
            }
            setPicked(
              find(
                event.clientX - edge.left,
                event.clientY - edge.top,
                edge.width,
                edge.height,
                scene.current,
              ),
            );
          }}
          onPointerUp={() => {
            holding.current = null;
          }}
          onPointerCancel={() => {
            holding.current = null;
          }}
          onLostPointerCapture={() => {
            holding.current = null;
          }}
          onContextMenu={(event) => event.preventDefault()}
        />
        <div className="field-when">
          <strong>{live ? "Live" : now ? clock(now.time) : "…"}</strong>
          <span>
            {many(parts.size, "miner")}
            {!live && `, ${span(ago)} ago`}
          </span>
        </div>
        {wide && (
          <button type="button" className="field-wide" onClick={() => setWide(false)}>
            Back to the wallet
          </button>
        )}
        <div role="status">
          {paid !== undefined && !picked && (
            <p className="field-paid">
              <strong>Block {count(paid.height)}</strong>
              {paid.paid_you !== null
                ? ` paid you ${brief(String(paid.paid_you))} straw`
                : ` paid ${many(parts.size, "miner")}`}
            </p>
          )}
        </div>
        {picked && (
          <Card
            picked={picked}
            chain={chain}
            shown={now}
            over={over}
            topTime={topTime}
            close={() => setPicked(null)}
          />
        )}
      </div>
      <div className="field-time">
        <div className="buttons">
          <button
            type="button"
            className={live ? "main small" : "small"}
            onClick={() => go(null)}
          >
            Live
          </button>
          <button
            type="button"
            className="small"
            aria-pressed={playing === 12}
            onClick={() => play(12)}
          >
            {playing === 12 ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            className="small"
            aria-pressed={playing === 120}
            onClick={() => play(120)}
          >
            {playing === 120 ? "Pause" : "Play fast"}
          </button>
        </div>
        <fieldset className="pick">
          <legend className="away">How far back</legend>
          {RANGES.map(([name], index) => (
            <label key={name}>
              <input
                type="radio"
                name="range"
                checked={range === index}
                onChange={() => setRange(index)}
              />
              {name}
            </label>
          ))}
        </fieldset>
        <Past
          chain={chain}
          from={from}
          top={top}
          at={shown}
          atTime={now?.time ?? topTime}
          go={(to) => go(to >= top - 8 ? null : to)}
        />
      </div>
      {over !== null && (
        <p className="notice is-loud">
          One miner had more than half of the work here. Such a miner could undo recent
          blocks.
        </p>
      )}
    </div>
  );
}

type Picked = Scene["picked"];

function Card({
  picked,
  chain,
  shown,
  over,
  topTime,
  close,
}: {
  picked: NonNullable<Picked>;
  chain: Chain;
  shown: Shown | null;
  over: number | null;
  topTime: number;
  close: () => void;
}) {
  if ("block" in picked) {
    const bale = chain.bale(picked.block);
    return (
      <section className="field-card" aria-label="What you picked">
        <h2>Block {count(picked.block)}</h2>
        {bale && (
          <>
            <p>
              Found by {bale.yours ? <strong>you</strong> : <ShortId id={bale.finder} />},{" "}
              {span(Math.max(0, topTime - bale.time))} ago.
            </p>
            <p className="muted">
              {many(bale.transfers, "transfer")}, and a payout to everyone with a plot at
              that moment.
            </p>
          </>
        )}
        <div className="buttons">
          <button
            type="button"
            className="small"
            onClick={() => native.openPage({ page: "block", of: picked.block })}
          >
            See it in the Barn
          </button>
          <button type="button" className="small" onClick={close}>
            Close
          </button>
        </div>
      </section>
    );
  }
  const { miner } = picked;
  const part = shown?.parts.get(miner) ?? 0;
  const address = shown?.addresses.get(miner);
  return (
    <section className="field-card" aria-label="What you picked">
      <h2>
        <i style={{ background: cssOf(miner, over) }} />
        {miner === 0 ? "Your plot" : `${(part * 100).toFixed(1)}% of the field`}
      </h2>
      <p>
        {miner === 0
          ? `${(part * 100).toFixed(1)}% of the field, `
          : address && <ShortId id={address} />}{" "}
        about {count(Math.round(part * WINDOW))} shares in the last 6 hours.
      </p>
      <div className="buttons">
        {address && (
          <button
            type="button"
            className="small"
            onClick={() => native.openPage({ page: "address", of: address })}
          >
            See it in the Barn
          </button>
        )}
        <button type="button" className="small" onClick={close}>
          Close
        </button>
      </div>
    </section>
  );
}

/** The network's hashrate over time, with the slider on it. */
function Past({
  chain,
  from,
  top,
  at,
  atTime,
  go,
}: {
  chain: Chain;
  from: number;
  top: number;
  at: number;
  atTime: number;
  go: (to: number) => void;
}) {
  const steps = 160;
  // The line is read at whole steps, so that playing back finds them kept.
  const begin = Math.max(STEP, Math.floor(from / STEP) * STEP);
  const end = Math.max(begin + STEP, Math.floor(top / STEP) * STEP);
  const heights = useMemo(() => {
    const all = Array.from(
      { length: steps + 1 },
      (_, i) => Math.round((begin + ((end - begin) * i) / steps) / STEP) * STEP,
    );
    return [...new Set(all)];
  }, [begin, end]);
  chain.want(heights);
  const rates = heights.map((height) => {
    const window = chain.window(height);
    return window ? window.work / (Math.min(height, WINDOW) * SHARE_SECONDS) : null;
  });
  const most = Math.max(1, ...rates.map((rate) => rate ?? 0));
  const line = rates
    .map((rate, i) =>
      rate === null
        ? null
        : `${(i / Math.max(1, heights.length - 1)) * 1000},${56 - (rate / most) * 50}`,
    )
    .filter(Boolean)
    .join(" ");
  const first = chain.window(heights[0] ?? begin);
  return (
    <div className="past">
      <svg viewBox="0 0 1000 56" preserveAspectRatio="none" aria-hidden="true">
        {line && <polygon points={`0,56 ${line} 1000,56`} />}
      </svg>
      <input
        type="range"
        min={from}
        max={Math.round(top)}
        value={Math.max(from, at)}
        aria-label="Go back in time"
        aria-valuetext={clock(atTime)}
        onChange={(event) => go(Number(event.target.value))}
      />
      <span>{first ? clock(first.time) : "…"}</span>
      <span>Network hashrate, at most {hashrate(most)}</span>
      <span>Now</span>
    </div>
  );
}
