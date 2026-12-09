CREATE TABLE manual_alipay_settings (
 id INTEGER PRIMARY KEY CHECK(id=1),
 enabled INTEGER CHECK(enabled IN (0,1)),
 qr_file_id TEXT,
 photo_message_id INTEGER NOT NULL DEFAULT 0,
 photo_admin TEXT
) STRICT;
