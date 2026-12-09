CREATE TABLE broadcasts (
 id TEXT PRIMARY KEY NOT NULL, actor TEXT NOT NULL, message_id INTEGER NOT NULL,
 preview TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch()),
 confirmed INTEGER NOT NULL DEFAULT 0 CHECK(confirmed IN (0,1)), UNIQUE(actor,message_id)
) STRICT;
CREATE TABLE broadcast_targets (
 job TEXT NOT NULL REFERENCES broadcasts(id), recipient TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','review')),
 started INTEGER, PRIMARY KEY(job,recipient)
) STRICT;
CREATE TRIGGER snapshot_broadcast_targets AFTER INSERT ON broadcasts BEGIN
 INSERT INTO broadcast_targets(job,recipient)
 SELECT NEW.id,buyer FROM orders WHERE buyer<>NEW.actor GROUP BY buyer;
END;
CREATE TABLE risk_events (
 id INTEGER PRIMARY KEY, panel_user INTEGER NOT NULL, score INTEGER NOT NULL,
 level TEXT NOT NULL, action TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
