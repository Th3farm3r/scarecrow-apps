// The wallet program as a person has it, in a window that a test drives
// through WebKit's own WebDriver. Its node is the stand-in of
// testing/local-network, so that it mines without RandomX.
import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, until } from "../../barn/web/test/barn.mjs";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const programs = here(`../../${process.env.CARGO_TARGET_DIR ?? "target"}/debug`);

/** The keys of WebDriver that stand for no character. */
const KEYS = {
  Tab: "",
  Enter: "",
  Escape: "",
  Space: " ",
  ArrowLeft: "",
  ArrowRight: "",
  ArrowDown: "",
  Shift: "",
  Control: "",
  // WebDriver's codes, written out: these two are seldom pressed.
  Backspace: "\uE003",
  ArrowUp: "\uE013",
  F1: "\uE031",
};

/** Where the wallets of a test are, with the two programs side by side. */
export class Place {
  constructor() {
    this.folder = mkdtempSync(join(tmpdir(), "wallet-e2e-"));
    this.bin = join(this.folder, "bin");
    mkdirSync(this.bin);
    copyFileSync(join(programs, "scarecrow-wallet"), join(this.bin, "scarecrow-wallet"));
    copyFileSync(join(programs, "stand-in-scarecrowd"), join(this.bin, "scarecrowd"));
    // Instead of a browser: it writes down what it should open.
    const opener = join(this.bin, "xdg-open");
    writeFileSync(opener, '#!/bin/sh\necho "$1" >>"$(dirname "$0")/opened"\n');
    chmodSync(opener, 0o755);
  }

  opened() {
    const list = join(this.bin, "opened");
    return existsSync(list) ? readFileSync(list, "utf8").trim().split("\n") : [];
  }

  remove() {
    rmSync(this.folder, { recursive: true, maxRetries: 5 });
  }
}

export class Wallet {
  /**
   * Starts the wallet called `name`, with the files it has if it ran before.
   * `startsIn` plays a network that starts that many seconds later, and
   * `waitsFor`, such as `peers:20`, a miner that waits for the network. With
   * `hurries`, half an hour passes for the node in three seconds.
   */
  static async start(place, name, seed, startsIn = 0, waitsFor = "", hurries = false) {
    const wallet = new Wallet();
    try {
      await wallet.#open(place, name, seed, startsIn, waitsFor, hurries);
    } catch (error) {
      // Left alone, the driver would keep the test from ending.
      await wallet.stop().catch(() => null);
      wallet.driver?.kill("SIGKILL");
      throw new Error(`${name} does not start: ${error.message}\n${wallet.said()}`);
    }
    return wallet;
  }

