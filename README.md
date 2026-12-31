# Easy-Pay

LINE 群組揪團 BOT：開活動、報名、候補、查自己的活動、行事曆、標籤、活動後拆帳、個人月報與年報、群組年度回顧、活動提醒、待繳提醒。

## 目前可以做什麼

| 在哪裡 | 輸入 | 效果 |
|---|---|---|
| 群組 | `開團` | 打開表單建立活動 |
| 群組 | `活動`、`活動 12` | 顯示報名卡片 |
| 群組 | `報名 12`、`報名 12 +1` | 報名，可帶朋友；額滿自動排候補 |
| 群組 | `取消 12` | 取消報名，候補自動遞補 |
| 群組 | `名單 12` | 看誰要去 |
| 群組、私訊 | `我的活動` | 看自己報名的活動，以及最近 90 天結束的活動 |
| 群組、私訊 | `行事曆` | 用月曆看自己所有群組的活動，標出有沒有報名 |
| 群組 | `拆帳 12` | 活動開始後，打開這場的帳 |
| 群組 | `再開 12` | 照 12 號活動填好表單，改日期就能再開一團 |
| 群組、私訊 | `拆帳` | 選一場活動來拆帳 |
| 群組、私訊 | `我的待繳` | 看自己要付和要收的錢；群組裡只給連結，不顯示金額 |
| 群組、私訊 | `月報` | 看自己每個月參加幾場、花多少、哪類活動最多；只算結算過的帳 |
| 群組、私訊 | `年報` | 看自己整年的場次、花費、每月變化和活動類別 |
| 群組 | `年度回顧` | 看群組整年辦了幾場、誰最常參加和主揪、最熱門的類別；不顯示金額 |
| 群組、私訊 | `叫我 小明` | 改名單上顯示的名字 |
| 群組、私訊 | `說明` | 顯示可以直接點的指令選單 |

其他聊天內容不回應，也不儲存。在網頁上造成的異動（候補遞補、改時間、取消活動）會等群組下次有人說話時，用免費的回覆通知，不消耗每月推播額度。

## 再開一團

在活動頁或主揪的拆帳頁按「再開一團」，或在群組輸入 `再開 12`，會打開填好的開團表單：名稱、地點、人數上限、費用、標籤和備註都照舊，日期先帶之後最近的同一個星期幾、同一時間，送出前都能改。

群組裡的人都能用，不一定要是原本的主揪；建立的人就是新的主揪。報名名單不會帶過去，要重新報名。取消的活動也能再開。

## 活動提醒

有人報名的活動，會在前一天提醒群組一次：

1. 前一天中午起，群組有人說話時，用免費的回覆帶出提醒。
2. 到晚上 8 點還沒提醒到，才用推播送出；失敗會在 9 點前每 10 分鐘重試。

推播會**依群組人數扣每月額度**，例如 15 人的群組推一次扣 15 則。同一個群組隔天有多場活動時，合併成一次。額度用完時推播會失敗，但活動開始前只要有人說話，還是會用免費的回覆提醒。

前一天中午以後才開的團不會提醒。活動改到別天會重新提醒，只改時間不會。

## 待繳提醒

結算後還有人沒標記「已付款」，會在第 3 天提醒群組一次，第 10 天還沒付清再提醒一次，之後不再提醒。當天中午起先用免費的回覆，晚上 8 點還沒提醒到才用推播，和同一天的活動提醒合併成一次。

群組裡只寫哪一場還有幾筆沒付，不寫名字和金額。已付款、等對方確認的不算沒付。改回記帳中會停止提醒，重新結算後從頭算起。

## 標籤

開團或修改活動時，可以加最多 3 個標籤（例如「羽球」「KTV」）。群組用過的標籤會列出來直接點選。行事曆的圓點用第一個標籤的顏色，顏色由系統自動分配。活動結束後，主揪還是可以修改標籤。

## 年報與年度回顧

年報只有自己看得到，花費只算結算過的帳。年度回顧是全群組都看得到的，只算已經開始、有人參加的活動，完全不含金額；沒有用 LINE 的人會算進人次，但不排名。有沒有參加，開過帳的以帳上名單為準，沒開帳的看報名。

