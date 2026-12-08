// 自動生成。元の JS を直したら node tools/build_file_demo.mjs を実行する。
(() => {
"use strict";

const COMMAND_LABELS = Object.freeze({
  wake: "起こす",
  status: "様子を見る",
  sleep_when_done: "終わったら眠らせる",
  shutdown_when_done: "終わったら電源を切る",
  cancel: "取り消す",
  sleep_now: "今すぐ眠らせる",
  shutdown_now: "今すぐ電源を切る",
});

const WINDOWS_STATES = {
  awake: ["○", "Windows は起きています"],
  going_to_sleep: ["🌙", "スリープに移っています"],
  shutting_down: ["✖", "電源を切っています"],
  asleep_or_off: ["🌙", "眠っているか電源オフ"],
  unknown: ["△", "Windows から返事がありません"],
};


function makeCommand(cmd, now = Date.now() / 1000, random = globalThis.crypto) {
  if (!Object.hasOwn(COMMAND_LABELS, cmd) || !Number.isFinite(now)) throw new TypeError("命令の形が違います");
  const id = Array.from(random.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, "0")).join("");
  return { v: 1, id, cmd, ts: now };
}

function remainingSeconds(until, now) {
  return Number.isFinite(until) ? Math.max(0, Math.ceil(until - now)) : null;
}

function viewStatus(status, now, error = "") {
  const age = Number.isFinite(status?.updated_at) ? Math.max(0, Math.floor(now - status.updated_at)) : null;
  const stale = age !== null && now - status.updated_at > 90;
  const windows = status?.windows;
  const state = windows && Object.hasOwn(WINDOWS_STATES, windows.state) ? windows.state : "unknown";
  const awake = !stale && !error && state === "awake" && windows.fresh === true;
  const knowsWork = !stale && windows?.fresh;
  const activePlan = Boolean(windows?.reservation || windows?.countdown_mode);
  const pending = activePlan && !stale;
  const remaining = pending ? remainingSeconds(windows.countdown_until, now) : null;
  const [symbol, headline] = stale ? ["△", "Mac から返事がありません"]
    : !status && error ? ["△", "様子を読めません"]
    : !status ? ["…", "様子を確認しています"] : WINDOWS_STATES[state];
  const action = windows?.reservation === "shutdown_when_done" || windows?.countdown_mode === "shutdown"
    ? "電源を切る" : "眠らせる";
  const reasons = Array.isArray(windows?.busy_reasons) ? windows.busy_reasons : [];
  return {
    state: stale || !status ? "unknown" : state, symbol, headline, age, stale,
    awake, wakeStrong: !awake, pending, remaining,
    work: !knowsWork ? "確認できません" : windows.busy ? "仕事中" : "待機中",
    reasons: knowsWork && windows.busy ? reasons.slice(0, 2) : [],
    moreReasons: knowsWork && windows.busy ? Math.max(0, reasons.length - 2) : 0,
    reservation: pending ? (remaining === null ? `仕事が終わったら${action}` : `あと ${remaining} 秒で${action}`)
      : stale || !windows?.fresh ? "確認できません" : "なし",
    unavailable: stale || error ? "様子が確認できると操作できます。"
      : awake ? "" : "Windows が起きているときに使えます。",
  };
}

function errorMessage(error) {
  switch (error?.code) {
    case 401: return "鍵がちがうか、期限が切れています";
    case 403: return "鍵の許可か、GitHub の利用上限を確かめてください";
    case 404: return "置き場の名前か、鍵の許可がちがいます";
    case 409:
    case 422: return "命令が重なりました。もう一度押してください";
    case 429: return "利用上限に達しました。少し待ってからお試しください";
    case "network": return error.detail ? `GitHub と通信できません（${error.detail}）` : "ネットにつながっていません";
    case "newer": return "すでに新しい操作が送られています";
    case "data": return "様子のメモを読めません";
    case "settings": return "鍵と置き場の名前を確かめてください";
    default: return "私書箱に接続できません。少し待ってからお試しください";
  }
}

function commandProgress(operation, status, now) {
  const { command, sentAt, ack } = operation;
  if (!ack || ack.id !== command.id || ack.cmd !== command.cmd) {
    if (now - sentAt >= 20) {
      return { stage: "late", detail: "届いていないかもしれません。もう一度押すか、予備のショートカットを使ってください" };
    }
    return { stage: "sent", detail: "Mac からの返事を待っています" };
  }
  const arrived = Math.max(0, Math.round(ack.at - command.ts));
  const progress = (detail, stage = "arrived") => ({ stage, arrived, detail });
  switch (ack.result) {
    case "ignored_old": return progress("3 分より古い命令のため、実行しませんでした", "stopped");
    case "ignored_newer_pending": return progress("新しい命令が先に届いています", "stopped");
    case "invalid": return progress("Mac が命令を実行できませんでした", "stopped");
    case "status": return progress("様子を更新しました", "done");
    case "wake_sent":
      if (status?.wake?.state === "no_answer") return progress("起こす合図に Windows から返事がありません", "stopped");
      if (status?.wake?.state === "answered" && status.windows?.state === "awake") return progress("起きました", "done");
      return progress("起こす合図を送りました");
    case "forwarded": {
      const windows = status?.windows;
      const newerContact = windows?.fresh && windows.last_contact >= ack.at;
      const mode = command.cmd.startsWith("shutdown") ? "shutdown" : "sleep";
      const action = mode === "sleep" ? "眠ります" : "電源を切ります";
      if (newerContact) {
        if (command.cmd === "cancel" && !windows.reservation && !windows.countdown_mode) {
          return progress("Windows の予定が取り消されました", "done");
        }
        if (command.cmd.endsWith("_now") && windows.countdown_mode === mode) {
          const seconds = remainingSeconds(windows.countdown_until, now);
          return progress(seconds > 0 ? `Windows が受け付けました（あと ${seconds} 秒で${action}）`
            : "Windows が受け付けました", "done");
        }
        if (command.cmd === windows.reservation) return progress("Windows が予約を受け付けました", "done");
        if ((command.cmd === "sleep_now" && windows.state === "going_to_sleep") ||
            (command.cmd === "shutdown_now" && windows.state === "shutting_down")) {
          return progress(`Windows はまもなく${action}`, "done");
        }
      }
      return progress("Windows に預けました。受け付けるのを待っています");
    }
    default: return progress("Mac が受け付けました");
  }
}

const API = "https://api.github.com/repos";
const API_VERSION = "2022-11-28";
const RAW_TYPE = "application/vnd.github.raw+json";
const META_TYPE = "application/vnd.github+json";

class BoxError extends Error {
  constructor(code, detail = "") {
    super(String(code));
    this.code = code;
    // 困った時に、画面に小さく出す手がかり（鍵や置き場の名前は入れない）。
    this.detail = detail;
  }
}

function readSettings(value) {
  const token = typeof value?.token === "string" ? value.token.trim() : "";
  const repo = typeof value?.repo === "string" ? value.repo.trim() : "";
  if (!/^[\x21-\x7e]+$/.test(token) || !/^[\w-]+\/[\w.-]+$/.test(repo) ||
      [".", ".."].includes(repo.split("/")[1])) throw new BoxError("settings");
  return { token, repo };
}

function base64(text) {
  const bytes = new TextEncoder().encode(text);
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

function readCommandContent(metadata) {
  try {
    if (metadata.encoding !== "base64") return null;
    return JSON.parse(atob(metadata.content));
  } catch {
    return null;
  }
}

async function readResponse(response) {
  try {
    return await response.json();
  } catch {
    throw new BoxError("data");
  }
}

class GitHubClient {
  // fetch は、そのまま持ち歩いて this.transport(...) の形で呼ぶと、ブラウザーでは「呼び出し方がちがう」と断られる
  // （Node では通るので、テストでは気づけなかった。2026-12-08 に実機で「ネットにつながっていません」になった）。
  // だから、呼ぶたびに globalThis.fetch を呼び直す関数で包む。
  constructor(settings, transport = (...args) => globalThis.fetch(...args)) {
    const { token, repo } = readSettings(settings);
    this.token = token;
    this.endpoint = `${API}/${repo.split("/").map(encodeURIComponent).join("/")}/contents`;
    this.transport = transport;
    this.status = null;
    this.etag = null;
    this.sha = null;
  }

  async request(path, { method = "GET", accept = META_TYPE, body, signal, etag } = {}) {
    const headers = {
      Accept: accept,
      Authorization: `Bearer ${this.token}`,
      "X-GitHub-Api-Version": API_VERSION,
    };
    if (etag) headers["If-None-Match"] = etag;
    if (body) headers["Content-Type"] = "application/json";
    const timeout = AbortSignal.timeout(8000);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      return await this.transport(`${this.endpoint}/${path}${method === "GET" ? "?ref=main" : ""}`, {
        method, headers, body, signal: requestSignal, cache: "no-store", redirect: "error",
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new BoxError("network", `${error?.name || "Error"}: ${String(error?.message || "").slice(0, 80)}`);
    }
  }

  async readStatus(signal) {
    const response = await this.request("status.json", { accept: RAW_TYPE, etag: this.etag, signal });
    if (response.status === 304 && this.status) return this.status;
    if (!response.ok) throw new BoxError(response.status);
    const status = await readResponse(response);
    if (status?.v !== 1 || !Number.isFinite(status.updated_at) || !status.windows) throw new BoxError("data");
    this.status = status;
    this.etag = response.headers.get("ETag");
    return status;
  }

  async readCommand(signal) {
    const response = await this.request("cmd.json", { signal });
    if (response.status === 404) {
      this.sha = "";
      return null;
    }
    if (!response.ok) throw new BoxError(response.status);
    const metadata = await readResponse(response);
    if (typeof metadata?.sha !== "string" || !metadata.sha) throw new BoxError("data");
    this.sha = metadata.sha;
    return readCommandContent(metadata);
  }

  async send(command, signal) {
    for (let attempt = 0; attempt < 2; attempt++) {
      // 様子の問い合わせで、別の端末が置いたばかりの操作を消さない。
      if (this.sha === null || command.cmd === "status") {
        const existing = await this.readCommand(signal);
        if (existing?.id === command.id) return true;
        const fresh = Number.isFinite(existing?.ts) && command.ts - existing.ts <= 180;
        if (fresh && command.cmd === "status" && Object.hasOwn(COMMAND_LABELS, existing.cmd) &&
            existing.cmd !== "status" && this.status?.ack?.id !== existing.id) return false;
        if (fresh && (existing.ts > command.ts ||
            (existing.ts === command.ts && existing.cmd === "cancel" && command.cmd !== "cancel"))) {
          if (command.cmd === "status") return false;
          throw new BoxError("newer");
        }
      }
      const response = await this.request("cmd.json", {
        method: "PUT", signal,
        body: JSON.stringify({
          message: "PC リモコンの命令を更新", branch: "main",
          content: base64(JSON.stringify(command)), ...(this.sha ? { sha: this.sha } : {}),
        }),
      });
      if (response.status === 409 || response.status === 422) {
        this.sha = null;
        if (attempt === 0) continue;
      }
      if (!response.ok) throw new BoxError(response.status);
      // PUT は成功している。返事から版を読めないときは次の送信前に取り直す。
      const result = await response.json().catch(() => null);
      this.sha = result?.content?.sha || null;
      return true;
    }
  }
}

class DemoClient {
  constructor() {
    this.select("awake");
  }

  select(scene, now = Date.now() / 1000) {
    this.scene = scene;
    this.since = now;
    this.command = null;
  }

  async send(command) {
    this.command = command;
    return true;
  }

  async readStatus(_signal, now = Date.now() / 1000) {
    if (this.scene === "error") throw Object.assign(new Error(), { code: 401 });
    const asleep = this.scene === "asleep";
    const status = {
      v: 1, updated_at: this.scene === "stale" ? this.since - 95 : now - 4,
      windows: {
        state: asleep ? "asleep_or_off" : "awake", fresh: !asleep, last_contact: asleep ? now - 300 : now,
        busy: this.scene === "awake" || this.scene === "reserved",
        busy_reasons: ["T3 Code で AI が実行中", "バックアップ中", "制作ソフトが実行中"],
        reservation: this.scene === "reserved" ? "sleep_when_done" : null,
        countdown_mode: this.scene === "counting" ? "sleep" : null,
        countdown_until: this.scene === "counting" ? this.since + 60 : null,
      },
      wake: { state: "none", requested_at: null }, ack: null,
    };
    const command = this.command;
    if (!command || now - command.ts < 2 || this.scene === "stale") return status;
    const windows = status.windows;
    const result = command.cmd === "wake" ? "wake_sent" : "forwarded";
    status.ack = { id: command.id, cmd: command.cmd, at: command.ts + 2, result };
    if (command.cmd === "wake") {
      const up = now - command.ts >= 7;
      status.wake = { state: up ? "answered" : "sent", requested_at: command.ts + 2 };
      if (up) Object.assign(windows, { state: "awake", fresh: true, last_contact: now });
    } else if (now - command.ts >= 4) {
      const mode = command.cmd.startsWith("shutdown") ? "shutdown" : "sleep";
      const until = command.ts + 64;
      windows.reservation = command.cmd.endsWith("_when_done") ? command.cmd : null;
      windows.countdown_mode = command.cmd.endsWith("_now") && now < until ? mode : null;
      windows.countdown_until = windows.countdown_mode ? until : null;
      if (command.cmd.endsWith("_now") && now >= until) {
        Object.assign(windows, { state: "asleep_or_off", fresh: false, busy: false });
      }
    }
    return status;
  }
}

const PREF_KEY = "pc-remote-theme";
const BOX_KEY = "pc-remote-app:settings";
const demo = location.protocol === "file:" || new URLSearchParams(location.search).get("demo") === "1";
const byId = (id) => document.getElementById(id);
const commandButtons = [...document.querySelectorAll("[data-cmd]")];
const themeButtons = [...document.querySelectorAll("[data-theme-pick]")];
const settingsDialog = byId("settings");
const confirmDialog = byId("confirm");
const clock = () => Date.now() / 1000;

let client = demo ? new DemoClient() : null;
let stored = null;
let status = null;
let connectionError = "";
let operation = null;
let sending = false;
let checking = false;
let editing = false;
let confirmAction = null;
let active = null;
let nextStatusCommand = 0;

function savedValue(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function feedback(id, message) {
  const element = byId(id);
  element.hidden = !message;
  setText(element, message);
}

function applyTheme(value) {
  const theme = ["a", "b", "c"].includes(value) ? value : "a";
  document.documentElement.dataset.theme = theme;
  for (const button of themeButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.themePick === theme));
  }
  try { localStorage.setItem(PREF_KEY, theme); } catch { /* ファイルで開くと端末に保存できないことがある。 */ }
}

function drawReasons(view) {
  const box = byId("work-reasons");
  const lines = [...view.reasons];
  if (view.moreReasons) lines.push(`ほか ${view.moreReasons} 件`);
  box.hidden = !lines.length;
  if (JSON.stringify(lines) === box.dataset.lines) return;
  box.dataset.lines = JSON.stringify(lines);
  const list = document.createElement("ul");
  for (const line of lines) {
    const item = document.createElement("li");
    item.textContent = line;
    list.append(item);
  }
  box.replaceChildren(list);
}

function drawProgress(now) {
  byId("progress").hidden = !operation;
  if (!operation) return;
  let progress = { stage: "sending", detail: "私書箱に命令を置いています" };
  if (operation.error) {
    progress = { stage: "error", detail: operation.error };
  } else if (operation.sentAt !== null) {
    progress = commandProgress(operation, status, now);
    if (progress.stage === "done" || progress.stage === "stopped") {
      operation.lastResult = progress;
    } else if (operation.lastResult) {
      // カウントが終わった後も、受付済みの操作を返事待ちに戻さない。
      progress = operation.lastResult;
      if (progress.stage === "done" && progress.detail.startsWith("Windows が受け付けました（")) {
        progress = { ...progress, detail: "Windows が受け付けました" };
      }
    }
  }
  const stageText = {
    sending: "送っています", sent: "送りました", late: "返事を待っています", error: "送れませんでした",
  }[progress.stage] ?? `Mac に届きました（${progress.arrived} 秒）`;
  setText(byId("progress-action"), COMMAND_LABELS[operation.command.cmd]);
  setText(byId("progress-stage"), stageText);
  setText(byId("progress-detail"), progress.detail);
  // 秒読みは読み上げ続けず、操作の段階が変わった時だけ知らせる。
  const announcement = `${operation.command.id}/${progress.stage}`;
  if (operation.announcement !== announcement) {
    setText(byId("announcement"), `${stageText}。${progress.detail}`);
    operation.announcement = announcement;
  }
}

function render() {
  const dashboard = Boolean(client && !editing);
  byId("dashboard").hidden = !dashboard;
  byId("setup").hidden = dashboard;
  byId("demo-panel").hidden = !demo;
  byId("settings-actions").hidden = demo;
  byId("forget-token").disabled = !stored || checking;
  byId("change-token").disabled = checking;
  byId("back-to-dashboard").hidden = !stored || !editing;
  byId("back-to-dashboard").disabled = checking;
  if (!dashboard) return;
  const now = clock();
  const view = viewStatus(status, now, connectionError);
  byId("state-card").dataset.state = view.state;
  setText(byId("state-headline"), view.headline);
  setText(byId("state-symbol"), view.symbol);
  setText(byId("status-age"), view.age === null ? "更新を確認中" : `更新：${view.age} 秒前`);
  setText(byId("work"), view.work);
  drawReasons(view);
  setText(byId("reservation"), view.reservation);
  byId("wake-note").hidden = view.wakeStrong;
  byId("wake-button").classList.toggle("filled", view.wakeStrong);
  byId("wake-button").classList.toggle("quiet", !view.wakeStrong);
  byId("cancel-button").hidden = !view.pending;
  byId("cancel-count").hidden = view.remaining === null;
  setText(byId("cancel-count"), view.remaining === null ? "" : `あと ${view.remaining} 秒`);
  byId("routine-hint").hidden = !view.unavailable;
  setText(byId("routine-hint"), view.unavailable);
  for (const button of commandButtons) {
    const name = button.dataset.cmd;
    button.disabled = sending || (name === "cancel" && !view.pending) ||
      (name !== "wake" && name !== "cancel" && !view.awake);
  }
  feedback("connection-error", connectionError);
  drawProgress(now);
}

function acceptStatus(value) {
  status = value;
  if (operation && value.ack?.id === operation.command.id && value.ack?.cmd === operation.command.cmd) {
    operation.ack = value.ack;
  }
}

async function updateStatus(activity) {
  if (activity.reading) return;
  activity.reading = true;
  try {
    const value = await activity.client.readStatus(activity.controller.signal);
    if (active !== activity) return;
    acceptStatus(value);
    connectionError = "";
    // 表示し続けているときも、変化なしで更新が 90 秒を超えないように確かめ直す。
    if (!demo && clock() - value.updated_at >= 70) requestStatus(activity);
  } catch (error) {
    if (active !== activity) return;
    if (demo) status = null;
    connectionError = errorMessage(error);
  } finally {
    activity.reading = false;
    if (active === activity) render();
  }
}

function requestStatus(activity) {
  const now = clock();
  if (demo || active !== activity || activity.refreshing || sending || now < nextStatusCommand) return;
  if (operation?.sentAt != null && !operation.ack &&
      !operation.error && now - operation.sentAt < 180) return;
  nextStatusCommand = now + 20;
  activity.refreshing = activity.client.send(makeCommand("status", now), activity.controller.signal)
    .catch((error) => {
      if (active === activity) {
        connectionError = errorMessage(error);
        render();
      }
    })
    .finally(() => { activity.refreshing = null; });
}

function startActivity() {
  if (!client || editing || active || document.hidden) return;
  const activity = { client, controller: new AbortController(), reading: false, refreshing: false };
  active = activity;
  activity.timer = setInterval(() => updateStatus(activity), 2000);
  updateStatus(activity);
  requestStatus(activity);
}

function stopActivity() {
  if (!active) return;
  const activity = active;
  active = null;
  clearInterval(activity.timer);
  activity.controller.abort();
}

async function sendCommand(name) {
  if (!client || sending || (name.endsWith("_now") && !viewStatus(status, clock(), connectionError).awake)) return;
  const target = client;
  const current = { command: makeCommand(name), sentAt: null };
  operation = current;
  sending = true;
  render();
  try {
    // 自動の status の後に置く。互いの PUT が同じ版を使わないようにする。
    await active?.refreshing;
    if (target !== client || editing) return;
    await target.send(current.command);
    current.sentAt = clock();
    if (active) updateStatus(active);
  } catch (error) {
    current.error = errorMessage(error);
  } finally {
    sending = false;
    render();
  }
}

function showConfirm(name) {
  confirmAction = name;
  setText(byId("confirm-title"), `${COMMAND_LABELS[name]}操作を送りますか？`);
  setText(byId("confirm-copy"), "Windows が受け付けると、実行までの秒読みが始まります。");
  setText(byId("confirm-send"), COMMAND_LABELS[name]);
  confirmDialog.showModal();
}

function editSettings() {
  settingsDialog.close();
  stopActivity();
  editing = true;
  byId("repo").value = stored?.repo ?? "";
  byId("token").value = "";
  feedback("setup-feedback", "");
  render();
  byId(stored ? "token" : "repo").focus();
}

async function connect(value) {
  if (checking) return;
  checking = true;
  byId("setup-form").querySelector("button").disabled = byId("import-token").disabled = true;
  feedback("setup-feedback", "つながるか確かめています…");
  render();
  try {
    const entered = readSettings(value);
    const next = new GitHubClient(entered);
    const currentStatus = await next.readStatus();
    try {
      localStorage.setItem(BOX_KEY, JSON.stringify(entered));
    } catch {
      feedback("setup-feedback", "この端末に鍵を保存できません");
      return;
    }
    stored = entered;
    client = next;
    status = currentStatus;
    editing = false;
    operation = null;
    connectionError = "";
    nextStatusCommand = 0;
    byId("setup-form").reset();
    feedback("setup-feedback", "");
    startActivity();
  } catch (error) {
    feedback("setup-feedback", errorMessage(error));
  } finally {
    checking = false;
    byId("setup-form").querySelector("button").disabled = byId("import-token").disabled = false;
    render();
  }
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
  navigator.serviceWorker.register("./service-worker.js").then((registration) => {
    registration.update().catch(() => {});
    if (registration.waiting && navigator.serviceWorker.controller) registration.waiting.postMessage({ type: "SKIP_WAITING" });
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) worker.postMessage({ type: "SKIP_WAITING" });
      });
    });
  }).catch(() => {});
}

