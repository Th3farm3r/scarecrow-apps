import { span } from "@scarecrow/ui/words";
import { useState } from "react";
import { Ask } from "../help";
import { native } from "../native";
import { Facts, Panel, Title, Trouble, useTask } from "../parts";
import { useWallet } from "../state";
import { Tabs } from "../tabs";
import { ageOf, count, size, stateOf } from "../words";
import { Commands, Log } from "./Console";
import { NodeNotice } from "./Home";
import { Peers, Traffic } from "./Peers";

const TABS = [
  ["overview", "Overview"],
  ["peers", "Peers"],
  ["traffic", "Traffic"],
  ["console", "Console"],
  ["log", "Log"],
] as const;

export function NodeScreen() {
  const { status } = useWallet();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("overview");
  return (
    <>
      <div className="title-row">
        <Title>Node</Title>
        <Ask page="questions" at="words">
          The program that keeps the chain and checks every rule, on this computer.
        </Ask>
        <Tabs label="Node" tabs={TABS} now={tab} go={setTab} />
      </div>
      <NodeNotice status={status} />
      {tab === "overview" && <Overview />}
      {tab === "peers" && <Peers />}
      {tab === "traffic" && <Traffic />}
      {tab === "console" && <Commands />}
      {tab === "log" && <Log />}
    </>
  );
}

function Overview() {
  const { status } = useWallet();
  const { node } = status;
  const task = useTask();
  const age = node.block_time === null ? null : ageOf(node.block_time);
  return (
    <Panel title={stateOf(node)}>
      <p className="muted">
        Your node checks every block itself and takes nobody's word for it.
        {node.own && " This is your own node, which the wallet only talks to."}
      </p>
      <Facts
        facts={[
          ["Height", count(node.height)],
          ["Newest block", age === null ? "None yet" : `${span(age)} ago`],
          ["Peers", count(node.peers)],
          [
            "Clock",
            node.clock_warning ? "Wrong, please set it" : "Agrees with the others",
          ],
          ["Disk space used", size(node.disk_use)],
          ["Version", node.version ?? "Not known yet"],
          ["Data folder", <code key="folder">{node.data_dir}</code>],
        ]}
      />
      {!node.own && (
        <div className="buttons">
          <button
            type="button"
            disabled={task.busy}
            onClick={() => task.run(native.restartNode)}
          >
            Restart the node
          </button>
        </div>
      )}
      <Trouble of={task} />
    </Panel>
  );
}
