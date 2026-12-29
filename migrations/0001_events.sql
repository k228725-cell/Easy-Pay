-- 時間一律存 UTC 毫秒；金額一律存新台幣整數。

CREATE TABLE users (
  user_id      TEXT PRIMARY KEY,           -- LINE userId
  display_name TEXT,                       -- 從 LINE 取得
  nickname     TEXT,                       -- 自己用「叫我 ○○」設定，優先顯示
  updated_at   INTEGER NOT NULL
);

CREATE TABLE chat_groups (
  group_id   TEXT PRIMARY KEY,             -- LINE groupId
  name       TEXT,
  active     INTEGER NOT NULL DEFAULT 1,   -- BOT 是否還在群組內
  created_at INTEGER NOT NULL
);

CREATE TABLE group_members (
  group_id TEXT NOT NULL REFERENCES chat_groups(group_id),
  user_id  TEXT NOT NULL REFERENCES users(user_id),
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX idx_members_user ON group_members(user_id);

CREATE TABLE events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id   TEXT NOT NULL REFERENCES chat_groups(group_id),
  created_by TEXT NOT NULL REFERENCES users(user_id),
  title      TEXT NOT NULL,
  starts_at  INTEGER NOT NULL,
  location   TEXT,
  capacity   INTEGER,                      -- NULL = 不限
  fee        INTEGER,                      -- 每人預估費用，NULL = 未定
  note       TEXT,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled')),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_events_group_time ON events(group_id, starts_at);

CREATE TABLE signups (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id),
  user_id  TEXT NOT NULL REFERENCES users(user_id),
  guests   INTEGER NOT NULL DEFAULT 0,     -- 帶幾位朋友，不含自己
  status   TEXT NOT NULL CHECK (status IN ('going', 'waitlist', 'cancelled')),
  seq      INTEGER NOT NULL,               -- 報名先後；取消後重報會重新排
  UNIQUE (event_id, user_id)
);
CREATE INDEX idx_signups_event ON signups(event_id, status, seq);
CREATE INDEX idx_signups_user ON signups(user_id, status);

-- 要告訴群組的事（例如候補遞補）。等群組有人說話時用免費的回覆帶出，不耗推播額度。
CREATE TABLE group_notices (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id   TEXT NOT NULL REFERENCES chat_groups(group_id),
  text       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  sent_at    INTEGER
);
CREATE INDEX idx_notices_pending ON group_notices(group_id) WHERE sent_at IS NULL;

-- LINE 可能重送同一個事件，用這張表確保只處理一次。
CREATE TABLE webhook_events (
  event_id    TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL
);
