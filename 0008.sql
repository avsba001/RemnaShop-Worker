CREATE TABLE operation_log (
 id INTEGER PRIMARY KEY, source TEXT NOT NULL, event TEXT NOT NULL,
 subject TEXT NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE TRIGGER log_plan_edit AFTER INSERT ON plan_edits BEGIN
 INSERT INTO operation_log(source,event,subject,actor) VALUES ('plan',NEW.kind,NEW.plan,substr(NEW.id,1,instr(NEW.id,':')-1));
END;
CREATE TRIGGER log_setting_edit AFTER INSERT ON setting_edits BEGIN
 INSERT INTO operation_log(source,event,subject,actor) VALUES ('settings','saved',NEW.setting,NEW.actor);
END;
CREATE TRIGGER log_subscription_result AFTER UPDATE OF status ON subscription_changes
 WHEN NEW.status<>OLD.status AND NEW.status IN ('applied','stale','review') BEGIN
 INSERT INTO operation_log(source,event,subject,actor) VALUES ('subscription',NEW.status,NEW.flag,NEW.actor);
END;
CREATE TRIGGER log_node_check AFTER UPDATE OF status ON node_checks
 WHEN NEW.status<>OLD.status AND NEW.status IN ('submitted','review') BEGIN
 INSERT INTO operation_log(source,event,subject,actor) VALUES ('node',NEW.status,NEW.node,NEW.actor);
END;