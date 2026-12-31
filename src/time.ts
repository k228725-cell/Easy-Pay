// 台北固定 UTC+8，沒有日光節約時間，直接位移即可。
const OFFSET = 8 * 60 * 60 * 1000;
const WEEKDAYS = "日一二三四五六";
const pad = (n: number) => String(n).padStart(2, "0");

/** 把 datetime-local 的值（YYYY-MM-DDTHH:mm，台北時間）轉成 UTC 毫秒 */
export function parseTaipei(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const ms = Date.parse(`${value}:00Z`);
  // 2/30 這類不存在的日期會被自動進位，轉回來比對就能抓到
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 16) !== value) return null;
  return ms - OFFSET;
}

export function toTaipeiInput(ms: number): string {
  return new Date(ms + OFFSET).toISOString().slice(0, 16);
}

/** 例：1/3（日）19:30；跨年時加上年份 */
export function formatTaipei(ms: number, now: number): string {
  const d = new Date(ms + OFFSET);
  const year = d.getUTCFullYear() === new Date(now + OFFSET).getUTCFullYear() ? "" : `${d.getUTCFullYear()}/`;
  return `${year}${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEKDAYS[d.getUTCDay()]}）${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** 之後最近一次同星期、同時間，至少晚一週。台北沒有日光節約時間，直接加整週。 */
export function sameTimeNextWeek(ms: number, now: number): number {
  const week = 7 * 86_400_000;
  return ms + Math.max(1, Math.floor((now - ms) / week) + 1) * week;
}

/** year 是 YYYY（台北時間）。start、end 是 UTC 毫秒，不含 end。 */
export function yearInfo(year: string) {
  if (!/^[1-9]\d{3}$/.test(year)) return null;
  const next = String(Number(year) + 1);
  const start = parseTaipei(`${year}-01-01T00:00`);
  const end = parseTaipei(`${next}-01-01T00:00`);
  return start === null || end === null ? null : { year, start, end, next, prev: String(Number(year) - 1) };
}

/** 月曆要用的資料，month 是 YYYY-MM（台北時間）。start、end 是 UTC 毫秒，不含 end。 */
export function monthInfo(month: string) {
  const start = parseTaipei(`${month}-01T00:00`);
  if (start === null) return null;
  const first = new Date(start + OFFSET);
  // 加減幾天跨到隔壁的月份，再取年月
  const next = toTaipeiInput(start + 31 * 86_400_000).slice(0, 7);
  const end = parseTaipei(`${next}-01T00:00`);
  if (end === null) return null;
  return {
    start, end, next,
    prev: toTaipeiInput(start - 1).slice(0, 7),
    firstWeekday: first.getUTCDay(),
    days: Math.round((end - start) / 86_400_000),
  };
}