for (const button of commandButtons) {
  button.addEventListener("click", () => {
    const name = button.dataset.cmd;
    if (name.endsWith("_now")) showConfirm(name);
    else sendCommand(name);
  });
}
for (const button of themeButtons) button.addEventListener("click", () => applyTheme(button.dataset.themePick));
byId("open-settings").addEventListener("click", () => settingsDialog.showModal());
byId("close-settings").addEventListener("click", () => settingsDialog.close());
byId("change-token").addEventListener("click", editSettings);
byId("back-to-dashboard").addEventListener("click", () => {
  byId("setup-form").reset();
  editing = false;
  startActivity();
  render();
});
byId("forget-token").addEventListener("click", () => {
  try { localStorage.removeItem(BOX_KEY); } catch { return; }
  stopActivity();
  stored = client = status = operation = null;
  connectionError = "";
  editSettings();
  feedback("setup-feedback", "この端末の鍵を消しました");
});
byId("confirm-back").addEventListener("click", () => confirmDialog.close());
byId("confirm-send").addEventListener("click", () => {
  const name = confirmAction;
  confirmDialog.close();
  if (name) sendCommand(name);
});
confirmDialog.addEventListener("close", () => { confirmAction = null; });
byId("setup-form").addEventListener("submit", (event) => {
  event.preventDefault();
  connect({ token: byId("token").value, repo: byId("repo").value });
});
byId("import-token").addEventListener("click", () => byId("token-file").click());
byId("token-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    await connect(JSON.parse(await file.text()));
  } catch {
    feedback("setup-feedback", "鍵の JSON を読めません");
  }
});
byId("demo-scene").addEventListener("change", (event) => {
  operation = null;
  client.select(event.target.value);
  if (active) updateStatus(active);
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (confirmDialog.open) confirmDialog.close();
    stopActivity();
  } else {
    startActivity();
    render();
  }
});
window.addEventListener("pagehide", stopActivity);
window.addEventListener("pageshow", startActivity);

applyTheme(savedValue(PREF_KEY));
if (!demo) {
  const saved = savedValue(BOX_KEY);
  if (saved) {
    try {
      stored = readSettings(JSON.parse(saved));
      client = new GitHubClient(stored);
    } catch {
      feedback("setup-feedback", "鍵と置き場の名前を入れ直してください");
    }
  }
  registerServiceWorker();
}
setInterval(() => { if (!document.hidden) render(); }, 1000);
render();
startActivity();
})();
