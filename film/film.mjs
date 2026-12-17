// Films a real window on a virtual display. A pointer moves and presses as a
// person would. Waits are cut, and every cut is written down. What is said goes
// into a caption file, and never into the picture.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const sleep = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

/** The picture is twice as fine as the window, so that text reads on a phone. */
export const SCALE = 2;
const WIDTH = 1920;
const HEIGHT = 1080;
const X264 = "-c:v libx264 -pix_fmt yuv420p".split(" ");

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
    const place = await this.window.run(
      `const all = [...document.querySelectorAll("a, button, input, [role=switch]")];
       const one = all.find((each) => (each.innerText || each.getAttribute("aria-label") || "").trim().startsWith(arguments[0]));
       if (!one) return null;
       one.scrollIntoView({ block: "nearest", behavior: "smooth" });
       const { x, y, width, height } = one.getBoundingClientRect();
       return [x + width * 0.6, y + height * 0.6];`,
      words,
    );
    if (!place) throw new Error(`nothing is called ${words}`);
    await this.#tell(`move ${place.map((one) => Math.round(one * SCALE)).join(" ")}`);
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
    this.recorder.child.stdin.write("q");
    await this.recorder.ended;
    this.hand.stdin.end();
    const parts = this.kept.map(
      ([from, to]) => `between(t,${from.toFixed(2)},${to.toFixed(2)})`,
    );
    const filter = `select='${parts.join("+")}',setpts=N/30/TB${height ? `,scale=-2:${height}` : ""}`;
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
