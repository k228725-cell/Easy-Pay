import { beforeEach, expect, it } from "vitest";
import { env, form, groupLink, line, login, openEvent, request, reset, say } from "./helpers";

beforeEach(reset);

it("沒登入或憑證無效一律 401", async () => {
  expect((await request("/api/me/events")).status).toBe(401);
  expect((await request("/api/me/events", { headers: { Authorization: `Bearer ${await groupLink()}` } })).status).toBe(401);
  expect((await request("/api/session", { method: "POST", body: JSON.stringify({ idToken: "id-Unobody" }) })).status).toBe(401);
});

it("只有群組成員能用連結開團；過期連結無效", async () => {
  await say("Ua", "說明");
  const api = await login("Ub");
  expect((await api("POST", "/events", { ...form(), g: await groupLink("G1", Date.now() - 1) })).status).toBe(403);
  expect((await api("POST", "/events", { ...form(), g: "abc.def" })).status).toBe(403);
  // 連結被轉傳給群組外的人：登入得了，但 LINE 說他不在群組
  const outsider = await login("Ub");
  line.members.delete("Ub");
  expect((await outsider("POST", "/events", { ...form(), g: await groupLink() })).status).toBe(403);
  line.members.set("Ub", "小寶");
  expect((await api("POST", "/events", { ...form(), g: await groupLink() })).status).toBe(201);
});

it("不能建立過去的活動", async () => {
  await say("Ua", "說明");
  const res = await (await login("Ua"))("POST", "/events", { ...form({ startsAt: "2020-01-01T10:00" }), g: await groupLink() });
  expect(res).toMatchObject({ status: 400, body: { error: "活動時間要晚於現在" } });
});

it("群組外的人讀不到、改不了活動", async () => {
  const id = await openEvent();
  const api = await login("Ud");
  for (const [method, path] of [["GET", ""], ["PUT", ""], ["POST", "/cancel"], ["PUT", "/signup"], ["DELETE", "/signup"]]) {
    expect((await api(method!, `/events/${id}${path}`, method === "GET" ? undefined : form())).status).toBe(404);
  }
});

it("成員能報名，但只有主揪能修改或取消活動", async () => {
  const id = await openEvent();
  const api = await login("Ub");
  await api("POST", "/group", { g: await groupLink() });
  expect((await api("PUT", `/events/${id}/signup`, { guests: 1 })).body).toMatchObject({ headcount: 2, mine: { guests: 1, status: "going" }, canEdit: false });
  expect((await api("PUT", `/events/${id}`, form())).status).toBe(403);
  expect((await api("POST", `/events/${id}/cancel`)).status).toBe(403);
  expect((await api("PUT", `/events/${id}/signup`, { guests: 11 })).status).toBe(400);
  expect((await api("PUT", `/events/${id}/signup`, { guests: -1 })).status).toBe(400);
});

it("回應不含 LINE userId", async () => {
  const id = await openEvent();
  await say("Ub", `報名 ${id}`);
  const res = await (await login("Ua"))("GET", `/events/${id}`);
  expect(JSON.stringify(res.body)).not.toMatch(/"U[ab]"/);
});

it("同時搶最後一個名額，只有一個人搶到", async () => {
  const id = await openEvent({ capacity: "1" });
  const users = ["Ua", "Ub", "Uc", "Ud"];
  const apis = await Promise.all(users.map(login));
  const g = await groupLink();
  await Promise.all(apis.map((api) => api("POST", "/group", { g })));
  const results = await Promise.all(apis.map((api) => api("PUT", `/events/${id}/signup`, { guests: 0 })));
  expect(results.filter((r) => r.body.mine.status === "going")).toHaveLength(1);
  expect((await apis[0]!("GET", `/events/${id}`)).body).toMatchObject({ headcount: 1, waiting: 3 });
});

it("有位子的人多帶朋友超額時保留原報名；候補坐不下就先補後面坐得下的", async () => {
  const id = await openEvent({ capacity: "3" });
  await say("Ua", `報名 ${id} +1`);
  await say("Ub", `報名 ${id}`);
  expect((await say("Ua", `報名 ${id} +2`))[0].text).toContain("維持原本的報名");
  await say("Uc", `報名 ${id} +1`);
  await say("Ud", `報名 ${id}`);
  // 空出 1 位：小成要 2 位坐不下，補小迪
  expect((await say("Ub", `取消 ${id}`))[0].text).toContain("遞補成功：小迪");
  // 小安少帶一位又空出 1 位，小成仍坐不下；小迪取消後才補上
  await say("Ua", `報名 ${id} +0`);
  expect((await say("Ud", `取消 ${id}`))[0].text).toContain("遞補成功：小成（+1）");
});

it("調高上限會遞補，調低到已報名人數以下會被擋", async () => {
  const id = await openEvent({ capacity: "1" });
  await say("Ua", `報名 ${id}`);
  await say("Ub", `報名 ${id}`);
  const api = await login("Ua");
  expect((await api("PUT", `/events/${id}`, form({ capacity: "2" }))).body).toMatchObject({ headcount: 2, waiting: 0 });
  expect((await api("PUT", `/events/${id}`, form({ capacity: "1" }))).status).toBe(409);
});

it("取消活動後不能報名，群組會收到通知", async () => {
  const id = await openEvent();
  const api = await login("Ua");
  expect((await api("POST", `/events/${id}/cancel`)).body.cancelled).toBe(true);
  expect((await api("PUT", `/events/${id}/signup`, { guests: 0 })).status).toBe(409);
  expect((await say("Ub", "哈囉"))[0].text).toContain("已由主揪取消");
});

it("活動開始後不能報名或取消報名", async () => {
  const id = await openEvent();
  await say("Ua", `報名 ${id}`);
  await env.DB.prepare("UPDATE events SET starts_at = 1 WHERE id = ?1").bind(id).run();
  expect((await say("Ub", `報名 ${id}`))[0].text).toContain("不能報名");
  expect((await say("Ua", `取消 ${id}`))[0].text).toContain("不能取消");
});