## 拆帳怎麼運作

1. 活動開始後，主揪開帳，已報名的人會自動帶入。主揪可以移除沒來的人、加入臨時到場的人，也能加沒有用 LINE 的人。
2. 主揪記下每筆費用和誰先付。分法有四種：所有人均分、選幾個人均分、按份數、指定每人金額。帶朋友的人在均分時算好幾份；除不盡時，多的 1 元依名單順序分攤。
3. 結算後金額鎖定，並算出誰該付誰。付款人標記「已付款」，收款人確認「已收款」，主揪可以代替任何人標記。
4. 要修改就先「改回記帳中」。付過的紀錄會保留，重新結算時自動扣掉，多付的會退回。

參加的人只看得到自己的金額，離開群組後也還看得到。開帳後，活動就不能取消。

## 第一次安裝

需要一台裝了 Node.js 22 以上的電腦，以及 Cloudflare 帳號。

### 1. LINE 設定

1. 建立 LINE 官方帳號，並在 [LINE Official Account Manager](https://manager.line.biz/) 啟用 Messaging API。
2. 在 [LINE Developers Console](https://developers.line.biz/console/) 的 Messaging API channel：
   - 開啟 **Allow bot to join group chats**
   - 關閉自動回應訊息（Auto-reply messages）
   - 記下 **Channel secret**，並產生 **Channel access token (long-lived)**
3. 在**同一個 Provider** 建立 **LINE Login** channel。Provider 不同的話，兩邊的使用者 ID 對不起來。
   - 記下 **Channel ID**

### 2. 部署

```bash
npm ci
```

```bash
npx wrangler login
```

`wrangler.jsonc` 已填好現有資料庫的 `database_id`。要部署到另一個 Cloudflare 帳號時，先執行這個指令，再換成它印出的 ID：

```bash
npx wrangler d1 create easy-pay
```

把 LINE Login 的 Channel ID 填進 `wrangler.jsonc` 的 `LINE_LOGIN_CHANNEL_ID`，然後：

```bash
npm run db:remote
```

```bash
npm run deploy
```

設定密鑰。每個指令執行後才貼上內容，不要寫進檔案：

```bash
npx wrangler secret put LINE_CHANNEL_SECRET
```

```bash
npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
```

`SIGNING_SECRET` 是自己產生的隨機字串，這個指令會直接產生並存入：

```bash
openssl rand -hex 32 | npx wrangler secret put SIGNING_SECRET
```

### 3. 把網址接回 LINE

部署後會得到一個網址，例如 `https://easy-pay.你的名稱.workers.dev`。

1. LINE Login channel 的 **LIFF** 分頁新增 app：
   - Size：Tall
   - Endpoint URL：上面的網址
   - Scopes：`openid`、`profile`、`chat_message.write`
2. 把 **LIFF ID** 填進 `wrangler.jsonc`，再執行一次 `npm run deploy`。
3. LINE Login channel 要從 Developing 改成 **Published**，朋友才能打開網頁。
4. Messaging API channel 的 Webhook URL 填 `網址/webhook`，按 Verify，成功後開啟 **Use webhook**。
5. 把 BOT 加進群組，輸入 `說明`。一個群組只能有一個官方帳號。

### 更新版本

先更新資料庫，再部署。順序相反的話，新功能會因為缺少資料表而出錯。

```bash
npm run db:remote
```

```bash
npm run deploy
```

## 開發

```bash
npm test
```

```bash
npm run typecheck
```

本機執行：把 `.dev.vars.example` 複製成 `.dev.vars` 並填好，執行 `npm run db:local` 後再執行 `npm run dev`。

`npm run build` 會把網頁併成單一 `dist/web/index.html`，由 `src/worker.ts` 一起部署；檢查型別和部署前要先建置過。

程式位置：`src/line`（webhook、LINE API、卡片）、`src/commands`（文字指令）、`src/domain`（活動、報名與拆帳規則）、`src/api`（網頁用的 API）、`web`（LINE 內開的網頁）、`migrations`（資料庫）。
