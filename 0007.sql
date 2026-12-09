CREATE TABLE node_checks (
 id TEXT PRIMARY KEY NOT NULL, actor TEXT NOT NULL, origin TEXT NOT NULL,
 node TEXT NOT NULL, expires INTEGER NOT NULL, job TEXT,
 status TEXT NOT NULL CHECK(status IN ('pending','starting','submitted','review'))
) STRICT;