// How often one address may ask the Barn: its pages and its API together.

import { isIPv6 } from "node:net";

/** Requests a minute, and as many at once after a pause. */
export const PER_MINUTE = 120;
/** More addresses than this are not remembered one by one. */
const MOST = 100_000;

interface Bucket {
  left: number;
  at: number;
}

/**
 * Who asks. nginx sets this header itself, so nobody can write another address
 * into it. Without it the request comes from this machine, such as the bot's.
 */
export function asker(headers: Headers): string {
  const address = headers.get("x-real-ip") ?? "this machine";
  if (!isIPv6(address)) return address;
  // Whoever has an IPv6 address has the whole /64 around it.
  const [head = "", tail] = address.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array<string>(zeros).fill("0"), ...right];
  return groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
}

/**
 * The server's one limiter. The pages' proxy and the API are built apart, but
 * run in one process, so they find it in the same place (Q95).
 */
export function sharedLimiter(): Limiter {
  const place = globalThis as { scarecrowBarnLimiter?: Limiter };
  place.scarecrowBarnLimiter ??= new Limiter(PER_MINUTE);
  return place.scarecrowBarnLimiter;
}

export class Limiter {
  private readonly buckets = new Map<string, Bucket>();

  private readonly perMinute: number;

  constructor(perMinute: number) {
    this.perMinute = perMinute;
  }

  /** 0 if `who` may go on, else the seconds to wait. */
  wait(who: string, now = Date.now()): number {
    const bucket = this.buckets.get(who) ?? { left: this.perMinute, at: now };
    const refill = ((now - bucket.at) / 60_000) * this.perMinute;
    bucket.left = Math.min(this.perMinute, bucket.left + refill);
    bucket.at = now;
    // The one who asked longest ago is first in the map, and goes first.
    this.buckets.delete(who);
    this.buckets.set(who, bucket);
    if (this.buckets.size > MOST) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }
    if (bucket.left >= 1) {
      bucket.left -= 1;
      return 0;
    }
    return Math.ceil(((1 - bucket.left) / this.perMinute) * 60);
  }
}
