import { Hono } from "hono";
import { readToken, signToken } from "../crypto";
import { loadBill } from "../domain/bill";
import { calendarEvents, cancelEvent, createEvent, type EventRow, getEvent, myPastEvents, myUpcomingEvents, parseEventInput, type PastEvent, updateEvent } from "../domain/events";
import { addNotice } from "../domain/notices";
import { admitByLink, isMember, myGroups, saveUser } from "../domain/people";
import { attendees, getSignup, MAX_GUESTS, promoteWaitlist, signUp, withdraw } from "../domain/signup";
import { buildRecap } from "../domain/recap";
import { buildReport, byMonth } from "../domain/report";
import { groupTags, type Tag } from "../domain/tags";
import { verifyIdToken } from "../line/client";
import { party, promotedText } from "../line/messages";
import { groupToken } from "../links";
import { formatTaipei, monthInfo, sameTimeNextWeek, toTaipeiInput, yearInfo } from "../time";
import { bill } from "./bill";
import { type App, body, type Ctx, fail } from "./http";

const SESSION_TTL = 12 * 60 * 60 * 1000;

export const api = new Hono<App>();

api.get("/config", (c) => c.json({ liffId: c.env.LIFF_ID }));

api.post("/session", async (c) => {
  const { idToken } = await body(c);
  const profile = typeof idToken === "string" ? await verifyIdToken(c.env, idToken) : null;
  if (!profile) return fail(c, 401, "登入已過期，請關掉這個頁面，再從 LINE 重新打開。");
  const now = Date.now();
  await saveUser(c.env.DB, profile.sub, profile.name ?? null, now);
  return c.json({ token: await signToken(c.env.SIGNING_SECRET, "session", profile.sub, now + SESSION_TTL) });
});

// 以下都要登入
api.use("*", async (c, next) => {
  const token = c.req.header("Authorization")?.replace(/^Bearer /, "") ?? "";
  const userId = await readToken(c.env.SIGNING_SECRET, "session", token, Date.now());
  if (!userId) return fail(c, 401, "登入已過期，請關掉這個頁面，再從 LINE 重新打開。");
  c.set("userId", userId);
  await next();
});

api.route("/", bill);

/** 用群組連結裡的代碼換取群組身分。回傳 groupId，或 null 代表不能進。 */
async function admit(c: Ctx, token: unknown) {
  const groupId = typeof token === "string" ? await readToken(c.env.SIGNING_SECRET, "group", token, Date.now()) : null;
  return groupId && (await admitByLink(c.env, groupId, c.get("userId"))) ? groupId : null;
}

/** 看得到這個活動才回傳；看不到和不存在給一樣的答案 */
async function visibleEvent(c: Ctx) {
  const id = Number(c.req.param("id"));
  const event = Number.isSafeInteger(id) ? await getEvent(c.env.DB, id) : null;
  return event && (await isMember(c.env.DB, event.group_id, c.get("userId"))) ? event : null;
}

const NOT_FOUND = "找不到活動，或你不在這個群組裡。";

const billState = (e: PastEvent) => (!e.billed ? "none" : e.settled_at ? "settled" : "open");
const tagsOf = (e: EventRow) => JSON.parse(e.tags) as Tag[];

async function eventJson(c: Ctx, event: EventRow) {
  const userId = c.get("userId");
  const now = Date.now();
  const mine = await getSignup(c.env.DB, event.id, userId);
  const people = await attendees(c.env.DB, event.id);
  const started = event.starts_at <= now;
  const book = started ? await loadBill(c.env.DB, event.id) : null;
  const isHost = event.created_by === userId;
  return {
    id: event.id,
    title: event.title,
    when: formatTaipei(event.starts_at, now),
    startsAt: toTaipeiInput(event.starts_at),
    location: event.location,
    capacity: event.capacity,
    fee: event.fee,
    note: event.note,
    tags: tagsOf(event),
    // 修改表單用的建議標籤
    groupTags: isHost ? await groupTags(c.env.DB, event.group_id) : [],
    host: event.host,
    headcount: event.headcount,
    waiting: event.waiting,
    cancelled: event.status === "cancelled",
    started,
    canEdit: isHost && event.status === "open",
    canCancel: isHost && event.status === "open" && !book,
    // 主揪，或在帳上的人，才看得到拆帳入口
    canBill: started && event.status === "open" && (isHost || !!book?.people.some((p) => p.user_id === userId)),
    mine,
    maxGuests: MAX_GUESTS,
    // 不對外提供 LINE userId
    people: people.map((p) => ({ name: party(p), status: p.status })),
  };
}

api.post("/group", async (c) => {
  const groupId = await admit(c, (await body(c)).g);
  if (!groupId) return fail(c, 403, "這個連結已失效，或你不在這個群組裡。請回群組重新輸入指令。");
  const group = await c.env.DB.prepare("SELECT name FROM chat_groups WHERE group_id = ?1").bind(groupId).first<{ name: string | null }>();
  return c.json({ name: group?.name ?? "群組", tags: await groupTags(c.env.DB, groupId) });
});

