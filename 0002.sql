CREATE TABLE receipts (
 order_id TEXT PRIMARY KEY NOT NULL REFERENCES orders(id),
 trade TEXT NOT NULL UNIQUE, cents INTEGER NOT NULL CHECK(cents>0),
 received_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
