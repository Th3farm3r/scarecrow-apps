// Numbers and times, as a person reads them.

const WISPS = 100_000_000n;

/** An amount in straw, from wisps. Every place is kept, up to 8. */
export function straw(wisps: string): string {
  const amount = BigInt(wisps);
  const whole = (amount / WISPS).toLocaleString("en-US");
  const places = (amount % WISPS).toString().padStart(8, "0").replace(/0+$/, "");
  return places ? `${whole}.${places}` : whole;
}

export const count = (number: number | string) =>
  (typeof number === "string" ? BigInt(number) : number).toLocaleString("en-US");

export const percent = (part: number) => `${(part * 100).toFixed(1)}%`;

/** "1 share", "2 shares". */
export const many = (number: number, one: string, more = `${one}s`) =>
  `${count(number)} ${number === 1 ? one : more}`;

export function hashrate(perSecond: number): string {
  const units = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s"];
  let value = perSecond;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(value < 10 ? 2 : 1)} ${units[unit]}`;
}

/** "2026-12-16 18:05 UTC" */
export function moment(time: number, seconds = false): string {
  const text = new Date(time * 1000).toISOString().replace("T", " ");
  return `${text.slice(0, seconds ? 19 : 16)} UTC`;
}

/** "45 seconds", "12 minutes", "3 hours", "2 days". */
export function span(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 120) return many(whole, "second");
  if (whole < 120 * 60) return many(Math.round(whole / 60), "minute");
  if (whole < 48 * 3600) return many(Math.round(whole / 3600), "hour");
  return many(Math.round(whole / 86_400), "day");
}

/** A round number at or above `value`, for the top of an axis. */
export function roundUp(value: number): number {
  const size = 10 ** Math.floor(Math.log10(value));
  return (
    [1, 2, 2.5, 5, 10].map((step) => step * size).find((top) => top >= value) ?? value
  );
}
