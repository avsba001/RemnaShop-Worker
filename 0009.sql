CREATE TABLE risk_config (
 revision INTEGER PRIMARY KEY, actor TEXT NOT NULL, source TEXT NOT NULL UNIQUE,
 mode TEXT NOT NULL CHECK(mode IN ('observe','gray','enforce')),
 low INTEGER NOT NULL CHECK(low>0), high INTEGER NOT NULL CHECK(high>low),
 hours INTEGER NOT NULL CHECK(hours>0), interval INTEGER CHECK(interval>0)
) STRICT;
CREATE TABLE risk_templates (
 id INTEGER PRIMARY KEY, source TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 mode TEXT NOT NULL, low INTEGER NOT NULL, high INTEGER NOT NULL, hours INTEGER NOT NULL, interval INTEGER NOT NULL
) STRICT;
CREATE TABLE risk_previews (
 id TEXT PRIMARY KEY NOT NULL, actor TEXT NOT NULL, revision INTEGER NOT NULL, interval_revision INTEGER NOT NULL,
 mode TEXT NOT NULL, low INTEGER NOT NULL, high INTEGER NOT NULL, hours INTEGER NOT NULL, interval INTEGER NOT NULL,
 expires INTEGER NOT NULL
) STRICT;
CREATE TRIGGER log_risk_configuration AFTER INSERT ON risk_config BEGIN
 INSERT INTO setting_edits(actor,message_id,setting,value)
 SELECT 'template:'||NEW.actor,NEW.revision,'interval',NEW.interval WHERE NEW.interval IS NOT NULL;
 INSERT INTO operation_log(source,event,subject,actor)
 VALUES ('risk',CASE WHEN NEW.interval IS NULL THEN 'saved' ELSE 'template' END,NEW.mode,NEW.actor);
END;
CREATE TRIGGER log_template_saved AFTER INSERT ON risk_templates BEGIN
 INSERT INTO operation_log(source,event,subject,actor) VALUES ('risk','snapshot',NEW.name,substr(NEW.source,1,instr(NEW.source,':')-1));
END;
