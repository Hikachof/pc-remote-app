import { COMMAND_LABELS, commandProgress, errorMessage, makeCommand, viewStatus } from "./model.js";
import { GitHubClient, readSettings } from "./sync.js";
import { DemoClient } from "./demo.js";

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
