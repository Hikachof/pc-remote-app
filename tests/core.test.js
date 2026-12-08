import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { commandProgress, errorMessage, makeCommand, remainingSeconds, viewStatus } from "../assets/js/model.js";
import { GitHubClient, readSettings } from "../assets/js/sync.js";
import { DemoClient } from "../assets/js/demo.js";

const time = 1000;
const awake = {
  v: 1, updated_at: time, windows: { state: "awake", fresh: true, busy: true, busy_reasons: ["一", "二", "三"] },
};

test("起きている時は予約ボタンが使え、仕事の説明を 2 件まで出す", () => {
  const view = viewStatus(awake, time + 5);
  assert.equal(view.awake, true);
  assert.equal(view.wakeStrong, false);
  assert.equal(view.pending, false);
  assert.equal(view.age, 5);
  assert.deepEqual(view.reasons, ["一", "二"]);
  assert.equal(view.moreReasons, 1);
});

test("眠っている・返事がない・切り替え中のどれでも起こすボタンが目立つ", () => {
  for (const state of ["asleep_or_off", "unknown", "going_to_sleep", "shutting_down"]) {
    const view = viewStatus({ ...awake, windows: { state } }, time);
    assert.equal(view.awake, false);
    assert.equal(view.wakeStrong, true);
    assert.ok(view.unavailable);
  }
});

test("予約・秒読みに取り消しが出て、残りは切り上げて 0 秒で止まる", () => {
  const reserved = viewStatus({ ...awake, windows: { ...awake.windows, reservation: "shutdown_when_done" } }, time);
  assert.equal(reserved.pending, true);
  assert.equal(reserved.reservation, "仕事が終わったら電源を切る");
  const counting = viewStatus({
    ...awake, windows: { ...awake.windows, countdown_mode: "sleep", countdown_until: time + 13.2 },
  }, time);
  assert.equal(counting.pending, true);
  assert.equal(counting.remaining, 14);
  assert.equal(remainingSeconds(time + 13.2, time + 15), 0);
  assert.equal(remainingSeconds(null, time), null);
});

test("90 秒を過ぎると Mac から返事なしを表示して、予約と急ぎの操作を押せなくする", () => {
  assert.equal(viewStatus(awake, time + 90).awake, true);
  const stale = viewStatus(awake, time + 90.1);
  assert.equal(stale.awake, false);
  assert.equal(stale.stale, true);
  assert.equal(stale.symbol, "△");
  assert.equal(stale.headline, "Mac から返事がありません");
});

test("命令 JSON は版・押すたびに違う英数字の ID・小数つきの秒を持つ", () => {
  const first = makeCommand("wake", time + 0.5, webcrypto);
  assert.deepEqual(Object.keys(first), ["v", "id", "cmd", "ts"]);
  assert.equal(first.v, 1);
  assert.equal(first.cmd, "wake");
  assert.equal(first.ts, time + 0.5);
  assert.match(first.id, /^[A-Za-z0-9]{12,64}$/);
  assert.notEqual(first.id, makeCommand("wake", time + 0.5, webcrypto).id);
  assert.throws(() => makeCommand("unknown", time, webcrypto));
});

test("違う ID の返事を取り違えず、20 秒待っても返事がなければ案内を出す", () => {
  const command = makeCommand("wake", time, webcrypto);
  const operation = { command, sentAt: time + 1, ack: { id: "other", cmd: "wake" } };
  assert.equal(commandProgress(operation, awake, time + 20).stage, "sent");
  assert.match(commandProgress(operation, awake, time + 21).detail, /予備のショートカット/);
  operation.ack = { id: command.id, cmd: "wake", at: time + 3, result: "wake_sent" };
  assert.deepEqual(commandProgress(operation, awake, time + 5), {
    stage: "arrived", arrived: 3, detail: "起こす合図を送りました",
  });
  assert.equal(commandProgress(operation, { ...awake, wake: { state: "answered" } }, time + 10).detail, "起きました");
});

test("Windows の新しい返事と秒読みがそろうと、受け付けた操作を表示する", () => {
  const command = makeCommand("sleep_now", time, webcrypto);
  const ack = { id: command.id, cmd: "sleep_now", at: time + 3, result: "forwarded" };
  const operation = { command, ack, sentAt: time + 1 };
  const windows = { ...awake.windows, last_contact: time + 2, countdown_mode: "sleep", countdown_until: time + 63 };
  assert.equal(commandProgress(operation, { windows }, time + 5).stage, "arrived");
  windows.last_contact = time + 4;
  assert.equal(commandProgress(operation, { windows }, time + 5).detail, "Windows が受け付けました（あと 58 秒で眠ります）");
  ack.result = "ignored_newer_pending";
  assert.equal(commandProgress(operation, { windows }, time + 5).stage, "stopped");
});

