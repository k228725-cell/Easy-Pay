-- 活動標籤。同一個名稱全站共用一筆，跨群組看行事曆時顏色才會一致；
-- 每個群組只會看到自己活動用過的標籤。

CREATE TABLE tags (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,   -- 顏色由編號決定
  name TEXT NOT NULL COLLATE NOCASE UNIQUE  -- KTV 和 ktv 視為同一個
);

CREATE TABLE event_tags (
  event_id INTEGER NOT NULL REFERENCES events(id),
  tag_id   INTEGER NOT NULL REFERENCES tags(id),
  position INTEGER NOT NULL,                -- 順序；行事曆用第一個標籤的顏色
  PRIMARY KEY (event_id, tag_id)
);
