// The wallet's activity: what came, what went, and what mining paid.

import { ShortId } from "@scarecrow/ui";
import { moment, straw } from "@scarecrow/ui/words";
import { useCallback, useEffect, useState } from "react";
import { type Entry, native, type Page } from "./native";
import { Web } from "./parts";
import { useWallet } from "./state";
import { count, dayOf, many } from "./words";

/** The activity, read again whenever it may have changed. */
export function useActivity() {
  const { status } = useWallet();
  const [pages, setPages] = useState(1);
  const [found, setFound] = useState<{ entries: Entry[]; more: boolean }>();
  const changes = status.activity;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `changes` says when to read again.
  useEffect(() => {
    let current = true;
    const read = async () => {
      const entries: Entry[] = [];
      let more = true;
      for (let page = 0; page < pages && more; page += 1) {
        const next = await native.activity(page);
        entries.push(...next.entries);
        more = next.more;
      }
      if (current) setFound({ entries, more });
    };
    read();
    return () => {
      current = false;
    };
  }, [changes, pages]);
  const showMore = useCallback(() => setPages((pages) => pages + 1), []);
  return { entries: found?.entries, more: found?.more ?? false, showMore };
}

function pageOf(entry: Entry): Page | null {
  if (entry.height === null) return null;
  if (entry.transaction) return { page: "transaction", of: entry.transaction };
  return { page: "block", of: entry.height };
}

function What({ entry }: { entry: Entry }) {
  const { status } = useWallet();
  if (entry.kind === "mined") {
    return (
      <span>
        <strong>Mining payouts</strong>
        <span className="muted">
          , {dayOf(entry.time)}, {many(entry.payouts, "block")}
        </span>
      </span>
    );
  }
  const sent = entry.kind === "sent";
  const where =
    entry.height === null
      ? entry.refused
        ? "not sent"
        : "waiting for a block"
      : `${moment(entry.time)}, block ${count(entry.height)}, ${many(
          Math.max(1, status.node.height - entry.height + 1),
          "confirmation",
        )}`;
  return (
    <span>
      <strong>{sent ? "Sent" : "Received"}</strong> {sent ? "to" : "from"}{" "}
      {entry.other && <ShortId id={entry.other} />}
      <span className="muted">, {where}</span>
      {entry.refused && (
        <span className="trouble">
          The node does not take it: {entry.refused}. The straw is yours to send again.
        </span>
      )}
    </span>
  );
}

export function EntryList({
  entries,
  links = false,
}: {
  entries: Entry[] | undefined;
  /** Whether each entry leads to the Barn. */
  links?: boolean;
}) {
  if (!entries) return null;
  if (entries.length === 0) {
    return (
      <p className="muted">
        Nothing yet. What you send, receive and mine is listed here.
      </p>
    );
  }
  return (
    <ul className="entries">
      {entries.map((entry) => {
        const page = links ? pageOf(entry) : null;
        const out = entry.kind === "sent";
        const total = (BigInt(entry.amount) + BigInt(entry.fee)).toString();
        return (
          <li key={entry.transaction ? `${entry.kind} ${entry.transaction}` : entry.time}>
            <What entry={entry} />
            <span className="entry-end">
              <span className="entry-amount">
                {out ? "−" : "+"}
                {straw(total)} straw
              </span>
              {page && <Web page={page}>See it in the Barn</Web>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