api.get("/me/events", async (c) => {
  const now = Date.now();
  const events = await myUpcomingEvents(c.env.DB, c.get("userId"), now);
  const past = await myPastEvents(c.env.DB, c.get("userId"), now);
  return c.json({
    past: past.map((e) => ({
      id: e.id, title: e.title, when: formatTaipei(e.starts_at, now), startsAt: toTaipeiInput(e.starts_at),
      host: e.created_by === c.get("userId"), tags: tagsOf(e),
      canBill: e.created_by === c.get("userId") || !!e.in_bill,
      bill: billState(e),
    })),
    events: events.map((e) => ({
      id: e.id, title: e.title, when: formatTaipei(e.starts_at, now), startsAt: toTaipeiInput(e.starts_at), location: e.location,
      group: e.group_name, status: e.my_status, guests: e.my_guests, tags: tagsOf(e),
    })),
  });
});

/** 沒指定月份就給這個月。日期都用台北時間算好，手機在別的時區也不會差一天。 */
function requestedMonth(c: Ctx, now: number) {
  const today = toTaipeiInput(now).slice(0, 10);
  const month = c.req.query("month") ?? today.slice(0, 7);
  const info = monthInfo(month);
  return info && { today, month, ...info };
}

api.get("/calendar", async (c) => {
  const now = Date.now();
  const info = requestedMonth(c, now);
  if (!info) return fail(c, 400, "月份不正確");
  const userId = c.get("userId");
  const events = await calendarEvents(c.env.DB, userId, info.start, info.end);
  return c.json({
    month: info.month, today: info.today, prev: info.prev, next: info.next, firstWeekday: info.firstWeekday, days: info.days,
    events: events.map((e) => ({
      id: e.id, title: e.title, day: Number(toTaipeiInput(e.starts_at).slice(8, 10)), when: formatTaipei(e.starts_at, now), startsAt: toTaipeiInput(e.starts_at),
      location: e.location, group: e.group_name, headcount: e.headcount, capacity: e.capacity,
      started: e.starts_at <= now, host: e.created_by === userId, mine: e.my_status, tags: tagsOf(e),
    })),
  });
});

/** 只有自己的場次和花費；全場花費只給主揪 */
api.get("/report", async (c) => {
  const now = Date.now();
  const info = requestedMonth(c, now);
  if (!info) return fail(c, 400, "月份不正確");
  const report = await buildReport(c.env.DB, c.get("userId"), info.start, info.end, now);
  return c.json({
    ...report,
    month: info.month, today: info.today, prev: info.prev, next: info.next,
    events: report.events.map(({ event, ...e }) => ({
      ...e, id: event.id, title: event.title, when: formatTaipei(event.starts_at, now), startsAt: toTaipeiInput(event.starts_at),
      canBill: e.host || !!event.in_bill, bill: billState(event),
    })),
  });
});

function requestedYear(c: Ctx, now: number) {
  const thisYear = toTaipeiInput(now).slice(0, 4);
  const info = yearInfo(c.req.query("year") ?? thisYear);
  return info && { ...info, thisYear };
}

/** 個人年報，只有自己看得到 */
api.get("/report/year", async (c) => {
  const now = Date.now();
  const info = requestedYear(c, now);
  if (!info) return fail(c, 400, "年份不正確");
  const userId = c.get("userId");
  const { events, ...report } = await buildReport(c.env.DB, userId, info.start, info.end, now);
  const groups = await myGroups(c.env.DB, userId);
  return c.json({
    ...report,
    year: info.year, thisYear: info.thisYear, prev: info.prev, next: info.next,
    months: byMonth(info.year, events),
    // 給群組代碼，不直接提供 LINE groupId
    groups: await Promise.all(groups.map(async (g) => ({ name: g.name, g: await groupToken(c.env, g.group_id, now) }))),
  });
});

/** 群組年度回顧。全群組都看得到，不含金額。 */
api.get("/recap", async (c) => {
  const now = Date.now();
  const info = requestedYear(c, now);
  if (!info) return fail(c, 400, "年份不正確");
  const groupId = await admit(c, c.req.query("g"));
  if (!groupId) return fail(c, 403, "這個連結已失效，或你不在這個群組裡。請回群組重新輸入「年度回顧」。");
  const group = await c.env.DB.prepare("SELECT name FROM chat_groups WHERE group_id = ?1").bind(groupId).first<{ name: string | null }>();
  const { startsAt, biggest, ...recap } = await buildRecap(c.env.DB, groupId, c.get("userId"), info.start, info.end, now);
  const months = Array<number>(12).fill(0);
  for (const ms of startsAt) months[Number(toTaipeiInput(ms).slice(5, 7)) - 1]!++;
  return c.json({
    ...recap, months, name: group?.name ?? "群組",
    year: info.year, thisYear: info.thisYear, prev: info.prev, next: info.next,
    biggest: biggest && { id: biggest.id, title: biggest.title, headcount: biggest.headcount, when: formatTaipei(biggest.starts_at, now) },
  });
});

