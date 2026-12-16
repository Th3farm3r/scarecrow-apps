import { TestNetworkBadge } from "@scarecrow/ui";
import { EntryList, useActivity } from "../entries";
import { Title } from "../parts";
import { useWallet } from "../state";
import { NodeNotice } from "./Home";

export function Activity() {
  const { status } = useWallet();
  const { entries, more, showMore } = useActivity();
  return (
    <>
      <div className="title-row">
        <Title>Activity</Title>
        <TestNetworkBadge />
      </div>
      <NodeNotice status={status} />
      <section aria-label="All activity" className="panel">
        <EntryList entries={entries} links />
        {more && (
          <button type="button" onClick={showMore}>
            Show older
          </button>
        )}
      </section>
      <p className="muted">
        Amounts sent include the fee. Payouts are added up for each day, in UTC. The Barn
        is the public block explorer, and opens in your browser.
      </p>
    </>
  );
}