  async #open(place, name, seed, startsIn, waitsFor, hurries) {
    this.place = place;
    this.name = name;
    this.home = join(place.folder, name);
    this.output = join(place.folder, `${name}.output`);
    mkdirSync(this.home, { recursive: true });
    const port = await freePort();
    this.env = {
      PATH: `${place.bin}:${process.env.PATH}`,
      DISPLAY: process.env.DISPLAY,
      // Twice as fine, for films.
      ...(process.env.GDK_SCALE
        ? {
            GDK_SCALE: process.env.GDK_SCALE,
            XCURSOR_THEME: "Adwaita",
            XCURSOR_SIZE: "48",
          }
        : {}),
      // The key to a display that asks for one, as that of xvfb-run does.
      XAUTHORITY: process.env.XAUTHORITY ?? "",
      LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH ?? "",
      // How WebKit and Mesa draw, for measuring the cost of drawing.
      ...Object.fromEntries(
        Object.entries(process.env).filter(([name]) =>
          /^(WEBKIT_|LIBGL_|LP_)/.test(name),
        ),
      ),
      // The tests' own session bus, or one that can't be reached, so that
      // nothing starts a bus of its own.
      DBUS_SESSION_BUS_ADDRESS:
        process.env.DBUS_SESSION_BUS_ADDRESS ?? "unix:path=/nonexistent/bus",
      LANG: "C.UTF-8",
      TZ: "UTC",
      HOME: this.home,
      XDG_DATA_HOME: join(this.home, "data"),
      XDG_CACHE_HOME: join(this.home, "cache"),
      XDG_CONFIG_HOME: join(this.home, "config"),
      XDG_RUNTIME_DIR: this.home,
      LOCAL_NETWORK_SEED: seed,
      LOCAL_NETWORK_STARTS_IN: String(startsIn),
      ...(waitsFor ? { LOCAL_NETWORK_WAITS_FOR: waitsFor } : {}),
      ...(hurries ? { LOCAL_NETWORK_HURRIES: "yes" } : {}),
      TAURI_AUTOMATION: "true",
      TAURI_WEBVIEW_AUTOMATION: "true",
      LIBGL_ALWAYS_SOFTWARE: "1",
      NO_AT_BRIDGE: "1",
    };
    this.driver = spawn(
      process.env.WEBKIT_DRIVER ?? "WebKitWebDriver",
      [`--port=${port}`, "--host=127.0.0.1"],
      { env: this.env, stdio: ["ignore", "pipe", "pipe"] },
    );
    const said = [];
    for (const stream of [this.driver.stdout, this.driver.stderr]) {
      stream.on("data", (data) => {
        said.push(data);
        writeFileSync(this.output, Buffer.concat(said));
      });
    }
    this.base = `http://127.0.0.1:${port}`;
    await until(
      "the driver answers",
      () => fetch(`${this.base}/status`).catch(() => null),
      20,
    );
    const { sessionId } = await this.request("POST", "/session", {
      capabilities: {
        alwaysMatch: {
          "webkitgtk:browserOptions": {
            binary: join(place.bin, "scarecrow-wallet"),
            args: [],
          },
        },
      },
    });
    this.base += `/session/${sessionId}`;
    await this.sees("Scarecrow");
    await this.front();
  }

  async request(method, path, body) {
    const response = await fetch(this.base + path, {
      method,
      headers: { "content-type": "application/json" },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
    const { value } = await response.json();
    if (!response.ok) throw new Error(`${path}: ${value.error} ${value.message}`);
    return value;
  }

  /** Runs `script`, the body of a function, in the window. */
  run(script, ...args) {
    return this.request("POST", "/execute/sync", { script, args });
  }

  /** All the text that shows. */
  text() {
    return this.run("return document.body.innerText");
  }

  /** Waits until the window shows `what`, and returns all its text. */
  async sees(what, seconds = 60) {
    const is = (text) => (what instanceof RegExp ? what.test(text) : text.includes(what));
    let text = "";
    try {
      return await until(
        `${this.name} shows ${what}`,
        async () => {
          text = await this.text();
          return is(text) && (text || " ");
        },
        seconds,
      );
    } catch (error) {
      await this.shoot("failed");
      throw new Error(`${error.message}\nIt shows:\n${text}\n${this.said()}`);
    }
  }

  async press(...keys) {
    const actions = [];
    const codes = keys.map((key) => KEYS[key] ?? key);
    // Keys named together are held together, as Control and A are.
    for (const value of codes) actions.push({ type: "keyDown", value });
    for (const value of codes.toReversed()) actions.push({ type: "keyUp", value });
    await this.request("POST", "/actions", {
      actions: [{ type: "key", id: "keyboard", actions }],
    });
  }

  /** Holds the mouse button down at a point of the window, for `ms`. */
  async hold(x, y, ms) {
    await this.request("POST", "/actions", {
      actions: [
        {
          type: "pointer",
          id: "mouse",
          parameters: { pointerType: "mouse" },
          actions: [
            {
              type: "pointerMove",
              origin: "viewport",
              x: Math.round(x),
              y: Math.round(y),
            },
            { type: "pointerDown", button: 0 },
            { type: "pause", duration: ms },
            { type: "pointerUp", button: 0 },
          ],
        },
      ],
    });
  }

  async type(text) {
    const actions = [...text].flatMap((value) => [
      { type: "keyDown", value },
      { type: "keyUp", value },
    ]);
    await this.request("POST", "/actions", {
      actions: [{ type: "key", id: "keyboard", actions }],
    });
  }

  /** The name that the focused control has for somebody who cannot see it. */
  focused() {
    return this.run(`
      const at = document.activeElement;
      if (!at || at === document.body) return "";
      const label = at.getAttribute("aria-label") ?? at.labels?.[0]?.innerText;
      return (label ?? at.innerText ?? "").trim().split("\\n")[0];
    `);
  }

  /** Presses Tab until the control called `name` has the focus. */
  async tabTo(name) {
    const is = (found) => (name instanceof RegExp ? name.test(found) : found === name);
    const seen = [];
    for (let presses = 0; presses < 80; presses += 1) {
      const found = await this.focused();
      if (seen.length > 0 && is(found)) {
        const visible = await this.run(`
          const at = document.activeElement;
          const style = getComputedStyle(at);
          return style.outlineStyle !== "none" || style.boxShadow !== "none";
        `);
        if (!visible) throw new Error(`nothing shows the focus on ${found}`);
        return;
      }
      seen.push(found);
      await this.press("Tab");
    }
    await this.shoot("failed");
    throw new Error(
      `Tab does not reach ${name}, only: ${[...new Set(seen)].join(" | ")}`,
    );
  }

  /** Goes to a button or link with Tab, and presses Enter on it. */
  async choose(name) {
    await this.tabTo(name);
    await this.press("Enter");
  }

  /** Goes to a field with Tab, empties it, and types. */
  async fill(name, text) {
    await this.tabTo(name);
    await this.press("Control", "a");
    await this.type(text);
  }

  /** Opens a screen from the sidebar. */
  async open(screen) {
    await this.choose(screen);
    await until(
      `the screen ${screen}`,
      async () => (await this.all("nav [aria-current]"))[0] === screen,
    );
  }

  /** The text of everything that `selector` finds. */
  all(selector) {
    return this.run(
      "return [...document.querySelectorAll(arguments[0])].map((one) => one.innerText)",
      selector,
    );
  }

  /** What the program and its driver wrote to the terminal. */
  said() {
    return existsSync(this.output) ? readFileSync(this.output, "utf8") : "";
  }

  /** The processes of one of this wallet's two programs. */
  processes(program = "scarecrow-wallet") {
    const own = join(this.place.bin, program);
    return readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .filter((id) => {
        try {
          const env = readFileSync(`/proc/${id}/environ`, "utf8");
          const command = readFileSync(`/proc/${id}/cmdline`, "utf8");
          return command.startsWith(own) && env.includes(`HOME=${this.home}\0`);
        } catch {
          return false;
        }
      })
      .map(Number);
  }

  /** Does to the window what a desktop can: see window.py. */
  #window(action) {
    const [own] = this.processes();
    execFileSync("python3", [here("window.py"), action, String(own)], {
      env: { ...process.env, ...this.env },
      stdio: "inherit",
    });
  }

  pressCross() {
    this.#window("close");
  }

  /** Minimises the window, or brings it back. */
  hideWindow() {
    this.#window("hide");
  }

  showWindow() {
    this.#window("show");
  }

  /** Gives this window the keyboard, when there is more than one. */
  async front() {
    this.#window("front");
    await until("the window is in front", () => this.run("return document.hasFocus()"));
  }

  /** A picture, if `SHOTS` names a folder for them. */
  async shoot(name) {
    if (!process.env.SHOTS) return;
    const picture = await this.request("GET", "/screenshot").catch(() => "");
    mkdirSync(process.env.SHOTS, { recursive: true });
    writeFileSync(
      join(process.env.SHOTS, `${this.name}-${name}.png`),
      Buffer.from(picture, "base64"),
    );
  }

  /** Ends the wallet and the node that it started, which outlives a kill. */
  async stop() {
    const processes = [...this.processes(), ...this.processes("scarecrowd")];
    for (const id of processes) process.kill(id, "SIGTERM");
    await this.request("DELETE", "").catch(() => null);
    await until("the wallet ends", () => this.processes().length === 0, 30);
    this.driver.kill();
  }
}

/** Every file of a folder, with what is in it. */
export function* filesOf(folder) {
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    yield [path, readFileSync(path)];
  }
}