test("通信のエラーは決めた日本語で出し、サーバーの文をそのまま出さない", () => {
  assert.equal(errorMessage({ code: 401 }), "鍵がちがうか、期限が切れています");
  assert.equal(errorMessage({ code: 404 }), "置き場の名前か、鍵の許可がちがいます");
  assert.equal(errorMessage({ code: "network" }), "ネットにつながっていません");
  assert.doesNotMatch(errorMessage(Object.assign(new Error("sample-value"), { code: 500 })), /sample-value/);
  assert.throws(() => readSettings({ token: "sample-value", repo: "../bad" }), { code: "settings" });
});

const sample = { token: "sample-value", repo: "owner/name" };
const fakeResponse = (status, body, headers) => ({
  status, ok: status >= 200 && status < 300, json: async () => body, headers: new Headers(headers),
});

test("様子の読み取りは ETag を自分で送り、304 で前の様子を返す", async () => {
  const calls = [];
  const responses = [fakeResponse(200, awake, { ETag: '"first"' }), fakeResponse(304)];
  const client = new GitHubClient(sample, async (url, options) => {
    calls.push([url, options]);
    return responses.shift();
  });
  assert.equal(await client.readStatus(), awake);
  assert.equal(await client.readStatus(), awake);
  assert.match(calls[1][0], /status\.json\?ref=main$/);
  assert.equal(calls[1][1].headers["If-None-Match"], '"first"');
  assert.equal(calls[1][1].headers.Accept, "application/vnd.github.raw+json");
  assert.equal(calls[1][1].cache, "no-store");
});

test("書き込みの競合では版を取り直して同じ命令を 1 回送り直す", async () => {
  const calls = [];
  const responses = [fakeResponse(200, { sha: "a" }), fakeResponse(409),
    fakeResponse(200, { sha: "b" }), fakeResponse(200, { content: { sha: "c" } })];
  const client = new GitHubClient(sample, async (_url, options) => {
    calls.push(options);
    return responses.shift();
  });
  const command = makeCommand("wake", time, webcrypto);
  await client.send(command);
  assert.deepEqual(calls.map(({ method }) => method), ["GET", "PUT", "GET", "PUT"]);
  const payloads = calls.filter(({ method }) => method === "PUT").map(({ body }) => JSON.parse(body));
  assert.deepEqual(payloads.map(({ sha }) => sha), ["a", "b"]);
  assert.equal(payloads[1].branch, "main");
  assert.deepEqual(JSON.parse(atob(payloads[1].content)), command);
});

test("様子の問い合わせで別の端末の未受け取り命令を上書きしない", async () => {
  const pending = makeCommand("shutdown_now", time - 5, webcrypto);
  const calls = [];
  const client = new GitHubClient(sample, async (_url, options) => {
    calls.push(options.method);
    return fakeResponse(200, { sha: "a", encoding: "base64", content: btoa(JSON.stringify(pending)) });
  });
  assert.equal(await client.send(makeCommand("status", time, webcrypto)), false);
  assert.deepEqual(calls, ["GET"]);
});

test("デモは通信なしで 6 つの場面に切り替わる", async () => {
  const client = new DemoClient();
  for (const [scenario, field] of [["awake", "awake"], ["asleep", "wakeStrong"], ["reserved", "pending"],
    ["counting", "pending"], ["stale", "stale"]]) {
    client.select(scenario, time);
    assert.equal(viewStatus(await client.readStatus(null, time + 1), time + 1)[field], true);
  }
  client.select("error", time);
  await assert.rejects(client.readStatus(null, time + 1), { code: 401 });
});

test("通信の関数を渡さない時、fetch をブラウザーと同じ決まり（this を付けない）で呼ぶ", async () => {
  const original = globalThis.fetch;
  // ブラウザーの fetch は、this が window（か undefined）でないと TypeError を投げる。それをまねる。
  globalThis.fetch = function (url, options) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    return Promise.resolve(fakeResponse(200, awake, { ETag: '"first"' }));
  };
  try {
    assert.equal(await new GitHubClient(sample).readStatus(), awake);
  } finally {
    globalThis.fetch = original;
  }
});
