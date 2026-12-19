// Films a real window on a virtual display. A pointer moves and presses as a
// person would. Waits are cut, and every cut is written down. What is said goes
// into a caption file, and never into the picture, with one exception: a
// panel that covers the 24 words says so.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const sleep = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

/** The picture is twice as fine as the window, so that text reads on a phone. */
export const SCALE = 2;
/** Seconds within which a page surely paints what its layout became. */
const PAINTED = 0.3;
const WIDTH = 1920;
const HEIGHT = 1080;
const X264 = "-c:v libx264 -pix_fmt yuv420p".split(" ");
/** What a panel over the 24 words says. */
export const COVERED = "Covered for this video. Never film yours.";

function run(command, args) {
  const child = spawn(command, args, { stdio: ["pipe", "inherit", "inherit"] });
  const ended = once(child, "close").then(([code]) => {
    if (code !== 0 && code !== 255) throw new Error(`${command} ended with ${code}`);
  });
  return { child, ended };
}

export class Film {
  /** `window` has `run(script, ...args)`, which runs in the page. */
  constructor(window, raw) {
    this.window = window;
    this.raw = raw;
    this.kept = [];
    this.said = [];
    /** Panels: where, and from when to when in the recording. */
    this.covers = [];
  }

  async start() {
    this.hand = spawn("python3", ["-I", here("pointer.py")], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    this.answers = createInterface({ input: this.hand.stdout })[Symbol.asyncIterator]();
    await this.#tell(`size ${WIDTH} ${HEIGHT}`);
    // The bare screen's pointer is X's cross. The wallet's sidebar sets the
    // arrow, so the pointer starts there and moves a little.
    await this.#tell("move 240 250");
    await this.#tell("move 250 255");
    await sleep(1.5);
    const grab = `-y -loglevel error -f x11grab -framerate 30 -draw_mouse 1 -video_size ${WIDTH}x${HEIGHT}`;
    this.recorder = run("ffmpeg", [
      ...grab.split(" "),
      ...["-i", process.env.DISPLAY, ...X264, "-preset", "ultrafast", "-crf", "12"],
      this.raw,
    ]);
    // The recording's first second is the moment it was started.
    this.began = Date.now() / 1000;
    this.from = 0;
    await sleep(1);
  }

  get now() {
    return Date.now() / 1000 - this.began;
  }

  async #tell(line) {
    this.hand.stdin.write(`${line}\n`);
    await this.answers.next();
  }

  pause = sleep;

  /** From here on, the captions say this. */
  say(text) {
    this.said.push({ at: this.now, text });
  }

  /** Goes to what a person would look for: a button or link by its words. */
  async to(words) {
    await this.toFound(
      `const all = [...document.querySelectorAll("a, button, input, [role=switch]")];
       return all.find((each) => (each.innerText || each.getAttribute("aria-label") || "").trim().startsWith(arguments[0]));`,
      words,
    );
  }

  /** Goes to the element that `find`, run in the page, returns. */
  async toFound(find, ...args) {
    const found = await this.window.run(
      `const one = (function () { ${find} }).apply(null, arguments);
       if (one) one.scrollIntoView({ block: "nearest", behavior: "smooth" });
       return Boolean(one);`,
      ...args,
    );
    if (!found) throw new Error(`nothing found by ${find}`);
    // Measured once the page has stopped moving.
    await this.#scrolling();
    const place = await this.window.run(
      `const one = (function () { ${find} }).apply(null, arguments);
       const { x, y, width, height } = one.getBoundingClientRect();
       return [x + width * 0.6, y + height * 0.6];`,
      ...args,
    );
    await this.#tell(`move ${place.map((one) => Math.round(one * SCALE)).join(" ")}`);
  }

  /** Presses the element that `find` returns. */
  async pressFound(find, ...args) {
    await this.toFound(find, ...args);
    await sleep(0.25);
    await this.#tell("click");
  }

  /** Scrolls the page smoothly until the element that `find` returns is at
   * its top, as a person reading on would. */
  async readOn(find, ...args) {
    await this.window.run(
      `const one = (function () { ${find} }).apply(null, arguments);
       if (one) one.scrollIntoView({ block: "start", behavior: "smooth" });`,
      ...args,
    );
    await this.#scrolling(1.2);
  }

  async press(words) {
    await this.to(words);
    await sleep(0.25);
    await this.#tell("click");
  }

  async rest(x, y) {
    await this.#tell(`move ${x} ${y}`);
  }

