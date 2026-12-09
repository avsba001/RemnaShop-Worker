CREATE TABLE manual_alipay (
 order_id TEXT PRIMARY KEY NOT NULL REFERENCES orders(id),
 proof_type TEXT NOT NULL CHECK(proof_type IN ('trade','photo')),
 proof TEXT NOT NULL,
 message_id INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'submitted' CHECK(state IN ('submitted','approved','rejected')),
 reviewer TEXT,
 confirmed_trade TEXT,
 reviewed_at INTEGER,
 submitted_at INTEGER NOT NULL DEFAULT(unixepoch()),
 revision INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TRIGGER record_manual_alipay_receipt AFTER UPDATE OF state ON manual_alipay
 WHEN OLD.state='submitted' AND NEW.state='approved' BEGIN
 INSERT INTO receipts(order_id,trade,cents)
 SELECT id,'manual-alipay:'||NEW.confirmed_trade,cents FROM orders
 WHERE id=NEW.order_id AND status='pending';
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'manual payment order is not pending') END;
END;
