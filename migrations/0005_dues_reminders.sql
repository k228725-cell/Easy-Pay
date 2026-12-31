-- 待繳提醒。記下最近一次提醒的時間；重新結算後 settled_at 比它新，就會從頭算起。
ALTER TABLE bills ADD COLUMN dues_reminded_at INTEGER;
-- 群組每次有人說話都會查，只看最近結算的帳
CREATE INDEX idx_bills_settled ON bills(settled_at);
