import { useEffect, useState } from "react";
import { ThemeButton } from "../App";
import { type NewWords, native } from "../native";
import {
  Field,
  Mark,
  Steps,
  Title,
  Trouble,
  usePassphrase,
  useTask,
  Words,
} from "../parts";

const STEPS = ["Your words", "Check three of them", "Passphrase"];

type Step = "welcome" | "words" | "check" | "passphrase" | "restore";

export function FirstRun() {
  const [step, setStep] = useState<Step>("welcome");
  // The words are held here until the next step, and nowhere else.
  const [made, setMade] = useState<NewWords>();
  const task = useTask();

  // A wallet opens on Home, whatever was looked at before.
  useEffect(() => {
    location.hash = "";
  }, []);

  const begin = () =>
    task.run(async () => {
      setMade(await native.beginNewWallet());
      setStep("words");
    });
  const leave = () => {
    native.cancelNewWallet();
    setMade(undefined);
    setStep("welcome");
  };

  return (
    <div className="first">
      <header>
        <div className="name">
          <Mark />
          <span>Scarecrow</span>
        </div>
        <div className="first-tools">
          <span className="network">Test network</span>
          <ThemeButton />
        </div>
      </header>
      <main key={step}>
        {step === "welcome" && (
          <>
            <Title>A wallet, a node and a miner in one.</Title>
            <p className="lede">
              Everything runs on this computer. Nobody else holds your straw, and nobody
              else can get it back for you.
            </p>
            <div className="choices">
              <button type="button" className="main" onClick={begin} disabled={task.busy}>
                Make a new wallet
              </button>
              <button type="button" onClick={() => setStep("restore")}>
                Restore one from 24 words
              </button>
            </div>
            <p className="muted">
              This is the test network. Its straw has no value, and is wiped when the main
              network begins.
            </p>
            <Trouble of={task} />
          </>
        )}
        {step === "words" && made && (
          <ShowWords
            words={made.words}
            back={leave}
            next={() => {
              setMade({ ...made, words: [] });
              setStep("check");
            }}
          />
        )}
        {step === "check" && made && (
          <CheckWords
            asked={made.asked}
            back={leave}
            next={() => setStep("passphrase")}
          />
        )}
        {step === "passphrase" && <SetPassphrase back={leave} />}
        {step === "restore" && <Restore back={() => setStep("welcome")} />}
      </main>
    </div>
  );
}

function ShowWords({
  words,
  back,
  next,
}: {
  words: string[];
  back: () => void;
  next: () => void;
}) {
  return (
    <>
      <Steps names={STEPS} now={0} />
      <div className="intro">
        <Title>These 24 words are your wallet.</Title>
        <p className="lede">
          Anyone who has them can spend your straw. Nobody can give them back if you lose
          them: not the Farmer, not the Scarecrow, not this app. Write them down now, on
          paper. You can see them again in Settings, with your passphrase.
        </p>
      </div>
      <Words words={words} />
      <ul className="advice">
        <li>Write them on paper, in order, and keep it somewhere safe.</li>
        <li>
          No screenshots, no photos, no notes apps, no email. Anything online can be
          stolen.
        </li>
        <li>
          Your passphrase only locks this computer. The words are what restore the wallet
          anywhere.
        </li>
      </ul>
      <div className="buttons">
        <button type="button" className="main" onClick={next}>
          I wrote them down
        </button>
        <button type="button" onClick={back}>
          Back
        </button>
        <span className="muted">
          Next, you will type three of them to show they are right.
        </span>
      </div>
    </>
  );
}

function CheckWords({
  asked,
  back,
  next,
}: {
  asked: number[];
  back: () => void;
  next: () => void;
}) {
  const [typed, setTyped] = useState(asked.map(() => ""));
  const task = useTask();
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        task.run(async () => {
          const words = typed.map((word) => word.trim().toLowerCase());
          if (await native.confirmWords(words)) next();
          else {
            task.setTrouble(
              "Those are not the words at these places. Look at your paper again.",
            );
          }
        });
      }}
    >
      <Steps names={STEPS} now={1} />
      <Title>Type three of your words.</Title>
      {asked.map((place, index) => (
        <Field
          key={place}
          label={`Word ${place}`}
          value={typed[index] ?? ""}
          autoFocus={index === 0}
          onChange={(word) =>
            setTyped(typed.map((old, at) => (at === index ? word : old)))
          }
        />
      ))}
      <Trouble of={task} />
      <div className="buttons">
        <button type="submit" className="main" disabled={task.busy}>
          Check
        </button>
        <button type="button" onClick={back}>
          Start again with new words
        </button>
      </div>
    </form>
  );
}

function SetPassphrase({ back }: { back: () => void }) {
  const passphrase = usePassphrase();
  const task = useTask();
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        const { ok } = passphrase;
        if (ok) task.run(() => native.createWallet(ok));
        else task.setTrouble("Type the same passphrase twice.");
      }}
    >
      <Steps names={STEPS} now={2} />
      <Title>Choose a passphrase.</Title>
      {passphrase.fields}
      <Trouble of={task} />
      <div className="buttons">
        <button type="submit" className="main" disabled={task.busy}>
          {task.busy ? "Making your wallet…" : "Make my wallet"}
        </button>
        <button type="button" onClick={back} disabled={task.busy}>
          Back
        </button>
      </div>
    </form>
  );
}

function Restore({ back }: { back: () => void }) {
  const [phrase, setPhrase] = useState("");
  const passphrase = usePassphrase("New passphrase for this computer");
  const task = useTask();
  const words = phrase.split(/\s+/).filter(Boolean);
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        const { ok } = passphrase;
        if (!ok) {
          task.setTrouble("Type the same passphrase twice.");
          return;
        }
        task.run(() => native.restoreWallet(words.join(" ").toLowerCase(), ok));
      }}
    >
      <Title>Type your 24 words.</Title>
      <p className="lede">
        In order, with spaces between them. The wallet finds your addresses and what
        happened on them by itself.
      </p>
      <Field
        label="Recovery phrase"
        value={phrase}
        onChange={setPhrase}
        lines={4}
        code
        autoFocus
        hint={`${words.length} of 24 words`}
      />
      {passphrase.fields}
      <Trouble of={task} />
      <div className="buttons">
        <button type="submit" className="main" disabled={task.busy}>
          {task.busy ? "Restoring…" : "Restore my wallet"}
        </button>
        <button type="button" onClick={back} disabled={task.busy}>
          Back
        </button>
      </div>
    </form>
  );
}
