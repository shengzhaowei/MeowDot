import { execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const GOOGLE_NOTEBOOK_MCP_URL = "https://notebook.googleapis.com/mcp";
export const GOOGLE_NOTEBOOK_SCOPE = "https://www.googleapis.com/auth/notebook";
const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

export interface StoredGoogleNotebookAuth {
  clientId: string;
  clientSecret: string;
  projectId?: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  updatedAt: string;
}

export interface GoogleNotebookOAuthSession {
  sessionId: string;
  state: string;
  clientId: string;
  clientSecret: string;
  projectId?: string;
  redirectUri: string;
  authUrl: string;
  status: "pending" | "success" | "error";
  error?: string;
  createdAt: number;
}

const sessionsById = new Map<string, GoogleNotebookOAuthSession>();
const sessionsByState = new Map<string, GoogleNotebookOAuthSession>();

function loadMasterKey(dataDir: string): Buffer {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const keyPath = join(dataDir, "web-secret.key");
  if (existsSync(keyPath)) {
    const raw = readFileSync(keyPath);
    if (raw.length === 32) return raw;
  }
  const key = randomBytes(32);
  writeFileSync(keyPath, key, { mode: 0o600 });
  return key;
}

function authFilePath(dataDir: string): string {
  return join(dataDir, "google-notebook-auth.enc");
}

export function saveGoogleNotebookAuth(dataDir: string, payload: StoredGoogleNotebookAuth): void {
  const key = loadMasterKey(dataDir);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plain = Buffer.from(JSON.stringify(payload), "utf8");
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  writeFileSync(authFilePath(dataDir), Buffer.concat([iv, tag, enc]), { mode: 0o600 });
}

export function loadGoogleNotebookAuth(dataDir: string): StoredGoogleNotebookAuth | null {
  const path = authFilePath(dataDir);
  if (!existsSync(path)) return null;
  try {
    const key = loadMasterKey(dataDir);
    const buf = readFileSync(path);
    if (buf.length < 28) return null;
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const json = Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
    return JSON.parse(json) as StoredGoogleNotebookAuth;
  } catch {
    return null;
  }
}

export function clearGoogleNotebookAuth(dataDir: string): void {
  const path = authFilePath(dataDir);
  if (existsSync(path)) {
    rmSync(path, { force: true });
  }
}

export async function detectGcloudAdc(): Promise<{ available: boolean; projectId?: string }> {
  try {
    const cmd = process.platform === "win32" ? "gcloud.cmd" : "gcloud";
    await execFileAsync(cmd, ["--version"], { timeout: 4_000, windowsHide: true });
    let projectId: string | undefined;
    try {
      const proj = await execFileAsync(cmd, ["config", "get-value", "project"], {
        timeout: 4_000,
        windowsHide: true,
      });
      const val = proj.stdout.trim();
      if (val && val !== "(unset)") projectId = val;
    } catch {
      // Optional project id
    }
    return { available: true, projectId };
  } catch {
    return { available: false };
  }
}

export async function mintGcloudAdcToken(): Promise<{ accessToken: string; projectId?: string }> {
  const cmd = process.platform === "win32" ? "gcloud.cmd" : "gcloud";
  const { stdout } = await execFileAsync(
    cmd,
    ["auth", "application-default", "print-access-token"],
    {
      timeout: 12_000,
      windowsHide: true,
    },
  );
  const accessToken = stdout.trim();
  if (!accessToken) {
    throw new Error(
      "未获取到本机 gcloud ADC Token，请先运行 `gcloud auth application-default login`",
    );
  }
  const detected = await detectGcloudAdc();
  return { accessToken, projectId: detected.projectId };
}

function pruneSessions() {
  const cutoff = Date.now() - 15 * 60_000;
  for (const [id, s] of sessionsById) {
    if (s.createdAt < cutoff) {
      sessionsById.delete(id);
      sessionsByState.delete(s.state);
    }
  }
}

export function startGoogleNotebookOAuth(input: {
  clientId: string;
  clientSecret: string;
  projectId?: string;
  redirectUri: string;
}): GoogleNotebookOAuthSession {
  pruneSessions();
  const sessionId = randomUUID();
  const state = randomBytes(24).toString("base64url");
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", input.clientId.trim());
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_NOTEBOOK_SCOPE);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);

  const session: GoogleNotebookOAuthSession = {
    sessionId,
    state,
    clientId: input.clientId.trim(),
    clientSecret: input.clientSecret.trim(),
    projectId: input.projectId?.trim() || undefined,
    redirectUri: input.redirectUri,
    authUrl: url.toString(),
    status: "pending",
    createdAt: Date.now(),
  };
  sessionsById.set(sessionId, session);
  sessionsByState.set(state, session);
  return session;
}

