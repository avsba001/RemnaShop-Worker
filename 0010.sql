CREATE TABLE bulk_jobs (
 id TEXT PRIMARY KEY NOT NULL, actor TEXT NOT NULL, origin TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('extend','revoke')), days INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','queued')),
 targets TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE TABLE bulk_items (
 job TEXT NOT NULL REFERENCES bulk_jobs(id), user_id INTEGER NOT NULL,
 phase TEXT NOT NULL DEFAULT 'pending' CHECK(phase IN ('pending','running','done','review')),
 started INTEGER, PRIMARY KEY(job,user_id)
) STRICT;
CREATE TRIGGER create_bulk_items AFTER INSERT ON bulk_jobs BEGIN
 INSERT INTO bulk_items(job,user_id) SELECT NEW.id,value FROM json_each(NEW.targets);
END;
