import { useState } from "react";
import { EntryList, useActivity } from "../entries";
import { type Entry, native } from "../native";
import { Title, Trouble, useTask } from "../parts";
import { useWallet } from "../state";
import { NodeNotice } from "./Home";

export function Activity() {
  const { status } = useWallet();
  const [kind, setKind] = useState<"All" | "Mined" | "Sent" | "Received">("All");
  const { entries, more, showMore } = useActivity(
    kind === "All" ? null : (kind.toLowerCase() as Entry["kind"]),
  );
  const save = useTask();
  const [saved, setSaved] = useState<string>();
  return (
    <>
      <div className="title-row">
        <Title>Activity</Title>
      </div>
      <NodeNotice status={status} />
      <section aria-label="All activity" className="panel">
        <div className="title-row">
          <fieldset className="pick">
            <legend className="away">Show</legend>
            {(["All", "Mined", "Sent", "Received"] as const).map((one) => (
              <label key={one}>
                <input
                  type="radio"
                  name="kind"
                  checked={kind === one}
                  onChange={() => setKind(one)}
                />
                {one}
              </label>
            ))}
          </fieldset>
          <button
            type="button"
            className="small"
            disabled={save.busy}
            onClick={() => save.run(async () => setSaved(await native.saveActivity()))}
          >
            Save as a table
          </button>
        </div>
        {saved && (
          <p className="notice" role="status">
            Saved as <code>{saved}</code>, a table for any spreadsheet.
          </p>
        )}
        <Trouble of={save} />
        <EntryList entries={entries} links />
        {more && (
          <button type="button" onClick={showMore}>
            Show older
          </button>
        )}
      </section>
      <p className="muted">
        Amounts sent include the fee. Payouts are added up for each day, by this
        computer's clock. The Barn is the public block explorer, and opens in your
        browser.
      </p>
    </>
  );
}