export function getGoogleNotebookSession(
  sessionId: string,
): GoogleNotebookOAuthSession | undefined {
  return sessionsById.get(sessionId);
}

export async function handleGoogleNotebookOAuthCallback(
  dataDir: string,
  params: { code?: string | null; state?: string | null; error?: string | null },
): Promise<{ ok: boolean; message: string }> {
  const state = params.state || "";
  const session = sessionsByState.get(state);
  if (!session) {
    return { ok: false, message: "无效或已过期的授权会话，请返回 meowDot 重新发起。" };
  }
  if (params.error) {
    session.status = "error";
    session.error = `Google 授权被拒绝或失败：${params.error}`;
    return { ok: false, message: session.error };
  }
  if (!params.code) {
    session.status = "error";
    session.error = "未收到 Google 授权码（code）。";
    return { ok: false, message: session.error };
  }

  try {
    const body = new URLSearchParams({
      code: params.code,
      client_id: session.clientId,
      client_secret: session.clientSecret,
      redirect_uri: session.redirectUri,
      grant_type: "authorization_code",
    });
    const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !data.access_token) {
      session.status = "error";
      session.error = `换取 Google Token 失败：${data.error_description || data.error || res.statusText}`;
      return { ok: false, message: session.error };
    }

    saveGoogleNotebookAuth(dataDir, {
      clientId: session.clientId,
      clientSecret: session.clientSecret,
      projectId: session.projectId,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      updatedAt: new Date().toISOString(),
    });

    session.status = "success";
    return { ok: true, message: "Google NotebookLM 授权成功！你可以关闭此页面并返回 meowDot。" };
  } catch (err) {
    session.status = "error";
    session.error = err instanceof Error ? err.message : "换取 Token 时网络异常";
    return { ok: false, message: session.error };
  }
}

/** Tests connectivity & MCP initialize handshake against https://notebook.googleapis.com/mcp. */
export async function testGoogleNotebookToken(
  accessToken: string,
  projectId?: string,
): Promise<{ ok: boolean; serverInfo?: unknown; error?: string }> {
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken.trim()}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (projectId?.trim()) {
      headers["x-goog-user-project"] = projectId.trim();
    }
    const res = await fetch(GOOGLE_NOTEBOOK_MCP_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "meowdot", version: "1.0.0" },
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    if (!res.ok) {
      let detail = text.slice(0, 260);
      try {
        const parsed = JSON.parse(text) as { error?: { message?: string } };
        if (parsed.error?.message) detail = parsed.error.message;
      } catch {
        // Keep snippet
      }
      return {
        ok: false,
        error: `Google Notebook MCP 返回 HTTP ${res.status}：${detail}`,
      };
    }
    // Parse JSON or SSE `data: {...}`
    let payload: { result?: { serverInfo?: unknown }; error?: { message?: string } } | null = null;
    try {
      payload = JSON.parse(text);
    } catch {
      const dataLine = text
        .split(/\r?\n/)
        .find((l) => l.startsWith("data:"))
        ?.slice(5)
        .trim();
      if (dataLine) payload = JSON.parse(dataLine);
    }
    if (payload?.error) {
      return { ok: false, error: payload.error.message || "MCP 握手失败" };
    }
    return { ok: true, serverInfo: payload?.result?.serverInfo };
  } catch (err) {
    return {
      ok: false,
      error: `无法访问 notebook.googleapis.com/mcp（国内网络可能需要开启代理）：${
        err instanceof Error ? err.message : "网络异常"
      }`,
    };
  }
}
