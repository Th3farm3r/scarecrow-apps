"use client";

import { useState } from "react";

/** An ID or address, shortened in the middle. */
export function shorten(id: string): string {
  return id.length > 20 ? `${id.slice(0, 10)}…${id.slice(-6)}` : id;
}

/**
 * An ID or address with a copy button. The full value shows on hover and on
 * focus, and a screen reader reads it whole.
 */
export function ShortId({ id, href }: { id: string; href?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // The browser did not allow it. The full value can still be selected.
    }
  };
  return (
    <span className="id">
      {href ? (
        <a href={href} aria-label={id}>
          {shorten(id)}
        </a>
      ) : (
        <span>{shorten(id)}</span>
      )}
      <button type="button" className="id-copy" onClick={copy} aria-label={`Copy ${id}`}>
        {copied ? "Copied" : "Copy"}
      </button>
      <span className="id-full">{id}</span>
    </span>
  );
}
