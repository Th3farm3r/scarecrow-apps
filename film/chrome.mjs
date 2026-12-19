// A Chromium window, driven through its own debugging protocol, for films of
// web pages such as the Barn. It loads nothing but the pages it is sent to.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sleep = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

export class Chrome {
  /** Opens `url` filling the screen, at twice the size, in the dark scheme. */
  static async open(program, url) {
    const port = 9222;
    const profile = mkdtempSync(join(tmpdir(), "chrome-"));
    const child = spawn(
      program,
      [
        `--user-data-dir=${profile}`,
        `--remote-debugging-port=${port}`,
        "--remote-allow-origins=*",
        "--kiosk",
        "--force-device-scale-factor=2",
        "--force-dark-mode",
        "--window-position=0,0",
        "--window-size=1920,1080",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-features=Translate,MediaRouter,OptimizationHints",
        "--hide-crash-restore-bubble",
        "--no-sandbox",
        // Without these, bars above the page warn about --no-sandbox and say
        // that this Chromium is for testing. They would shift every click.
        "--test-type",
        "--enable-automation",
        "--disable-infobars",
        "--lang=en-GB",
        url,
      ],
      { stdio: ["ignore", "ignore", "ignore"] },
    );
    let page;
    for (let tries = 0; !page; tries++) {
      if (tries > 100) throw new Error("Chromium did not open");
      await sleep(0.2);
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(
        (answer) => answer.json(),
        () => [],
      );
      page = list.find((each) => each.type === "page");
    }
    const chrome = new Chrome(child, new WebSocket(page.webSocketDebuggerUrl));
    await new Promise((done, fail) => {
      chrome.socket.onopen = done;
      chrome.socket.onerror = fail;
    });
    await chrome.until("document.readyState === 'complete'");
    return chrome;
  }

  constructor(child, socket) {
    this.child = child;
    this.socket = socket;
    this.next = 1;
    this.waiting = new Map();
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      const reply = this.waiting.get(message.id);
      if (!reply) return;
      this.waiting.delete(message.id);
      if (message.error) reply.fail(new Error(message.error.message));
      else reply.done(message.result);
    };
  }

  #send(method, params = {}) {
    const id = this.next++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((done, fail) => this.waiting.set(id, { done, fail }));
  }

  /** Runs `script`, the body of a function, in the page with `args`. */
  async run(script, ...args) {
    const { result, exceptionDetails } = await this.#send("Runtime.evaluate", {
      expression: `(function () { ${script} }).apply(null, ${JSON.stringify(args)})`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ?? "failed");
    return result.value;
  }

  /** Waits until `expression` is true in the page, at most `seconds`. */
  async until(expression, seconds = 30) {
    const end = Date.now() + seconds * 1000;
    while (!(await this.run(`return Boolean(${expression});`).catch(() => false))) {
      if (Date.now() > end) {
        const shows = await this.run(
          "return location.pathname + '\\n' + document.body.innerText.slice(0, 600);",
        ).catch((error) => String(error));
        throw new Error(`never: ${expression}\nIt shows ${shows}`);
      }
      await sleep(0.2);
    }
  }

  /** Waits until the page fills a 1920 by 1080 screen at twice the scale:
   * the film's pointer aims by that. */
  async fills() {
    await this.until(
      "innerWidth === 960 && innerHeight === 540 && devicePixelRatio === 2",
      10,
    );
  }

  /** Waits until the page's text matches `pattern`. */
  async sees(pattern, seconds = 30) {
    const test = typeof pattern === "string" ? pattern : pattern.source;
    const expression =
      typeof pattern === "string"
        ? `document.body.innerText.includes(${JSON.stringify(test)})`
        : `new RegExp(${JSON.stringify(test)}).test(document.body.innerText)`;
    await this.until(expression, seconds);
  }

  async close() {
    this.socket.close();
    this.child.kill();
  }
}
