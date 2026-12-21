// The pieces the screens are made of.

import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { native, type Page, wordsOf } from "./native";

/** Something that takes a moment and can fail. */
export function useTask() {
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<string>();
  const run = useCallback(async (work: () => Promise<unknown>) => {
    setBusy(true);
    setTrouble(undefined);
    try {
      await work();
    } catch (error) {
      setTrouble(wordsOf(error));
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, trouble, run, setTrouble };
}

/** Says what went wrong, and a screen reader reads it at once. */
export function Trouble({ of }: { of: { trouble?: string | undefined } }) {
  return (
    <div role="alert" className="alert">
      {of.trouble && <p className="trouble">{of.trouble}</p>}
    </div>
  );
}

/** A screen's heading. It takes the focus when the screen opens. */
export function Title({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <h1 ref={heading} tabIndex={-1}>
      {children}
    </h1>
  );
}

export function Panel({
  title,
  aside,
  className,
  children,
}: {
  title: string;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`panel ${className ?? ""}`}>
      <div className="panel-head">
        <h2 id={id}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Facts({
  facts,
  className,
}: {
  facts: [string, ReactNode][];
  className?: string;
}) {
  return (
    <dl className={className ?? "facts"}>
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Field({
  label,
  hint,
  value,
  onChange,
  type = "text",
  lines,
  code,
  wrong,
  autoFocus,
}: {
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "password";
  /** More than one line. */
  lines?: number;
  /** An address or the like. */
  code?: boolean;
  wrong?: boolean;
  autoFocus?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);
  const shared = {
    id,
    ref: input,
    value,
    onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    "aria-describedby": hint ? `${id}-hint` : undefined,
    "aria-invalid": wrong || undefined,
    className: code ? "code" : undefined,
    // Nothing typed here is kept, completed or looked up by the web view.
    autoComplete: "off",
    autoCapitalize: "off",
    autoCorrect: "off",
    spellCheck: false,
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {lines ? <textarea {...shared} rows={lines} /> : <input {...shared} type={type} />}
      {hint && (
        <span id={`${id}-hint`} className="hint">
          {hint}
        </span>
      )}
    </div>
  );
}

/** A window inside the window. Escape closes it, and Tab stays in it. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const before = document.activeElement;
    if (!dialog.current?.open) dialog.current?.showModal();
    // What most people want here: to type the passphrase, or the first answer.
    const first = "input[type=password], button.main";
    dialog.current?.querySelector<HTMLElement>(first)?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  );
}

/** Opens a web page in the person's own browser. */
export function Web({ page, children }: { page: Page; children: ReactNode }) {
  const task = useTask();
  return (
    <>
      <button
        type="button"
        className="web"
        title="Opens your browser"
        onClick={() => task.run(() => native.openPage(page))}
      >
        {children}
      </button>
      <Trouble of={task} />
    </>
  );
}

export function Steps({ names, now }: { names: string[]; now: number }) {
  return (
    <ol aria-label="Steps" className="steps">
      {names.map((name, index) => (
        <li key={name} aria-current={index === now ? "step" : undefined}>
          {index + 1}. {name}
        </li>
      ))}
    </ol>
  );
}

/** The scarecrow with its straw hat. */
export function Mark() {
  return (
    <svg viewBox="0 0 200 262" className="mark" aria-hidden="true">
      <line x1="100" y1="92" x2="100" y2="250" />
      <line x1="28" y1="116" x2="172" y2="116" />
      <circle cx="100" cy="62" r="31" />
      <line x1="56" y1="34" x2="144" y2="34" />
    </svg>
  );
}

/** The fewest characters of a new passphrase, as the native side counts them (Q86). */
export const MIN_PASSPHRASE_CHARS = 8;

/**
 * Passphrase and the same again. `ok` is the passphrase once both agree and it
 * has at least {@link MIN_PASSPHRASE_CHARS} characters.
 */
export function usePassphrase(label = "Passphrase") {
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const differ = second !== "" && first !== second;
  // Characters, not UTF-16 units, as Rust's `chars` counts them.
  const short = first !== "" && [...first].length < MIN_PASSPHRASE_CHARS;
  const fields = (
    <>
      <Field
        label={label}
        type="password"
        value={first}
        onChange={setFirst}
        wrong={short}
        hint={
          short
            ? `At least ${MIN_PASSPHRASE_CHARS} characters: anyone with a copy of the key file can try short ones until one fits.`
            : `At least ${MIN_PASSPHRASE_CHARS} characters. A short sentence that only you know works well. It locks the wallet on this computer.`
        }
      />
      <Field
        label="The same again"
        type="password"
        value={second}
        onChange={setSecond}
        wrong={differ}
        hint={differ ? "The two are not the same yet." : undefined}
      />
    </>
  );
  const clear = () => {
    setFirst("");
    setSecond("");
  };
  return {
    fields,
    ok: first !== "" && !short && first === second ? first : undefined,
    clear,
  };
}

/** The 24 words in order, and a button to hide them. */
export function Words({ words }: { words: string[] }) {
  const [hidden, setHidden] = useState(false);
  const id = useId();
  return (
    <section aria-labelledby={id} className="words">
      <div className="panel-head">
        <h2 id={id}>Recovery phrase, in order</h2>
        <button type="button" onClick={() => setHidden(!hidden)}>
          {hidden ? "Show words" : "Hide words"}
        </button>
      </div>
      <ol>
        {words.map((word, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a word can come twice, and its place is what it is.
          <li key={index}>
            <span className="place">{index + 1}</span>
            <span className="word">{hidden ? "••••••" : word}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
