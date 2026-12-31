-- 活動提醒。記下已經提醒過的是哪一天（台北日期，從 1970-01-01 起算的天數）。
-- 活動改到別天時兩邊對不上，就會再提醒一次；只改時間不會重複提醒。
ALTER TABLE events ADD COLUMN reminded_day INTEGER;
