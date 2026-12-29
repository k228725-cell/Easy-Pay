-- 拆帳。活動開始後由主揪開帳；金額一律存新台幣整數，每人應付由程式現算，不另外存。

CREATE TABLE bills (
  event_id   INTEGER PRIMARY KEY REFERENCES events(id),
  settled_at INTEGER,                      -- NULL = 記帳中；有值 = 已結算並鎖定
  version    INTEGER NOT NULL DEFAULT 1,   -- 每次改帳加 1，避免兩個畫面互相蓋掉
  created_at INTEGER NOT NULL
);

-- 實際出席的人。開帳時從報名名單複製，之後由主揪增減，不影響報名紀錄。
CREATE TABLE bill_people (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES bills(event_id),
  user_id  TEXT REFERENCES users(user_id), -- NULL = 沒有用 LINE 的人，改用 name
  name     TEXT,
  guests   INTEGER NOT NULL DEFAULT 0,     -- 帶幾位朋友；朋友的份算在他身上
  UNIQUE (event_id, user_id),
  CHECK (user_id IS NOT NULL OR name IS NOT NULL)
);
CREATE INDEX idx_bill_people_user ON bill_people(user_id);

CREATE TABLE expenses (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES bills(event_id),
  title    TEXT NOT NULL,
  amount   INTEGER NOT NULL CHECK (amount > 0),
  payer_id INTEGER NOT NULL REFERENCES bill_people(id), -- 誰先付
  -- everyone 全員均分、equal 選幾個人均分、shares 按份數、fixed 指定金額
  split    TEXT NOT NULL CHECK (split IN ('everyone', 'equal', 'shares', 'fixed')),
  shares   TEXT NOT NULL                   -- JSON [[bill_people.id, 份數或金額], ...]；everyone 是空陣列
);
CREATE INDEX idx_expenses_event ON expenses(event_id);

-- 誰該付誰。結算時產生；改回記帳中時，已付過的會留著，下次結算自動扣掉。
CREATE TABLE transfers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id    INTEGER NOT NULL REFERENCES bills(event_id),
  from_id     INTEGER NOT NULL REFERENCES bill_people(id),
  to_id       INTEGER NOT NULL REFERENCES bill_people(id),
  amount      INTEGER NOT NULL CHECK (amount > 0),
  paid_at     INTEGER,                     -- 付款人說付了
  received_at INTEGER                      -- 收款人確認收到
);
CREATE INDEX idx_transfers_event ON transfers(event_id);
