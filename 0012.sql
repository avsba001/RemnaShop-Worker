CREATE TABLE reminder_cursor (
 origin TEXT PRIMARY KEY NOT NULL, offset INTEGER NOT NULL DEFAULT 0, lease TEXT, lease_until INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE expiry_notices (
 origin TEXT NOT NULL, panel_user INTEGER NOT NULL, expiry INTEGER NOT NULL, recipient INTEGER NOT NULL,
 attempted INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('sending','sent','review')),
 PRIMARY KEY(origin,panel_user,expiry,recipient)
) STRICT;
