CREATE TABLE plans (
 id TEXT PRIMARY KEY NOT NULL, stock INTEGER NOT NULL CHECK(stock >= -1),
 cents INTEGER NOT NULL CHECK(cents > 0), days INTEGER NOT NULL CHECK(days > 0)
) STRICT;
CREATE TABLE orders (
 id TEXT PRIMARY KEY NOT NULL, buyer TEXT NOT NULL, plan TEXT NOT NULL REFERENCES plans(id),
 cents INTEGER NOT NULL, days INTEGER NOT NULL, trade TEXT UNIQUE,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','review','delivered')),
 claimed_at INTEGER
) STRICT;
CREATE TRIGGER reserve_stock AFTER INSERT ON orders BEGIN
 SELECT CASE WHEN (SELECT stock FROM plans WHERE id=NEW.plan)=0 THEN RAISE(ABORT,'sold out') END;
 UPDATE plans SET stock=stock-1 WHERE id=NEW.plan AND stock>0;
END;