api.post("/events", async (c) => {
  const data = await body(c);
  const input = parseEventInput(data);
  if (typeof input === "string") return fail(c, 400, input);
  const now = Date.now();
  if (input.startsAt <= now) return fail(c, 400, "活動時間要晚於現在");
  const groupId = await admit(c, data.g);
  if (!groupId) return fail(c, 403, "這個連結已失效，或你不在這個群組裡。請回群組重新輸入「開團」。");
  const id = await createEvent(c.env.DB, groupId, c.get("userId"), input, now);
  return c.json({ id }, 201);
});

api.get("/events/:id", async (c) => {
  const event = await visibleEvent(c);
  return event ? c.json(await eventJson(c, event)) : fail(c, 404, NOT_FOUND);
});

/** 再開一團：照這場活動填好的開團表單。群組成員都能用，建立的人就是新的主揪。 */
api.get("/events/:id/repeat", async (c) => {
  const event = await visibleEvent(c);
  if (!event) return fail(c, 404, NOT_FOUND);
  const now = Date.now();
  const group = await c.env.DB.prepare("SELECT name FROM chat_groups WHERE group_id = ?1").bind(event.group_id).first<{ name: string | null }>();
  return c.json({
    name: group?.name ?? "群組",
    // 給群組代碼，不直接提供 LINE groupId
    g: await groupToken(c.env, event.group_id, now),
    title: event.title, location: event.location, capacity: event.capacity, fee: event.fee, note: event.note,
    startsAt: toTaipeiInput(sameTimeNextWeek(event.starts_at, now)),
    tags: tagsOf(event), groupTags: await groupTags(c.env.DB, event.group_id),
  });
});

api.put("/events/:id", async (c) => {
  const event = await visibleEvent(c);
  if (!event) return fail(c, 404, NOT_FOUND);
  if (event.created_by !== c.get("userId")) return fail(c, 403, "只有主揪可以修改活動。");
  if (event.status === "cancelled") return fail(c, 409, "活動已經取消，不能修改。");
  const input = parseEventInput(await body(c));
  if (typeof input === "string") return fail(c, 400, input);
  const now = Date.now();
  if (input.startsAt !== event.starts_at && input.startsAt <= now) return fail(c, 400, "活動時間要晚於現在");
  if (input.startsAt > now && (await loadBill(c.env.DB, event.id))) return fail(c, 409, "已經開始拆帳，不能把活動改到未來。");
  if (!(await updateEvent(c.env.DB, event.id, input))) return fail(c, 409, "人數上限不能低於目前已報名的人數。");

  if (input.startsAt !== event.starts_at || input.location !== event.location) {
    const place = input.location ? `，地點：${input.location}` : "";
    await addNotice(c.env.DB, event.group_id, `「${input.title}」有更新：${formatTaipei(input.startsAt, now)}${place}`, now);
  }
  const promoted = await promoteWaitlist(c.env.DB, event.id, now);
  if (promoted.length) await addNotice(c.env.DB, event.group_id, promotedText(input.title, promoted), now);
  return c.json(await eventJson(c, (await getEvent(c.env.DB, event.id))!));
});

api.post("/events/:id/cancel", async (c) => {
  const event = await visibleEvent(c);
  if (!event) return fail(c, 404, NOT_FOUND);
  if (event.created_by !== c.get("userId")) return fail(c, 403, "只有主揪可以取消活動。");
  if (await cancelEvent(c.env.DB, event.id)) {
    const now = Date.now();
    await addNotice(c.env.DB, event.group_id, `「${event.title}」（${formatTaipei(event.starts_at, now)}）已由主揪取消。`, now);
  } else if (event.status === "open") {
    return fail(c, 409, "已經開始拆帳，不能取消活動。");
  }
  return c.json(await eventJson(c, (await getEvent(c.env.DB, event.id))!));
});

api.put("/events/:id/signup", async (c) => {
  const event = await visibleEvent(c);
  if (!event) return fail(c, 404, NOT_FOUND);
  const guests = (await body(c)).guests;
  if (typeof guests !== "number" || !Number.isInteger(guests) || guests < 0 || guests > MAX_GUESTS) {
    return fail(c, 400, `朋友人數請填 0 到 ${MAX_GUESTS}`);
  }
  const now = Date.now();
  const result = await signUp(c.env.DB, event.id, c.get("userId"), guests, now);
  if (!result.ok) return fail(c, 409, result.reason === "closed" ? "活動已經開始或取消，不能報名了。" : "位子不夠，已保留你原本的報名。");
  if (result.promoted.length) await addNotice(c.env.DB, event.group_id, promotedText(event.title, result.promoted), now);
  return c.json(await eventJson(c, (await getEvent(c.env.DB, event.id))!));
});

api.delete("/events/:id/signup", async (c) => {
  const event = await visibleEvent(c);
  if (!event) return fail(c, 404, NOT_FOUND);
  const now = Date.now();
  const promoted = await withdraw(c.env.DB, event.id, c.get("userId"), now);
  if (!promoted) return fail(c, 409, "你沒有報名，或活動已經開始。");
  if (promoted.length) await addNotice(c.env.DB, event.group_id, promotedText(event.title, promoted), now);
  return c.json(await eventJson(c, (await getEvent(c.env.DB, event.id))!));
});
