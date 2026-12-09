CREATE TABLE cleanup_cursor (origin TEXT PRIMARY KEY NOT NULL, last_id INTEGER NOT NULL DEFAULT 0, lease TEXT, until_at INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TRIGGER log_cleanup_result AFTER UPDATE OF phase ON cleanup_actions
 WHEN NEW.phase<>OLD.phase AND NEW.phase IN ('done','review') BEGIN
 INSERT INTO operation_log(source,event,subject,actor) VALUES ('cleanup',NEW.phase,NEW.action||' #'||NEW.user_id,NEW.actor);
END;
