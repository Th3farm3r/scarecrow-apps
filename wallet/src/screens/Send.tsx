import { ShortId, TestNetworkBadge } from "@scarecrow/ui";
import { straw } from "@scarecrow/ui/words";
import { useEffect, useState } from "react";
import { useEvery } from "../every";
import { type Entry, native, type Review, wordsOf } from "../native";
import { Field, Steps, Title, Trouble, useTask, Web } from "../parts";
import { useWallet } from "../state";
import { brief, count, many } from "../words";

const STEPS = ["Details", "Review", "Sent"];

/** 8 places, so that every digit of what is signed shows. */
function exact(wisps: string): string {
  const [whole, places = ""] = straw(wisps).split(".");
  return `${whole}.${places.padEnd(8, "0")}`;
}

export function Send() {
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [review, setReview] = useState<Review>();
  const [sent, setSent] = useState<{ transaction: string; amount: string }>();
  const step = sent ? 2 : review ? 1 : 0;
  const again = () => {
    setRecipient("");
    setAmount("");
    setNote("");
    setReview(undefined);
    setSent(undefined);
  };
  return (
    <>
      <div className="title-row">
        <Title>Send</Title>
      </div>
      <Steps names={STEPS} now={step} />
      {sent ? (
        <Sent transaction={sent.transaction} amount={sent.amount} again={again} />
      ) : review ? (
        <ReviewStep
          review={review}
          setReview={setReview}
          sent={(transaction) => setSent({ transaction, amount: review.amount })}
          ask={{ recipient, amount }}
          note={note}
        />
      ) : (
        <Details
          recipient={recipient}
          setRecipient={setRecipient}
          amount={amount}
          setAmount={setAmount}
          note={note}
          setNote={setNote}
          next={setReview}
        />
      )}
    </>
  );
}

/** What the native side says of the address, as it is typed. */
function useAddressCheck(address: string) {
  const [result, setResult] = useState<{ of: string; trouble: string | null }>();
  useEffect(() => {
    if (address.trim() === "") return;
    let current = true;
    native.checkAddress(address).then(
      () => current && setResult({ of: address, trouble: null }),
      (error) => current && setResult({ of: address, trouble: wordsOf(error) }),
    );
    return () => {
      current = false;
    };
  }, [address]);
  return address.trim() !== "" && result?.of === address ? result : undefined;
}

function Details({
  recipient,
  setRecipient,
  amount,
  setAmount,
  note,
  setNote,
  next,
}: {
  recipient: string;
  setRecipient: (recipient: string) => void;
  amount: string;
  setAmount: (amount: string) => void;
  note: string;
  setNote: (note: string) => void;
  next: (review: Review) => void;
}) {
  const { status } = useWallet();
  const check = useAddressCheck(recipient);
  const task = useTask();
  return (
    <form
      className="panel form"
      onSubmit={(event) => {
        event.preventDefault();
        task.run(async () => next(await native.reviewTransfer(recipient, amount)));
      }}
    >
      <Field
        label="To"
        value={recipient}
        onChange={setRecipient}
        lines={2}
        code
        autoFocus
        wrong={Boolean(check?.trouble)}
        hint={
          <span role="status">
            {check
              ? (check.trouble ?? "✓ Valid test network address.")
              : "An address that begins with tscrw1."}
          </span>
        }
      />
      <Contacts
        recipient={recipient}
        pick={setRecipient}
        known={check?.trouble === null}
      />
      <Field
        label="Amount in straw"
        value={amount}
        onChange={setAmount}
        hint={
          status.balance
            ? `You can send ${straw(status.balance.spendable)} straw, less the fee. Up to 8 places.`
            : "Up to 8 places."
        }
      />
      <Field
        label="Note"
        value={note}
        onChange={setNote}
        hint="Only for you. It stays on this computer and never goes on the chain."
      />
      <Trouble of={task} />
      <div className="buttons">
        <button type="submit" className="main" disabled={task.busy}>
          Review
        </button>
      </div>
    </form>
  );
}

/** People you send to. A name is kept on this computer only. */
function Contacts({
  recipient,
  pick,
  known,
}: {
  recipient: string;
  pick: (address: string) => void;
  known: boolean;
}) {
  const [contacts, read] = useEvery(native.contacts, 60_000, []);
  const [name, setName] = useState<string>();
  const task = useTask();
  const now = contacts.find(({ address }) => address === recipient.trim());
  return (
    <div className="contacts">
      {contacts.map((contact) => (
        <button
          type="button"
          key={contact.address}
          className="small"
          aria-pressed={contact === now}
          onClick={() => pick(contact.address)}
        >
          {contact.name}
        </button>
      ))}
      {now && (
        <button
          type="button"
          className="web"
          disabled={task.busy}
          onClick={() =>
            task.run(async () => {
              await native.forgetContact(now.address);
              await read();
            })
          }
        >
          Forget the name {now.name}
        </button>
      )}
      {known && !now && name === undefined && (
        <button type="button" className="web" onClick={() => setName("")}>
          Keep this address under a name
        </button>
      )}
      {name !== undefined && !now && (
        <span className="inline">
          <Field label="Name" value={name} onChange={setName} autoFocus />
          <button
            type="button"
            className="main small"
            disabled={task.busy}
            onClick={() =>
              task.run(async () => {
                await native.keepContact({
                  name: name.trim() || "No name",
                  address: recipient.trim(),
                });
                await read();
                setName(undefined);
              })
            }
          >
            Keep
          </button>
        </span>
      )}
      <Trouble of={task} />
    </div>
  );
}

