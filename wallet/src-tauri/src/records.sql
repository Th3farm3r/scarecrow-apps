-- The wallet's records: public information only. Addresses and labels, what
-- the best chain holds for them, and the transfers sent from here.

-- The wallet's addresses. Their keys are not here.
CREATE TABLE addresses (
    number  INTEGER PRIMARY KEY,
    address TEXT NOT NULL UNIQUE,
    label   TEXT NOT NULL DEFAULT ''
) STRICT;

-- The blocks of the best chain that were searched for the addresses.
CREATE TABLE blocks (
    height INTEGER PRIMARY KEY,
    id     TEXT NOT NULL,
    time   INTEGER NOT NULL
) STRICT;

-- What happened on the addresses, in the order of the chain.
CREATE TABLE activity (
    height            INTEGER NOT NULL,
    position          INTEGER NOT NULL,
    kind              TEXT NOT NULL CHECK (kind IN ('sent', 'received', 'payout')),
    -- The wallet's address, and for a transfer the one on the other side.
    address           TEXT NOT NULL,
    other             TEXT,
    amount            INTEGER NOT NULL,
    fee               INTEGER NOT NULL DEFAULT 0,
    transaction_id    TEXT,
    unlocks_at_height INTEGER,
    PRIMARY KEY (height, position)
) STRICT, WITHOUT ROWID;
CREATE INDEX activity_by_transaction ON activity (transaction_id);

-- Transfers sent from here. The signed bytes are kept, so that one the node
-- forgot can be handed to it again.
CREATE TABLE sent (
    id        TEXT PRIMARY KEY,
    address   TEXT NOT NULL,
    recipient TEXT NOT NULL,
    amount    INTEGER NOT NULL,
    fee       INTEGER NOT NULL,
    time      INTEGER NOT NULL,
    signed    BLOB NOT NULL,
    -- Why the node does not take it, if it does not.
    refused   TEXT
) STRICT;

CREATE TABLE notes (
    name  TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT, WITHOUT ROWID;
