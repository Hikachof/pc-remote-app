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

export { COMMAND_LABELS };

export function makeCommand(cmd, now = Date.now() / 1000, random = globalThis.crypto) {
  if (!Object.hasOwn(COMMAND_LABELS, cmd) || !Number.isFinite(now)) throw new TypeError("命令の形が違います");
  const id = Array.from(random.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, "0")).join("");
  return { v: 1, id, cmd, ts: now };
}

export function remainingSeconds(until, now) {
  return Number.isFinite(until) ? Math.max(0, Math.ceil(until - now)) : null;
}

export function viewStatus(status, now, error = "") {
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

export function errorMessage(error) {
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

export function commandProgress(operation, status, now) {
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