  /** Where the film is now, in the finished film's seconds. */
  get shown() {
    const kept = this.kept.reduce((sum, [from, to]) => sum + (to - from), 0);
    return kept + (this.now - this.from);
  }

  /** A part of the finished film, from and to its seconds, for X. */
  async excerpt(film, name, from, to) {
    const last = run("ffmpeg", [
      ...["-y", "-loglevel", "error", "-ss", from.toFixed(2), "-to", to.toFixed(2)],
      ...["-i", `${film}.mp4`, ...X264],
      ..."-preset slow -crf 20 -movflags +faststart -map_metadata -1 -fflags +bitexact -an".split(
        " ",
      ),
      `${name}.mp4`,
    ]);
    await last.ended;
  }

  /** After something else may have scrolled the page, such as a key that
   * moves the focus, the panel goes where what it covers is now. */
  async follow() {
    await this.#scrolling(0.5);
  }

  /** While the page scrolls, a panel follows what it covers. */
  async #scrolling(seconds = 0.8) {
    for (let waited = 0; waited < seconds; waited += 0.1) {
      await sleep(0.1);
      if (this.covering) await this.#place();
    }
  }

  /** Lays a solid panel over everything that `find` returns, above every
   * window, so that it never reaches the recording. One panel at a time, and
   * it follows what it covers when the page scrolls. */
  async cover(find, ...args) {
    this.covering = { find, args };
    await this.#place();
  }

  async #place() {
    const { find, args } = this.covering;
    const box = await this.window.run(
      `const all = [(function () { ${find} }).apply(null, arguments)].flat().filter(Boolean);
       if (all.length === 0) return null;
       const boxes = all.map((one) => one.getBoundingClientRect());
       const left = Math.min(...boxes.map((one) => one.left));
       const top = Math.min(...boxes.map((one) => one.top));
       return [left, top, Math.max(...boxes.map((one) => one.right)) - left,
               Math.max(...boxes.map((one) => one.bottom)) - top];`,
      ...args,
    );
    if (!box) throw new Error(`nothing to cover found by ${find}`);
    // A little beyond, so that no edge of a letter shows.
    const [left, top, width, height] = box.map((one) => Math.round(one * SCALE));
    const at = [left - 12, top - 12, width + 24, height + 24];
    const last = this.covers.at(-1);
    const open = last && last.to === Number.POSITIVE_INFINITY;
    if (open && last.at.join() === at.join()) return;
    if (open) {
      // The page paints a frame or more after its layout moves, and the panel
      // moves at once: so first it covers both places, until the page has
      // surely painted, and only then the new one.
      const left = Math.min(last.at[0], at[0]);
      const top = Math.min(last.at[1], at[1]);
      const both = [
        left,
        top,
        Math.max(last.at[0] + last.at[2], at[0] + at[2]) - left,
        Math.max(last.at[1] + last.at[3], at[1] + at[3]) - top,
      ];
      await this.#show(both);
      await sleep(PAINTED);
    }
    await this.#show(at);
  }

  async #show(at) {
    await this.#tell(`cover ${at.join(" ")}`);
    const last = this.covers.at(-1);
    if (last && last.to === Number.POSITIVE_INFINITY) {
      last.to = this.now;
      await this.#repaint();
    }
    this.covers.push({ at, from: this.now, to: Number.POSITIVE_INFINITY });
  }

  /** Where a panel was, X leaves the window's background until the page
   * paints again, which an idle page may not do for seconds. A change of
   * opacity too small to alter a pixel makes it paint everything. */
  async #repaint() {
    await this.window.run(
      `document.body.style.opacity = "0.999";
       requestAnimationFrame(() => requestAnimationFrame(() => { document.body.style.opacity = ""; }));`,
    );
  }

  async uncover() {
    this.covering = undefined;
    const last = this.covers.at(-1);
    if (last && last.to === Number.POSITIVE_INFINITY) {
      // What it covered may still be painted, though the page moved on.
      await sleep(PAINTED);
      last.to = this.now;
      await this.#tell("uncover");
      await this.#repaint();
    }
  }

  /** The panels' words, drawn onto them in the finished film: in each frame of
   * the recording, onto the panel that the frame shows. The clock that times
   * the panels runs a little ahead of the recording, so the frames decide. */
  async #coverWords() {
    if (this.covers.length === 0) return [];
    const shown = await this.#panelsShown();
    const font = execFileSync("fc-match", ["-f", "%{file}", "Liberation Sans"], {
      encoding: "utf8",
    });
    return this.covers.flatMap(({ at: [left, top, width, height] }, index) => {
      const frames = shown.get(index);
      if (!frames) return [];
      return [
        [
          `drawtext=fontfile=${font}`,
          `text='${COVERED}'`,
          "fontcolor=white",
          "fontsize=40",
          `x=${left}+(${width}-text_w)/2`,
          `y=${top}+(${height}-text_h)/2`,
          `enable='${frames.map(([from, to]) => `between(n,${from},${to})`).join("+")}'`,
        ].join(":"),
      ];
    });
  }

  /** For each panel, the runs of frames of the recording that show it: where a
   * frame shows several, as while one moves, the largest. */
  async #panelsShown() {
    const [width, height] = [WIDTH / 4, HEIGHT / 4];
    const decoder = spawn(
      "ffmpeg",
      [
        "-loglevel",
        "error",
        "-i",
        this.raw,
        "-fps_mode",
        "passthrough",
        "-vf",
        `scale=${width}:${height}:flags=neighbor`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    // Points inside each panel, away from its edges.
    const points = this.covers.map(({ at: [left, top, w, h] }) => {
      const all = [];
      for (let i = 1; i <= 5; i++) {
        for (let j = 1; j <= 3; j++) {
          all.push([
            Math.round((left + (w * i) / 6) / 4),
            Math.round((top + (h * j) / 4) / 4),
          ]);
        }
      }
      return all.filter(([x, y]) => x >= 0 && y >= 0 && x < width && y < height);
    });
    const size = width * height * 3;
    const shown = new Map();
    let frame = 0;
    let rest = Buffer.alloc(0);
    for await (const chunk of decoder.stdout) {
      rest = Buffer.concat([rest, chunk]);
      for (; rest.length >= size; rest = rest.subarray(size), frame++) {
        let best = -1;
        let area = 0;
        points.forEach((all, index) => {
          const hits = all.filter(([x, y]) => {
            const at = (y * width + x) * 3;
            return (
              Math.abs(rest[at] - 0x3b) +
                Math.abs(rest[at + 1] - 0x40) +
                Math.abs(rest[at + 2] - 0x46) <
              12
            );
          }).length;
          const [, , w, h] = this.covers[index].at;
          if (all.length > 0 && hits >= all.length * 0.8 && w * h > area) {
            best = index;
            area = w * h;
          }
        });
        if (best < 0) continue;
        const runs = shown.get(best) ?? [];
        const last = runs.at(-1);
        if (last && last[1] === frame - 1) last[1] = frame;
        else runs.push([frame, frame]);
        shown.set(best, runs);
      }
    }
    return shown;
  }

  /** Leaves out what happens meanwhile. */
  async cut(meanwhile) {
    this.kept.push([this.from, this.now]);
    const before = this.now;
    await meanwhile();
    this.from = this.now;
    return this.now - before;
  }

  async end(name, height = 0) {
    this.kept.push([this.from, this.now]);
    await this.uncover();
    this.recorder.child.stdin.write("q");
    await this.recorder.ended;
    this.hand.stdin.end();
    const parts = this.kept.map(
      ([from, to]) => `between(t,${from.toFixed(2)},${to.toFixed(2)})`,
    );
    const filter = [
      ...(await this.#coverWords()),
      `select='${parts.join("+")}',setpts=N/30/TB${height ? `,scale=-2:${height}` : ""}`,
    ].join(",");
    const last = run("ffmpeg", [
      ...["-y", "-loglevel", "error", "-i", this.raw, "-vf", filter, "-r", "30", ...X264],
      ..."-preset slow -crf 20 -movflags +faststart -map_metadata -1 -fflags +bitexact -an".split(
        " ",
      ),
      `${name}.mp4`,
    ]);
    await last.ended;
    writeFileSync(`${name}.vtt`, this.captions());
  }

  /** A moment of the recording, in the finished film. */
  #shown(moment) {
    let shown = 0;
    for (const [from, to] of this.kept) {
      if (moment >= to) shown += to - from;
      else return shown + Math.max(0, moment - from);
    }
    return shown;
  }

  captions() {
    const stamp = (seconds) => new Date(seconds * 1000).toISOString().slice(11, 23);
    const end = this.#shown(Number.POSITIVE_INFINITY);
    const lines = this.said.map(({ at, text }, n) => {
      const next = this.said[n + 1];
      return `${stamp(this.#shown(at))} --> ${stamp(next ? this.#shown(next.at) : end)}\n${text}`;
    });
    return `WEBVTT\n\n${lines.join("\n\n")}\n`;
  }
}