function ReviewStep({
  review,
  setReview,
  sent,
  ask,
  note,
}: {
  review: Review;
  setReview: (review: Review | undefined) => void;
  sent: (transaction: string) => void;
  ask: { recipient: string; amount: string };
  note: string;
}) {
  const { status, view } = useWallet();
  const [contacts] = useEvery(native.contacts, 60_000, []);
  const name = contacts.find((contact) => contact.address === review.recipient)?.name;
  const [passphrase, setPassphrase] = useState("");
  const task = useTask();
  const locked = status.wallet === "locked";

  // Locking makes the native side forget what was reviewed, so it looks again.
  const { recipient, amount } = ask;
  useEffect(() => {
    if (!locked) return;
    native.reviewTransfer(recipient, amount).then(setReview, () => setReview(undefined));
  }, [locked, recipient, amount, setReview]);

  return (
    <div className="columns">
      <form
        className="panel wide form"
        onSubmit={(event) => {
          event.preventDefault();
          task.run(async () => {
            if (locked) await native.unlock(passphrase);
            sent((await native.sendTransfer(note.trim())).transaction);
          });
        }}
      >
        <h2>Check before you send</h2>
        <div className="pair">
          <span className="muted">To</span>
          <span>
            {name && <strong className="contact-name">{name} </strong>}
            <code>{review.recipient}</code>
          </span>
        </div>
        {note.trim() && (
          <div className="pair">
            <span className="muted">Your note</span>
            <span>{note.trim()}</span>
          </div>
        )}
        <dl className="sum">
          <dt>Amount</dt>
          <dd>
            <strong>{exact(review.amount)} straw</strong>
          </dd>
          <dt>Fee, the network minimum</dt>
          <dd>{exact(review.fee)} straw</dd>
          <dt>
            <strong>Total</strong>
          </dt>
          <dd className="total">{straw(review.total)} straw</dd>
          <dt className="muted">Spendable after</dt>
          <dd className="muted">{straw(review.left)} straw</dd>
        </dl>
        {locked && (
          <Field
            label="Passphrase"
            type="password"
            value={passphrase}
            onChange={setPassphrase}
            hint={`The wallet is locked. It locks after ${many(
              view.settings.auto_lock_minutes,
              "minute",
            )} without use. Your passphrase unlocks it to sign.`}
          />
        )}
        <p>
          <strong>A send cannot be undone. Check the address.</strong>
        </p>
        <Trouble of={task} />
        <div className="buttons">
          <button type="submit" className="main" disabled={task.busy}>
            {task.busy ? "Sending…" : `Send ${straw(review.amount)} straw`}
          </button>
          <button type="button" onClick={() => setReview(undefined)} disabled={task.busy}>
            Back
          </button>
        </div>
      </form>
      <aside aria-label="Checks" className="narrow">
        <p className="panel check-card is-good">
          <span>
            <strong>Valid test network address.</strong> The checksum matches, so a typing
            mistake would have been caught.
          </span>
        </p>
        <p className="panel check-card">
          <span>
            {review.to_self
              ? "This is one of your own addresses."
              : review.sent_before
                ? "You have sent to this address before."
                : "You have not sent to this address before."}
          </span>
        </p>
        <div className="panel">
          <TestNetworkBadge />
          <p className="muted">
            Test straw has no value and is wiped when the main network begins.
          </p>
        </div>
      </aside>
    </div>
  );
}

/** Follows a transfer from the pool into a block. */
function Sent({
  transaction,
  amount,
  again,
}: {
  transaction: string;
  amount: string;
  again: () => void;
}) {
  const { status } = useWallet();
  const [entry, setEntry] = useState<Entry>();
  const changes = status.activity;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `changes` says when to read again.
  useEffect(() => {
    let current = true;
    native.activity(0).then(({ entries }) => {
      const found = entries.find(
        (entry) => entry.kind === "sent" && entry.transaction === transaction,
      );
      if (current && found) setEntry(found);
    });
    return () => {
      current = false;
    };
  }, [changes, transaction]);
  const height = entry?.height ?? null;
  const refused = entry?.refused;
  return (
    <section className="panel form" aria-labelledby="sent">
      <div role="status" className="form">
        <h2 id="sent" tabIndex={-1} ref={(heading) => heading?.focus()}>
          {refused
            ? "The node did not take it"
            : height === null
              ? "Sent to the network"
              : "It is in a block"}
        </h2>
        <p>
          {refused
            ? `${refused}. The straw is yours to send again.`
            : height === null
              ? `${brief(amount, true)} straw is waiting in the pool. It usually reaches a block within 2 minutes.`
              : `${brief(amount, true)} straw arrived in block ${count(height)}, which has ${many(
                  Math.max(1, status.node.height - height + 1),
                  "confirmation",
                )}.`}
        </p>
      </div>
      <ol className="way">
        <li>
          <strong>Signed</strong> on this computer
        </li>
        <li className={refused ? "muted" : undefined}>
          <strong>In the pool</strong>
          {height === null && !refused && ", waiting for a block"}
        </li>
        <li className={height === null ? "muted" : undefined}>
          {height === null ? "In a block" : <strong>In block {count(height)}</strong>}
        </li>
      </ol>
      <p className="muted">
        Transaction <ShortId id={transaction} />
      </p>
      <div className="buttons">
        <a className="button main" href="#home">
          Back to Home
        </a>
        <button type="button" onClick={again}>
          Send again
        </button>
        {height !== null && (
          <Web page={{ page: "transaction", of: transaction }}>See it in the Barn</Web>
        )}
      </div>
    </section>
  );
}
