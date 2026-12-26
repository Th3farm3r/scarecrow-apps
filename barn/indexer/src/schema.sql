-- The Barn's database: one node's best chain, what follows from it, and the
-- deep reorganizations the indexer saw.
--
-- Amounts are whole wisps; a straw is 100,000,000 of them. Difficulties can
-- have 128 bits and nonces 64, so both are decimal text. IDs and roots are
-- lower-case hex, and addresses are in their text form.

-- The blocks of the best chain. A block's ID is also its share's ID.
CREATE TABLE blocks (
    height            INTEGER PRIMARY KEY,
    id                TEXT NOT NULL UNIQUE,
    timestamp         INTEGER NOT NULL,
    reward            INTEGER NOT NULL,
    fees              INTEGER NOT NULL,
    treasury          INTEGER NOT NULL,
    -- What nobody receives, out of the reward and the fees.
    burned            INTEGER NOT NULL,
    unlocks_at_height INTEGER NOT NULL
) STRICT;
CREATE INDEX blocks_by_unlock ON blocks (unlocks_at_height);

-- The shares of the best share chain, and the uncles they include. Each row
-- has the share's header and its block candidate.
CREATE TABLE shares (
    id               TEXT PRIMARY KEY,
    -- The height of the best-chain share that this is, or that includes it.
    chain_height     INTEGER NOT NULL,
    -- The place among the uncles of the share that includes it. Null for a
    -- share of the best share chain.
    uncle_index      INTEGER,
    share_height     INTEGER NOT NULL,
    prev_share       TEXT NOT NULL,
    miner            TEXT NOT NULL,
    share_difficulty TEXT NOT NULL,
    timestamp        INTEGER NOT NULL,
    block_commitment TEXT NOT NULL,
    nonce            TEXT NOT NULL,
    block_height     INTEGER NOT NULL,
    prev_block       TEXT NOT NULL,
    tx_root          TEXT NOT NULL,
    state_root       TEXT NOT NULL,
    block_difficulty TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX shares_by_height ON shares (chain_height, uncle_index);
CREATE UNIQUE INDEX shares_on_chain ON shares (chain_height) WHERE uncle_index IS NULL;
CREATE INDEX shares_by_miner ON shares (miner, chain_height);

-- The transactions of the best chain.
CREATE TABLE transactions (
    id           TEXT PRIMARY KEY,
    block_height INTEGER NOT NULL,
    block_index  INTEGER NOT NULL,
    sender       TEXT NOT NULL,
    recipient    TEXT NOT NULL,
    amount       INTEGER NOT NULL,
    fee          INTEGER NOT NULL,
    nonce        INTEGER NOT NULL,
    size         INTEGER NOT NULL,
    carries_key  INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX transactions_by_block ON transactions (block_height, block_index);
CREATE INDEX transactions_by_sender ON transactions (sender, block_height);
CREATE INDEX transactions_by_recipient ON transactions (recipient, block_height);

-- What each block pays each miner, locked until the block's
-- unlocks_at_height.
CREATE TABLE payouts (
    block_height INTEGER NOT NULL,
    miner        TEXT NOT NULL,
    amount       INTEGER NOT NULL,
    PRIMARY KEY (block_height, miner)
) STRICT, WITHOUT ROWID;
CREATE INDEX payouts_by_miner ON payouts (miner, block_height);

-- What each unlock releases to each address: the sum of its payouts that
-- unlock at that height.
CREATE TABLE releases (
    block_height INTEGER NOT NULL,
    address      TEXT NOT NULL,
    amount       INTEGER NOT NULL,
    PRIMARY KEY (block_height, address)
) STRICT, WITHOUT ROWID;
CREATE INDEX releases_by_address ON releases (address, block_height);

-- What was measured after each share of the best share chain. The time is the
-- latest timestamp up to that share, so it never runs backwards. Part and
-- surge are in millionths, rounded up.
CREATE TABLE measures (
    chain_height INTEGER PRIMARY KEY,
    time         INTEGER NOT NULL,
    -- The miner with the most work in the payout window that ends with this
    -- share, and their part. Null until a window is full.
    miner        TEXT,
    part         INTEGER,
    -- The last hour's hashrate against the average over the 24 hours before
    -- it. Null until there are 25 hours of shares.
    surge        INTEGER
) STRICT;
CREATE INDEX measures_by_time ON measures (time);

-- The hashrate warnings, one row for each time a level was raised.
CREATE TABLE warnings (
    -- 'part' or 'surge'.
    cause          TEXT NOT NULL,
    -- 'notice', 'warning' or 'alert'.
    level          TEXT NOT NULL,
    -- The share that raised it.
    started_height INTEGER NOT NULL,
    started_at     INTEGER NOT NULL,
    -- The share that cleared it. Null while the warning stands.
    ended_height   INTEGER,
    ended_at       INTEGER,
    -- The highest value, where it was reached, and whose part it was.
    peak           INTEGER NOT NULL,
    peak_height    INTEGER NOT NULL,
    miner          TEXT,
    -- Since when the condition is false. The level clears when that is long
    -- enough.
    false_since    INTEGER,
    PRIMARY KEY (cause, level, started_height)
) STRICT, WITHOUT ROWID;

-- The thresholds that the warnings were judged by, as JSON.
CREATE TABLE thresholds (
    json TEXT NOT NULL
) STRICT;

-- The reorganizations deeper than the threshold. The chain keeps no trace of
-- them, so a rebuild leaves this table as it is.
CREATE TABLE IF NOT EXISTS reorganizations (
    id          INTEGER PRIMARY KEY,
    -- The genesis block of the chain it happened on.
    genesis     TEXT NOT NULL,
    -- The timestamp of the new best block.
    time        INTEGER NOT NULL,
    -- How many blocks were undone, and the last block that stayed.
    depth       INTEGER NOT NULL,
    fork_height INTEGER NOT NULL,
    lost_block  TEXT NOT NULL,
    new_block   TEXT NOT NULL
) STRICT;

-- The address that receives the treasury's part of each block.
CREATE TABLE treasury (
    address TEXT NOT NULL
) STRICT;

-- Every address's activity. Inside a block, unlocks come first, then
-- transactions, then what the block pays.
CREATE VIEW activity AS
    SELECT address, block_height, 0 AS step, 0 AS block_index, 'release' AS kind,
           amount, 0 AS fee, NULL AS transaction_id, NULL AS counterparty
        FROM releases
    UNION ALL
    SELECT sender, block_height, 1, block_index, 'sent', amount, fee, id, recipient
        FROM transactions
    UNION ALL
    SELECT recipient, block_height, 1, block_index, 'received', amount, 0, id, sender
        FROM transactions
    UNION ALL
    SELECT miner, block_height, 2, 0, 'payout', amount, 0, NULL, NULL
        FROM payouts
    UNION ALL
    SELECT treasury.address, height, 2, 0, 'treasury', blocks.treasury, 0, NULL, NULL
        FROM treasury CROSS JOIN blocks;
