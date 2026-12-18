// When the test network starts, in the person's own time and in UTC.

const DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" };
const TIME: Intl.DateTimeFormatOptions = {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
};

function parts(at: Date, timeZone: string | undefined) {
  return {
    day: at.toLocaleDateString("en-GB", { ...DAY, timeZone }),
    time: at.toLocaleTimeString("en-GB", { ...TIME, timeZone }),
  };
}

/**
 * "20 January at 11:00 (16:00 UTC)". `begins` is when the miner begins, a
 * moment before the minute of the start, which is what a person is told.
 */
export function startWords(begins: number, timeZone?: string): string {
  const at = new Date(Math.ceil(begins / 60) * 60 * 1000);
  const own = parts(at, timeZone);
  const utc = parts(at, "UTC");
  if (own.day === utc.day && own.time === utc.time)
    return `${utc.day} at ${utc.time} UTC`;
  if (own.day === utc.day) return `${own.day} at ${own.time} (${utc.time} UTC)`;
  return `${own.day} at ${own.time} (${utc.day}, ${utc.time} UTC)`;
}
