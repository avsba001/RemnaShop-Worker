CREATE TABLE purchase_profiles (
 plan TEXT PRIMARY KEY NOT NULL REFERENCES plans(id),
 traffic INTEGER NOT NULL CHECK(traffic>=0),
 strategy TEXT NOT NULL CHECK(strategy IN ('NO_RESET','DAY','WEEK','MONTH','MONTH_ROLLING')),
 squads TEXT NOT NULL
) STRICT;
CREATE TABLE zpay_purchases (
 quote_id TEXT PRIMARY KEY NOT NULL REFERENCES confirmations(id),
 merchant TEXT NOT NULL, origin TEXT NOT NULL, traffic INTEGER NOT NULL,
 strategy TEXT NOT NULL, squads TEXT NOT NULL,
 expires INTEGER NOT NULL DEFAULT(unixepoch()+900),
 panel_user INTEGER
) STRICT;
CREATE TRIGGER verify_purchase_quote BEFORE INSERT ON orders
 WHEN EXISTS(SELECT 1 FROM zpay_purchases WHERE quote_id=NEW.id)
 AND NOT EXISTS(SELECT 1 FROM orders WHERE id=NEW.id)
 AND NOT EXISTS(SELECT 1 FROM zpay_purchases z JOIN confirmations c ON c.id=z.quote_id
   JOIN purchase_profiles p ON p.plan=c.plan WHERE z.quote_id=NEW.id AND z.expires>unixepoch()
   AND c.buyer=NEW.buyer AND c.plan=NEW.plan AND c.cents=NEW.cents AND c.days=NEW.days
   AND p.traffic=z.traffic AND p.strategy=z.strategy AND p.squads=z.squads) BEGIN
 SELECT RAISE(ABORT,'invalid purchase quote');
END;
