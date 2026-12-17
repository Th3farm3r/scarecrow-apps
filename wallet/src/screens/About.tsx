import { useEffect, useState } from "react";
import { native } from "../native";
import { Panel, Title, Trouble, useTask, Web } from "../parts";
import { useWallet } from "../state";

type Programs = Awaited<ReturnType<typeof native.about>>;
type Update = Awaited<ReturnType<typeof native.checkForUpdates>>;

export function About() {
  const { status } = useWallet();
  const [programs, setPrograms] = useState<Programs>();
  useEffect(() => {
    native.about().then(setPrograms);
  }, []);
  return (
    <>
      <Title>About</Title>
      <p className="do-not">Do not buy straw.</p>
      <p className="lede">
        Scarecrow is an experiment, and experiments fail. Test straw has no value and is
        wiped when the main network begins.
      </p>
      <Panel title="This version">
        <dl className="facts one">
          <div>
            <dt>Wallet</dt>
            <dd>{programs?.version}</dd>
          </div>
          <div>
            <dt>Node</dt>
            <dd>{status.node.version ?? "Not known until it runs"}</dd>
          </div>
          {programs?.checksums.map(({ file, sha256 }) => (
            <div key={file}>
              <dt>SHA-256 of {file}</dt>
              <dd>
                <code>{sha256 ?? "The file could not be read"}</code>
              </dd>
            </div>
          ))}
        </dl>
        <p className="muted">
          Compare them with the list that comes with each release, which the Farmer signs.
        </p>
        <Updates />
      </Panel>
      <Panel title="More">
        <ul className="links">
          <li>
            <Web page={{ page: "documentation" }}>Documentation</Web>
          </li>
          <li>
            <Web page={{ page: "strawpaper" }}>Strawpaper</Web>
          </li>
          <li>
            <Web page={{ page: "barn" }}>The Barn, the public block explorer</Web>
          </li>
          <li>
            <Web page={{ page: "source" }}>Source code</Web>
          </li>
        </ul>
        <p className="muted">These open in your browser.</p>
      </Panel>
    </>
  );
}

function Updates() {
  const [update, setUpdate] = useState<Update>();
  const task = useTask();
  return (
    <>
      <div className="buttons">
        <button
          type="button"
          disabled={task.busy}
          onClick={() => task.run(async () => setUpdate(await native.checkForUpdates()))}
        >
          {task.busy ? "Asking GitHub…" : "Check for updates"}
        </button>
        <span className="muted">
          This asks GitHub, which sees your IP address. The wallet never asks by itself.
        </span>
      </div>
      <div role="status">
        {update && (
          <p>
            {update.newest === null
              ? "Nothing has been released yet."
              : update.is_newer
                ? `There is a newer release: ${update.newest}.`
                : "This is the newest release."}{" "}
            {update.is_newer && <Web page={{ page: "releases" }}>See the releases</Web>}
          </p>
        )}
      </div>
      <Trouble of={task} />
    </>
  );
}
