// The wallet's activity: what came, what went, and what mining paid.

import { ShortId } from "@scarecrow/ui";
import { useCallback, useEffect, useState } from "react";
import { useEvery } from "./every";
import { Icon } from "./icons";
import { type Entry, native, type Page } from "./native";
import { Web } from "./parts";
import { useWallet } from "./state";
import { amount, count, dayOf, many } from "./words";

/** The activity, read again whenever it may have changed. */
export function useActivity(only: Entry["kind"] | null = null) {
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
        const next = await native.activity(page, only);
        entries.push(...next.entries);
        more = next.more;
      }
      if (current) setFound({ entries, more });
    };
    read();
    return () => {
      current = false;
    };
  }, [changes, pages, only]);
  const showMore = useCallback(() => setPages((pages) => pages + 1), []);
  return { entries: found?.entries, more: found?.more ?? false, showMore };
}

const first = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A time on this computer's clock: "Today 14:05", "Dec 16, 14:05". */
export function when(time: number): string {
  const at = new Date(time * 1000);
  const clock = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round(
    (new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  if (days === 0) return `Today ${clock}`;
  if (days === 1) return `Yesterday ${clock}`;
  return `${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${clock}`;
}

function pageOf(entry: Entry): Page | null {
  if (entry.height === null) return null;
  if (entry.transaction) return { page: "transaction", of: entry.transaction };
  return { page: "block", of: entry.height };
}

function What({ entry, name }: { entry: Entry; name: string | undefined }) {
  const { status } = useWallet();
  if (entry.kind === "mined") {
    return (
      <span>
        <strong>Mining payouts</strong>
        <span className="muted under">
          {first(dayOf(entry.time))}, from {many(entry.payouts, "block")}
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
      : `${when(entry.time)}, block ${count(entry.height)}, ${many(
          Math.max(1, status.node.height - entry.height + 1),
          "confirmation",
        )}`;
  return (
    <span>
      <strong>{sent ? "Sent" : "Received"}</strong> {sent ? "to" : "from"}{" "}
      {name ? (
        <b title={entry.other ?? ""}>{name}</b>
      ) : (
        entry.other && <ShortId id={entry.other} />
      )}
      <span className="muted under">{first(where)}</span>
      {entry.note && <span className="under note">{entry.note}</span>}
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
  // A name shows only where the whole address is the contact's.
  const [contacts] = useEvery(native.contacts, 20_000, []);
  const nameOf = (address: string | null) =>
    contacts.find((contact) => contact.address === address)?.name;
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
            <span className={`entry-icon is-${entry.kind}`}>
              <Icon name={entry.kind === "mined" ? "mining" : out ? "send" : "receive"} />
            </span>
            <What entry={entry} name={nameOf(entry.other)} />
            <span className="entry-end">
              <span className={out ? "entry-amount" : "entry-amount is-in"}>
                {out ? "−" : "+"}
                {amount(total)} straw
              </span>
              {page && <Web page={page}>See it in the Barn</Web>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
