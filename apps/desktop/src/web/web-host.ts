import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BrainHost } from "@pibot/brain-app";

const KNOWN_PROVIDER_ENV_KEYS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "DEEPSEEK_API_KEY",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "MISTRAL_API_KEY",
  "XAI_API_KEY",
  "MOONSHOT_API_KEY",
  "DASHSCOPE_API_KEY",
  "ZHIPU_API_KEY",
  "MINIMAX_API_KEY",
  "VOLCENGINE_API_KEY",
  "ARK_API_KEY",
  "SILICONFLOW_API_KEY",
];

function loadOrCreateMasterKey(dataDir: string): Buffer {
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

export interface WebHostSideChannel {
  openExternal(url: string): void;
  pickFolder(defaultPath: string, signal?: AbortSignal): Promise<string | null>;
  confirmCommand(
    input: { command: string; args: readonly string[]; networkDomains: readonly string[] },
    signal?: AbortSignal,
  ): Promise<{ approved: boolean }>;
  notify(params: { title: string; body: string }): void;
}

/**
 * Plain-Node BrainHost implementation for Web PiBot.
 * Replaces Electron safeStorage/dialogs with AES-256-GCM keyfile encryption and WebSocket browser delegation.
 */
export function createWebBrainHost(dataDir: string, channel: WebHostSideChannel): BrainHost {
  const masterKey = loadOrCreateMasterKey(dataDir);
  const defaultWorkspace = join(dataDir, "workspace");
  mkdirSync(defaultWorkspace, { recursive: true });

  return {
    secrets: {
      isAvailable: async () => true,
      encrypt: async (plain: string) => {
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", masterKey, iv);
        const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
        const tag = cipher.getAuthTag();
        const combined = Buffer.concat([iv, tag, enc]);
        return new Uint8Array(combined.buffer, combined.byteOffset, combined.byteLength);
      },
      decrypt: async (bytes: Uint8Array) => {
        const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (buf.length < 28) throw new Error("Invalid encrypted secret payload");
        const iv = buf.subarray(0, 12);
        const tag = buf.subarray(12, 28);
        const enc = buf.subarray(28);
        const decipher = createDecipheriv("aes-256-gcm", masterKey, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
      },
    },
    env: {
      detect: async () =>
        KNOWN_PROVIDER_ENV_KEYS.filter((name) => Boolean(process.env[name]?.trim())),
      read: async (name: string) => {
        if (!KNOWN_PROVIDER_ENV_KEYS.includes(name)) return undefined;
        const value = process.env[name]?.trim();
        return value || undefined;
      },
    },
    openExternal: async (url) => {
      channel.openExternal(url);
    },
    pickFolder: async (signal, options) => {
      const target = options?.defaultPath || defaultWorkspace;
      return channel.pickFolder(target, signal);
    },
    confirmConnectorCommand: async (input, signal) => {
      return channel.confirmCommand(
        {
          command: input.command,
          args: input.args,
          networkDomains: input.networkDomains,
        },
        signal,
      );
    },
    notify: async (params) => {
      channel.notify({ title: params.title, body: params.body });
      // Fire-and-forget broadcast to the browser tab, which shows the
      // notification when Notification permission is granted; the server gets
      // no acknowledgement back, so this reports the handoff as shown.
      return { shown: true };
    },
  };
}
