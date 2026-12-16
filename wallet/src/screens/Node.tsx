import { span } from "@scarecrow/ui/words";
import { useEffect, useState } from "react";
import { native } from "../native";
import { Facts, Panel, Title, Trouble, useTask } from "../parts";
import { useWallet } from "../state";
import { ageOf, count, size, stateOf } from "../words";
import { NodeNotice } from "./Home";

export function NodeScreen() {
  const { status } = useWallet();
  const { node } = status;
  const task = useTask();
  const age = node.block_time === null ? null : ageOf(node.block_time);
  return (
    <>
      <Title>Node</Title>
      <NodeNotice status={status} />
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
      {!node.own && <Log />}
    </>
  );
}

function Log() {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    const read = () => native.nodeLog().then(setLines);
    read();
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, [open]);
  return (
    <details className="panel" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>What the node says</summary>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls must take focus. */}
      <pre tabIndex={0}>{lines.slice(-200).join("\n") || "Nothing yet."}</pre>
    </details>
  );
}
