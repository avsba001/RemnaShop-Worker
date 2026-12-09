CREATE TABLE subscription_bindings (
 origin TEXT NOT NULL, panel_user INTEGER NOT NULL, telegram_id INTEGER NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), PRIMARY KEY(origin,panel_user)
) STRICT;
