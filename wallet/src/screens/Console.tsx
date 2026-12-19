// Typed questions to the node and the wallet. The native side knows each
// command by name and refuses the rest: none can send straw, show the words,
// take a passphrase or mine to somebody else's address.

import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { native, wordsOf } from "../native";

const COMMANDS: [string, string, string][] = [
  ["info", "", "The node's state: height, peers, difficulties"],
  ["block", "<height or ID>", "A block, its transfers and what it paid"],
  ["share", "<ID>", "A share and its uncles"],
  ["tx", "<ID>", "Where a transfer is"],
  ["account", "<address>", "An address's balance and what is locked"],
  ["window", "", "The payout window, summed by miner"],
  ["pool", "", "Transfers that wait for a block"],
  ["balance", "", "What you can spend, and what unlocks when"],
  ["addresses", "", "Your addresses and their labels"],
  ["history", "[from height]", "Your transfers and payouts"],
  ["mining", "[on or off]", "The miner's state, or its switch"],
  ["clear", "", "Empties this screen"],
];

type Line = { key: number; asked?: string; answer?: string; wrong?: boolean };

/** No command has more than this many parts; see the native side's console. */
const MOST_PARTS = 3;

/** The parts of a line, between spaces, commas or semicolons. */
export function partsOf(line: string): number {
  return line.split(/[\s,;]+/).filter(Boolean).length;
}

export function Commands() {
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState("");
  const [past, setPast] = useState<string[]>([]);
  const [back, setBack] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const counted = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new line scrolls to the end.
  useEffect(() => {
    const box = end.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [lines]);

  const run = async (line: string) => {
    const asked = line.trim();
    if (!asked) return;
    setText("");
    setBack(0);
    // No command has more than three parts. A longer line may be a recovery
    // phrase, numbered or with commas: whatever is in it, it is neither shown
    // nor kept, and the native side refuses it.
    const words = partsOf(asked) > MOST_PARTS;
    if (!words)
      setPast((past) => [asked, ...past.filter((one) => one !== asked)].slice(0, 50));
    if (asked === "clear") return setLines([]);
    const add = (line: Omit<Line, "key">) => {
      counted.current += 1;
      const key = counted.current;
      setLines((lines) => [...lines, { ...line, key }].slice(-200));
    };
    add({ asked: words ? "(a long line, not repeated here)" : asked });
    try {
      add({ answer: await native.console(asked) });
    } catch (error) {
      add({ answer: wordsOf(error), wrong: true });
    }
  };

  const typed = text.trim().split(" ")[0] ?? "";
  const fits = typed ? COMMANDS.filter(([name]) => name.startsWith(typed)) : [];
  const keys = (event: KeyboardEvent) => {
    const step = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
    if (step) {
      event.preventDefault();
      const now = Math.min(past.length, Math.max(0, back + step));
      setBack(now);
      setText(past[now - 1] ?? "");
    }
    if (event.key === "Tab" && fits.length === 1 && !text.includes(" ")) {
      event.preventDefault();
      setText(`${fits[0]?.[0]} `);
    }
  };
  const pick = (name: string, takes: string) => {
    if (takes && !takes.startsWith("[")) {
      setText(`${name} `);
      input.current?.focus();
    } else run(name);
  };

  return (
    <>
      <p className="notice is-loud">
        Anyone who tells you to type something here to get straw is lying. Nothing typed
        here can send straw or show your 24 words.
      </p>
      <div className="console">
        <div className="answers" role="log" aria-label="Answers">
          {lines.length === 0 && (
            <p className="muted">
              Type{" "}
              <button type="button" className="web" onClick={() => run("help")}>
                help
              </button>{" "}
              for the commands, or pick one on the right.
            </p>
          )}
          {lines.map(({ key, asked, answer, wrong }) =>
            asked ? (
              <p key={key} className="asked">
                {asked}
              </p>
            ) : (
              <div key={key} className={wrong ? "answer is-wrong" : "answer"}>
                <pre>{answer}</pre>
                {!wrong && <Copy text={answer ?? ""} />}
              </div>
            ),
          )}
          <div ref={end} />
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(text);
          }}
        >
          <label htmlFor="line">&gt;</label>
          <input
            id="line"
            ref={input}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={keys}
            aria-label="Command"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="block 7412"
          />
          <button type="submit" className="main small">
            Run
          </button>
        </form>
        <ul className="commands" aria-label="Commands">
          {COMMANDS.map(([name, takes, does]) => (
            <li key={name}>
              <button
                type="button"
                className={
                  typed && !fits.some(([one]) => one === name) ? "is-off" : undefined
                }
                onClick={() => pick(name, takes)}
              >
                <code>
                  {name} <i>{takes}</i>
                </code>
                <small>{does}</small>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="id-copy"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function Log() {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    const read = () => native.nodeLog().then(setLines);
    read();
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, []);
  return (
    <section className="panel log" aria-label="Node log">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls must take focus. */}
      <pre tabIndex={0}>{lines.slice(-200).join("\n") || "Nothing yet."}</pre>
      <Copy text={lines.join("\n")} />
    </section>
  );
}
