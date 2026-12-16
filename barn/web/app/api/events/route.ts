import { tooOften, wrong } from "@/lib/api";
import { type Event, watcher } from "@/lib/events";
import { asker } from "@/lib/limit";

/** Streams one address may have open, and all together. */
const MOST_EACH = 10;
const MOST = 2000;
/** Something is sent this often, so that nobody on the way closes the stream. */
const PULSE = 20_000;

const open = new Map<string, number>();
let all = 0;

export function GET(request: Request) {
  const refused = tooOften(request);
  if (refused) return refused;
  const who = asker(request.headers);
  const mine = open.get(who) ?? 0;
  if (mine >= MOST_EACH || all >= MOST) return wrong("too many open streams", 429);
  open.set(who, mine + 1);
  all += 1;

  const text = new TextEncoder();
  let close = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (words: string) => {
        try {
          controller.enqueue(text.encode(words));
        } catch {
          close();
        }
      };
      const stop = watcher.listen((event: Event) => {
        const { type, ...data } = event;
        send(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
      });
      const pulse = setInterval(() => send(": still here\n\n"), PULSE);
      close = () => {
        close = () => {};
        stop();
        clearInterval(pulse);
        all -= 1;
        const left = (open.get(who) ?? 1) - 1;
        if (left > 0) open.set(who, left);
        else open.delete(who);
        try {
          controller.close();
        } catch {
          // The other side has closed it.
        }
      };
      request.signal.addEventListener("abort", () => close());
      send("retry: 5000\n\n");
    },
    cancel: () => close(),
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      // nginx passes each event on at once.
      "x-accel-buffering": "no",
    },
  });
}
