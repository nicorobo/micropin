CREATE TABLE media (
  id TEXT PRIMARY KEY NOT NULL,
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  original_key TEXT UNIQUE NOT NULL,
  thumbnail_320_key TEXT UNIQUE NOT NULL,
  thumbnail_320_width INTEGER NOT NULL CHECK (thumbnail_320_width > 0),
  thumbnail_320_height INTEGER NOT NULL CHECK (thumbnail_320_height > 0),
  thumbnail_640_key TEXT UNIQUE NOT NULL,
  thumbnail_640_width INTEGER NOT NULL CHECK (thumbnail_640_width > 0),
  thumbnail_640_height INTEGER NOT NULL CHECK (thumbnail_640_height > 0)
);

CREATE TABLE pins (
  id TEXT PRIMARY KEY NOT NULL,
  media_id TEXT UNIQUE NOT NULL REFERENCES media(id),
  source_url TEXT,
  provider TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'ready', 'deleting')),
  idempotency_key TEXT UNIQUE NOT NULL,
  request_hash TEXT NOT NULL
);
CREATE INDEX pins_page ON pins (created_at DESC, id DESC) WHERE status = 'ready';

CREATE TABLE tags (
  name TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL
);
CREATE TABLE pin_tags (
  pin_id TEXT NOT NULL REFERENCES pins(id) ON DELETE CASCADE,
  tag_name TEXT NOT NULL REFERENCES tags(name),
  PRIMARY KEY (pin_id, tag_name)
);
CREATE INDEX pin_tags_by_tag ON pin_tags (tag_name, pin_id);
