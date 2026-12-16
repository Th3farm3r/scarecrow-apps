"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Not more often than this, however fast shares come. */
const REFRESH_EVERY = 2000;

/** Asks the server for the page again whenever something new is on the chain. */
export function Live() {
  const router = useRouter();
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = 0;
    const refresh = () => {
      if (timer) return;
      const wait = Math.max(0, last + REFRESH_EVERY - Date.now());
      timer = setTimeout(() => {
        timer = undefined;
        last = Date.now();
        router.refresh();
      }, wait);
    };
    const stream = new EventSource("/api/events");
    let opened = false;
    stream.onopen = () => {
      setConnected(true);
      // After a break, what happened meanwhile is not told again.
      if (opened) refresh();
      opened = true;
    };
    stream.onerror = () => setConnected(false);
    for (const type of ["share", "warning", "reorganization"]) {
      stream.addEventListener(type, refresh);
    }
    return () => {
      stream.close();
      clearTimeout(timer);
    };
  }, [router]);
  return connected ? <span className="live">Live</span> : null;
}
