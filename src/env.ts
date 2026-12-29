export interface Env {
  DB: D1Database;
  LINE_CHANNEL_SECRET: string;
  LINE_CHANNEL_ACCESS_TOKEN: string;
  LINE_LOGIN_CHANNEL_ID: string;
  LIFF_ID: string;
  /** 簽發群組連結與登入憑證用的隨機字串 */
  SIGNING_SECRET: string;
  /** 只有本機測試會設定，用來換成假的 LINE 伺服器 */
  LINE_API_BASE?: string;
}
