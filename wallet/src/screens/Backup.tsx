// What would be lost with this computer, and how it comes back.

import { useState } from "react";
import { when } from "../entries";
import { useEvery } from "../every";
import { type BackupSummary, type BackupView, type KeyCopy, native } from "../native";
import { Field, Panel, Trouble, useTask } from "../parts";
import { useWallet } from "../state";
import { Check } from "../tabs";
import { many } from "../words";

const NEEDS: [string, string][] = [
  ["Your straw and every address", "The 24 words"],
  ["What you sent, received and mined", "The 24 words. The chain has it."],
  ["Labels, contacts, notes and settings", "The 24 words and a backup file"],
];

/** "18 December 2026" */
const dateOf = (time: number) =>
  new Date(time * 1000).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/** Whether it has been about six months since the paper was looked at. */
export const paperDue = (checked: number | null) =>
  checked !== null && Date.now() / 1000 - checked > 182 * 86_400;

export function Backup() {
  const [view, read] = useEvery(native.backupView, 10_000, null);
  if (!view) return null;
  return (
    <>
      <div className="columns">
        <Paper view={view} read={read} />
        <File view={view} read={read} />
      </div>
      <Panel title="If this computer is gone">
        <dl className="needs">
          {NEEDS.map(([what, how]) => (
            <div key={what}>
              <dt>{what}</dt>
              <dd>{how}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </>
  );
}

/** Three words from the paper. The wallet never shows the right ones. */
function Paper({ view, read }: { view: BackupView; read: () => Promise<void> }) {
  const { status, unlock } = useWallet();
  const [asked, setAsked] = useState<number[]>();
  const [words, setWords] = useState<string[]>([]);
  const [said, setSaid] = useState<"right" | "wrong" | "other places">();
  const task = useTask();
  const due = paperDue(view.paper_checked);
  const ask = () =>
    task.run(async () => {
      if (status.wallet === "locked" && !(await unlock())) return;
      setWords([]);
      setSaid(undefined);
      setAsked(await native.paperPlaces());
    });
  return (
    <Panel
      title="Your 24 words"
      className="wide"
      aside={
        <span className={due ? "flag" : "flag is-good"}>
          {due ? "Look again" : "On paper"}
        </span>
      }
    >
      {asked ? (
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            task.run(async () => {
              if (words.filter((word) => word.trim()).length < asked.length)
                throw { message: "Type all three words." };
              const answer = await native.checkPaper(words);
              setWords([]);
              if (answer.right) {
                setAsked(undefined);
                setSaid("right");
                await read();
              } else if (answer.places.join() !== asked.join()) {
                setAsked(answer.places);
                setSaid("other places");
              } else setSaid("wrong");
            });
          }}
        >
          <p>
            Take your paper and type these three. The wallet says only whether they are
            right.
          </p>
          <div className="three">
            {asked.map((place, index) => (
              <Field
                key={place}
                label={`Word ${place}`}
                value={words[index] ?? ""}
                onChange={(word) =>
                  setWords(
                    asked.map((_, at) => (at === index ? word : (words[at] ?? ""))),
                  )
                }
                autoFocus={index === 0}
              />
            ))}
          </div>
          <div role="status">
            {said === "wrong" && (
              <p className="trouble">Not right. Look at the paper again.</p>
            )}
            {said === "other places" && (
              <p className="trouble">
                Not right, three times. These are three other places, so that guessing
                does not help.
              </p>
            )}
          </div>
          <Trouble of={task} />
          <div className="buttons">
            <button type="submit" className="main" disabled={task.busy}>
              Check
            </button>
            <button type="button" onClick={() => setAsked(undefined)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <p>
            They are the only thing that brings your straw back.
            {view.paper_checked !== null && (
              <>
                {" "}
                You last checked the paper{" "}
                <strong>on {dateOf(view.paper_checked)}</strong>.
              </>
            )}
          </p>
          <p className="muted">
            Paper gets lost, wet and thrown away. Twice a year the wallet asks you to
            look.
          </p>
          <div role="status">
            {said === "right" && (
              <p className="good">All three are right. Your paper is good.</p>
            )}
          </div>
          <Trouble of={task} />
          <div className="buttons">
            <button type="button" onClick={ask} disabled={task.busy}>
              Check my paper
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}

/** How the backup stands, in a word. "Up to date" only when it is. */
function flagOf(view: BackupView): [string, string] {
  if (view.trouble) return ["Not backed up", "flag is-bad"];
  if (view.held) return ["Waits for you", "flag"];
  if (view.waiting) return ["Waits for the unlock", "flag"];
  const newest = view.files[0];
  if (!newest) return ["None yet", "flag"];
  if (newest.opens === false) return ["Does not open", "flag is-bad"];
  if (newest.opens === null) return ["Locked", "flag"];
  return ["Up to date", "flag is-good"];
}

function File({ view, read }: { view: BackupView; read: () => Promise<void> }) {
  const { status, view: settings, change, unlock } = useWallet();
  const [choosing, setChoosing] = useState<string>();
  const [restoring, setRestoring] = useState(false);
  const task = useTask();
  const [flag, flagClass] = flagOf(view);
  const unlocked = async () => status.wallet !== "locked" || (await unlock());
  return (
    <Panel
      title="Backup file"
      className="wide"
      aside={<span className={flagClass}>{flag}</span>}
    >
      <p>
        Your labels, contacts, notes and settings. It holds no keys, and only your 24
        words open it. So you can keep it anywhere, also in a cloud.
      </p>
      {view.trouble && <p className="notice is-bad">{view.trouble}</p>}
      {view.held && (
        <p className="notice">
          Backups from before you restored the wallet are in this folder. Bring the newest
          one back, below, if you haven't. The wallet's own backups never push them out.
          Back up now starts afresh: after it, the newest 5 are kept, as usual.
        </p>
      )}
      {view.waiting && (
        <p className="notice">
          A change waits. It is backed up when you next unlock the wallet: only then is
          the key at hand.
        </p>
      )}
      <Check
        title="Make one after each change"
        hint={`The newest 5 are kept. There ${view.files.length === 1 ? "is" : "are"} ${many(
          view.files.length,
          "file",
        )} now.`}
        checked={settings.settings.back_up_after_changes}
        onChange={(on) => change({ back_up_after_changes: on })}
      />
      <div className="pair">
        <strong>Where</strong>
        <code>{view.folder}</code>
        {choosing === undefined ? (
          <button type="button" className="web" onClick={() => setChoosing(view.folder)}>
            Choose another folder
          </button>
        ) : (
          <form
            className="inline"
            onSubmit={(event) => {
              event.preventDefault();
              task.run(async () => {
                await native.setBackupFolder(choosing);
                setChoosing(undefined);
                await read();
              });
            }}
          >
            <Field
              label="Folder, by its whole path"
              hint="A folder that is there. Empty is the usual one, in your documents."
              value={choosing}
              onChange={setChoosing}
              code
              autoFocus
            />
            <button type="submit" className="main small">
              Use it
            </button>
            <button
              type="button"
              className="small"
              onClick={() => setChoosing(undefined)}
            >
              Cancel
            </button>
          </form>
        )}
      </div>
      <ul className="made">
        {view.files.map((file) => (
          <li key={file.name}>
            {when(file.made)}{" "}
            {file.opens === true && <span className="good">✓ opens with your words</span>}
            {file.opens === false && <span className="trouble">✗ does not open</span>}
          </li>
        ))}
      </ul>
      <Trouble of={task} />
      <div className="buttons">
        <button
          type="button"
          className="main"
          disabled={task.busy}
          onClick={() =>
            task.run(async () => {
              if (!(await unlocked())) return;
              await native.backUpNow();
              await read();
            })
          }
        >
          {task.busy ? "Backing up…" : "Back up now"}
        </button>
        <button
          type="button"
          onClick={() => setRestoring(!restoring)}
          aria-expanded={restoring}
        >
          Restore from a file
        </button>
      </div>
      {restoring && <Restore view={view} done={read} unlocked={unlocked} />}
      <details>
        <summary>A full copy, with the keys</summary>
        <FullCopy />
      </details>
    </Panel>
  );
}

/** The key file as it is, into a folder chosen each time: never the backup
 * folder by default, which may be in a cloud. */
function FullCopy() {
  const { status, unlock } = useWallet();
  const [folder, setFolder] = useState("");
  const [answer, setAnswer] = useState<KeyCopy>();
  const task = useTask();
  // Unlocked, the wallet knows whether its passphrase is long enough (Q86).
  const save = (anyway: boolean) =>
    task.run(async () => {
      if (status.wallet === "locked" && !(await unlock())) return;
      setAnswer(await native.copyKeyFile(folder, anyway));
    });
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
    >
      <p className="muted">
        This one opens with your passphrase alone. Whoever has the file and guesses the
        passphrase can spend your straw. Keep it on a stick in a drawer, never in a cloud.
      </p>
      <Field
        label="Folder for the copy, by its whole path"
        hint="A stick or another drive is best."
        value={folder}
        onChange={(value) => {
          setFolder(value);
          setAnswer(undefined);
        }}
        code
      />
      <Trouble of={task} />
      {answer?.kind === "saved" && (
        <p role="status">
          Saved as <code>{answer.path}</code>
        </p>
      )}
      {answer?.kind === "in_cloud" ? (
        <div role="alert" className="form">
          <p>
            This folder is kept in {answer.cloud}, so the copy would go to a cloud too.
            Whoever gets into that account could try your passphrase there.
          </p>
          <div className="buttons">
            <button type="button" className="small" onClick={() => setAnswer(undefined)}>
              Choose another folder
            </button>
            <button
              type="button"
              className="small"
              disabled={task.busy}
              onClick={() => save(true)}
            >
              Save it there anyway
            </button>
          </div>
        </div>
      ) : (
        <button type="submit" className="small" disabled={task.busy || !folder.trim()}>
          Save a full copy
        </button>
      )}
    </form>
  );
}

/** A file is read, what it holds is shown, and only then brought back. */
function Restore({
  view,
  done,
  unlocked,
}: {
  view: BackupView;
  done: () => Promise<void>;
  unlocked: () => Promise<boolean>;
}) {
  const newest = view.files[0];
  const [path, setPath] = useState(newest?.path ?? "");
  const [found, setFound] = useState<BackupSummary>();
  const [brought, setBrought] = useState(false);
  const task = useTask();
  return (
    <form
      className="form restore"
      onSubmit={(event) => {
        event.preventDefault();
        task.run(async () => {
          if (!(await unlocked())) return;
          if (!found) setFound(await native.peekBackup(path));
          else {
            await native.restoreBackup(path);
            setFound(undefined);
            setBrought(true);
            await done();
          }
        });
      }}
    >
      <Field
        label="Backup file, by its whole path"
        hint="The newest one here is filled in. A file from elsewhere works too."
        value={path}
        onChange={(path) => {
          setPath(path);
          setFound(undefined);
          setBrought(false);
        }}
        code
      />
      {found && (
        <div role="status" className="notice">
          <p>
            Made {when(found.made)}. It brings back {many(found.labels, "label")},{" "}
            {many(found.contacts, "contact")}, {many(found.notes, "note")},{" "}
            {many(found.addresses, "address", "addresses")} given out, and the settings of
            this app.
          </p>
          <p className="muted">
            Labels and notes in it replace those here. Contacts are added. This computer's
            folder, threads and node stay as they are.
          </p>
        </div>
      )}
      {brought && (
        <p role="status" className="good">
          Brought back.
        </p>
      )}
      <Trouble of={task} />
      <div className="buttons">
        <button type="submit" className="main small" disabled={task.busy || !path.trim()}>
          {found ? "Bring them back" : "Look inside"}
        </button>
      </div>
    </form>
  );
}
