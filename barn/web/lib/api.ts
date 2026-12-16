// What every answer of the API has in common.

import { NoRecords } from "./database";
import { asker, Limiter, PER_MINUTE } from "./limit";

const limiter = new Limiter(PER_MINUTE);

function json(body: unknown, status: number, headers: Record<string, string> = {}) {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", ...headers },
  });
}

export const wrong = (message: string, status = 400, headers?: Record<string, string>) =>
  json({ error: message }, status, headers);

/** Refuses whoever asks too often. Null for everyone else. */
export function tooOften(request: Request): Response | null {
  const wait = limiter.wait(asker(request.headers));
  if (wait === 0) return null;
  return wrong(`at most ${PER_MINUTE} requests a minute: wait ${wait} seconds`, 429, {
    "retry-after": String(wait),
  });
}

/** Answers with what `read` finds. Null means that there is no such thing. */
export async function answer(
  request: Request,
  read: () => unknown | Promise<unknown>,
): Promise<Response> {
  const refused = tooOften(request);
  if (refused) return refused;
  try {
    const found = await read();
    return found === null ? wrong("not found", 404) : json(found, 200);
  } catch (error) {
    if (error instanceof NoRecords) return wrong("the Barn has no records yet", 503);
    console.error(error);
    return wrong("something went wrong here", 500);
  }
}

/** A whole number from the query, or undefined if it is not there or is none. */
export function whole(request: Request, name: string, least: number) {
  const text = new URL(request.url).searchParams.get(name);
  if (text === null || !/^\d{1,9}$/.test(text)) return undefined;
  return Math.max(least, Number(text));
}
