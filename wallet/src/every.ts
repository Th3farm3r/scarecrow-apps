import { useCallback, useEffect, useState } from "react";

/** Reads something now and every so often. */
export function useEvery<T>(
  read: () => Promise<T>,
  pause: number,
  first: T,
): [T, () => Promise<void>];
export function useEvery<T>(
  read: () => Promise<T>,
  pause: number,
  first: null,
): [T | null, () => Promise<void>];
export function useEvery<T>(read: () => Promise<T>, pause: number, first: T | null) {
  const [value, setValue] = useState<T | null>(first);
  const again = useCallback(async () => setValue(await read()), [read]);
  useEffect(() => {
    again();
    const timer = setInterval(again, pause);
    return () => clearInterval(timer);
  }, [again, pause]);
  return [value, again];
}
