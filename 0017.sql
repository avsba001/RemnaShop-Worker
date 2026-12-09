CREATE TABLE zpay_renewals (
 quote_id TEXT PRIMARY KEY NOT NULL REFERENCES renewal_quotes(id),
 merchant TEXT NOT NULL
) STRICT;
CREATE TRIGGER serialize_paid_renewals BEFORE UPDATE OF status ON orders
 WHEN OLD.status='pending' AND NEW.status='processing' AND EXISTS (
   SELECT 1 FROM zpay_renewals z JOIN renewal_quotes q ON q.id=z.quote_id
   JOIN renewal_quotes other ON other.origin=q.origin AND other.panel_user=q.panel_user
   JOIN zpay_renewals active ON active.quote_id=other.id
   JOIN orders processing ON processing.id=active.quote_id
   WHERE q.id=OLD.id AND processing.status='processing'
 ) BEGIN
 SELECT RAISE(IGNORE);
END;
