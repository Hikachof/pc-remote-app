export class DemoClient {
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
