import { COMMAND_LABELS } from "./model.js";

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

export function readSettings(value) {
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

export class GitHubClient {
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
