CREATE TABLE renewal_quotes (
 id TEXT PRIMARY KEY NOT NULL, origin TEXT NOT NULL, panel_user INTEGER NOT NULL,
 buyer TEXT NOT NULL, plan TEXT NOT NULL, cents INTEGER NOT NULL, days INTEGER NOT NULL,
 expires INTEGER NOT NULL DEFAULT(unixepoch()+900)
) STRICT;
CREATE TRIGGER verify_renewal_binding BEFORE INSERT ON orders
 WHEN EXISTS(SELECT 1 FROM renewal_quotes WHERE id=NEW.id)
 AND NOT EXISTS(SELECT 1 FROM renewal_quotes q JOIN subscription_bindings b
   ON b.origin=q.origin AND b.panel_user=q.panel_user AND CAST(b.telegram_id AS TEXT)=q.buyer
   WHERE q.id=NEW.id AND q.buyer=NEW.buyer AND q.plan=NEW.plan AND q.cents=NEW.cents AND q.days=NEW.days AND q.expires>unixepoch())
 AND NOT EXISTS(SELECT 1 FROM orders WHERE id=NEW.id) BEGIN
 SELECT RAISE(ABORT,'invalid renewal binding');
END;
