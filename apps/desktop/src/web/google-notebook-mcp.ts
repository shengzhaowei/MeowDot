#!/usr/bin/env node
/**
 * Transparent Auto-Refreshing Stdio -> Streamable HTTP MCP Bridge for Google NotebookLM
 * (`https://notebook.googleapis.com/mcp`).
 *
 * Reads encrypted OAuth tokens from `<MEOWDOT_DATA_DIR>/google-notebook-auth.enc`
 * (or optional `GOOGLE_NOTEBOOK_TOKEN` env), automatically refreshes expired Google
 * OAuth tokens via `refresh_token`, and transparently proxies all MCP JSON-RPC 2.0
 * requests (`initialize`, `tools/list`, `tools/call`, etc.) to `notebook.googleapis.com/mcp`.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const MCP_URL = (
  process.env.GOOGLE_NOTEBOOK_MCP_URL || "https://notebook.googleapis.com/mcp"
).trim();
const DATA_DIR = (process.env.MEOWDOT_DATA_DIR || "").trim();
const STATIC_TOKEN = (process.env.GOOGLE_NOTEBOOK_TOKEN || "").trim();
const STATIC_PROJECT_ID = (process.env.GOOGLE_CLOUD_PROJECT || "").trim();
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

interface StoredAuth {
  clientId: string;
  clientSecret: string;
  projectId?: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  updatedAt: string;
}

let mcpSessionId: string | null = null;

function readMasterKey(): Buffer | null {
  if (!DATA_DIR) return null;
  const keyPath = join(DATA_DIR, "web-secret.key");
  if (!existsSync(keyPath)) return null;
  const raw = readFileSync(keyPath);
  return raw.length === 32 ? raw : null;
}

function loadStoredAuth(): StoredAuth | null {
  if (!DATA_DIR) return null;
  const filePath = join(DATA_DIR, "google-notebook-auth.enc");
  const key = readMasterKey();
  if (!key || !existsSync(filePath)) return null;
  try {
    const buf = readFileSync(filePath);
    if (buf.length < 28) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    const json = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString(
      "utf8",
    );
    return JSON.parse(json) as StoredAuth;
  } catch {
    return null;
  }
}

function saveStoredAuth(auth: StoredAuth): void {
  if (!DATA_DIR) return;
  const key = readMasterKey();
  if (!key) return;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(auth), "utf8")),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  writeFileSync(join(DATA_DIR, "google-notebook-auth.enc"), Buffer.concat([iv, tag, enc]), {
    mode: 0o600,
  });
}

async function resolveBearer(): Promise<{ accessToken: string; projectId?: string }> {
  if (STATIC_TOKEN) {
    return { accessToken: STATIC_TOKEN, projectId: STATIC_PROJECT_ID || undefined };
  }
  const auth = loadStoredAuth();
  if (!auth?.accessToken) {
    throw new Error(
      "尚未完成 Google NotebookLM 授权，请前往「连接应用 → Google NotebookLM」登录。",
    );
  }

  const needsRefresh = auth.expiresAt && auth.expiresAt - 180_000 < Date.now();
  if (needsRefresh && auth.refreshToken && auth.clientId && auth.clientSecret) {
    const body = new URLSearchParams({
      client_id: auth.clientId,
      client_secret: auth.clientSecret,
      refresh_token: auth.refreshToken,
      grant_type: "refresh_token",
    });
    const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !data.access_token) {
      throw new Error(
        `Google OAuth Token 自动续期失败：${data.error_description || data.error || res.statusText}`,
      );
    }
    const updated: StoredAuth = {
      ...auth,
      accessToken: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      updatedAt: new Date().toISOString(),
    };
    saveStoredAuth(updated);
    return {
      accessToken: updated.accessToken,
      projectId: updated.projectId || STATIC_PROJECT_ID || undefined,
    };
  }

  return {
    accessToken: auth.accessToken,
    projectId: auth.projectId || STATIC_PROJECT_ID || undefined,
  };
}

function send(msg: unknown) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function forwardRpc(
  rawLine: string,
  parsed: { id?: string | number | null; method?: string },
) {
  const hasId = parsed.id !== undefined && parsed.id !== null;
  try {
    const { accessToken, projectId } = await resolveBearer();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (projectId) headers["x-goog-user-project"] = projectId;
    if (mcpSessionId) headers["Mcp-Session-Id"] = mcpSessionId;

    const res = await fetch(MCP_URL, {
      method: "POST",
      headers,
      body: rawLine,
      signal: AbortSignal.timeout(60_000),
    });

    const newSession = res.headers.get("mcp-session-id");
    if (newSession) mcpSessionId = newSession;

    if (!hasId) return; // JSON-RPC notification

    const contentType = res.headers.get("content-type") || "";
    const text = await res.text();

    if (!res.ok) {
      send({
        jsonrpc: "2.0",
        id: parsed.id,
        error: {
          code: -32000,
          message: `Google Notebook MCP HTTP ${res.status}: ${text.slice(0, 400)}`,
        },
      });
      return;
    }

    if (!text.trim()) {
      send({ jsonrpc: "2.0", id: parsed.id, result: {} });
      return;
    }

    if (contentType.includes("text/event-stream")) {
      // Extract JSON-RPC frames from SSE stream
      const lines = text.split(/\r?\n/);
      let replied = false;
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        try {
          const obj = JSON.parse(payload);
          send(obj);
          replied = true;
        } catch {
          // Ignore non-JSON SSE keepalive
        }
      }
      if (!replied) {
        send({ jsonrpc: "2.0", id: parsed.id, result: {} });
      }
      return;
    }

    try {
      send(JSON.parse(text));
    } catch {
      send({
        jsonrpc: "2.0",
        id: parsed.id,
        error: { code: -32603, message: `无效 JSON 响应: ${text.slice(0, 300)}` },
      });
    }
  } catch (err) {
    if (!hasId) return;
    send({
      jsonrpc: "2.0",
      id: parsed.id,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : String(err),
      },
    });
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed: { id?: string | number | null; method?: string };
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return;
  }
  void forwardRpc(trimmed, parsed);
});
