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

/** As `useEvery`, but a read that fails keeps the last value and says why. */
export function useReading<T>(read: () => Promise<T>, pause: number, first: T) {
  const [value, setValue] = useState<T>(first);
  const [trouble, setTrouble] = useState<unknown>();
  const again = useCallback(async () => {
    try {
      setValue(await read());
      setTrouble(undefined);
    } catch (error) {
      setTrouble(error);
    }
  }, [read]);
  useEffect(() => {
    again();
    const timer = setInterval(again, pause);
    return () => clearInterval(timer);
  }, [again, pause]);
  return { value, trouble, again };
}
