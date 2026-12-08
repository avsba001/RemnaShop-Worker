CREATE TABLE plan_edits (id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('new','stock')), plan TEXT NOT NULL, stock INTEGER NOT NULL CHECK(stock>=-1), cents INTEGER, days INTEGER) STRICT;
CREATE TRIGGER apply_plan_edit AFTER INSERT ON plan_edits BEGIN
 SELECT CASE WHEN NEW.kind='new' AND EXISTS(SELECT 1 FROM plans WHERE id=NEW.plan) THEN RAISE(ABORT,'duplicate plan') END;
 SELECT CASE WHEN NEW.kind='stock' AND NOT EXISTS(SELECT 1 FROM plans WHERE id=NEW.plan) THEN RAISE(ABORT,'unknown plan') END;
 INSERT INTO plans(id,stock,cents,days) SELECT NEW.plan,NEW.stock,NEW.cents,NEW.days WHERE NEW.kind='new';
 UPDATE plans SET stock=NEW.stock WHERE id=NEW.plan AND NEW.kind='stock';
END;
