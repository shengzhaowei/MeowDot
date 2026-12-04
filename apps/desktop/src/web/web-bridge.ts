import { en, zh } from "@pibot/i18n";
import { pickStartupLabels } from "../shared/startup-labels.ts";
import { decodeWire, encodeWire } from "./wire.ts";

const startupLabels = {
  zh: pickStartupLabels(zh),
  en: pickStartupLabels(en),
} as const;

function detectPlatform(): NodeJS.Platform {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("mac")) return "darwin";
  if (ua.includes("linux")) return "linux";
  return "win32";
}

function buildWsUrl(): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws`;
}

function emitBrainStatus(state: "starting" | "ready" | "restarting" | "failed") {
  window.postMessage(
    {
      type: "pibot:status",
      envelope: {
        jsonrpc: "2.0",
        method: "brain.status",
        params: { seq: 1, payload: { state } },
      },
    },
    "*",
  );
}

/**
 * Browser-side shim for Electron preload APIs (`window.pibotStartup` and `window.pibot`).
 * Bridges PiBot's renderer MessagePort RPC transparently onto a reconnecting WebSocket (`/ws`).
 */
export function installWebBridge(): void {
  if ("pibot" in window) return;

  const startupApi = Object.freeze({
    titleOverlay: false,
    async locale() {
      return navigator.language || "zh-CN";
    },
    async labels() {
      return startupLabels;
    },
    async ready() {
      // Web server handles initialization before WS connects.
    },
    async read() {
      return null;
    },
    async save() {
      // No local file startup cache needed in browser.
    },
    async clear() {},
    timing() {},
    onProgress() {
      return () => {};
    },
  });

  Object.defineProperty(window, "pibotStartup", {
    value: startupApi,
    writable: false,
    configurable: false,
  });

  const platform = detectPlatform();
  const startedAt = new Date().toISOString();
  const instanceId = crypto.randomUUID();
  let preferences: { exitBehavior: "stop" | "continue"; startAtLogin: boolean } = {
    exitBehavior: "continue",
    startAtLogin: false,
  };

  const unsupportedUpdateState = {
    phase: "idle" as const,
    currentVersion: "0.0.3-web",
    installable: false,
    reason: "dev" as const,
    notice: false,
  };

  const pibotApi = Object.freeze({
    platform,
    liveIsland: "unsupported" as const,
    async restartApp() {
      window.location.reload();
      return { status: "requested" as const };
    },
    async resolveProviderImport() {
      return { ok: true as const };
    },
    background: Object.freeze({
      async state() {
        return {
          status: "running" as const,
          activeRuns: 0,
          scheduledCount: 0,
        };
      },
      async restart() {
        window.location.reload();
        return { status: "restarted" as const };
      },
      async serviceState() {
        return {
          lifecycle: "ready" as const,
          instance: instanceId,
          version: "0.0.3-web",
          startedAt,
          preferences,
          effectiveExitBehavior: "continue" as const,
          clients: 1,
          management: {
            kind: platform === "darwin" ? ("launchd" as const) : ("task-scheduler" as const),
            available: false,
            registered: false,
            enabled: false,
            reason: "unpackaged" as const,
          },
        };
      },
      async preferences(
        patch: Partial<{ exitBehavior: "stop" | "continue"; startAtLogin: boolean }>,
      ) {
        preferences = { ...preferences, ...patch };
        return pibotApi.background.serviceState();
      },
      async stopService() {
        return { status: "requested" as const };
      },
    }),
    onPort(callback: (port: MessagePort, options?: { scheduled: boolean }) => void) {
      let disposed = false;
      let ws: WebSocket | null = null;
      let channel: MessageChannel | null = null;
      let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

      const connect = () => {
        if (disposed) return;
        ws = new WebSocket(buildWsUrl());

        ws.onopen = () => {
          if (disposed || !ws) return;
          channel?.port1.close();
          channel = new MessageChannel();
          const currentWs = ws;
          const port1 = channel.port1;

          port1.onmessage = (evt) => {
            if (currentWs.readyState === WebSocket.OPEN) {
              currentWs.send(encodeWire(evt.data));
            }
          };
          port1.start();
          callback(channel.port2, { scheduled: false });
        };

        ws.onmessage = (evt) => {
          if (disposed || !channel) return;
          let decoded: unknown;
          try {
            decoded = decodeWire(String(evt.data));
          } catch {
            return;
          }
          if (decoded && typeof decoded === "object" && "__pibot_web_host__" in decoded) {
            const cmd = decoded as {
              action?: string;
              url?: string;
              requestId?: string;
              defaultPath?: string;
              title?: string;
              body?: string;
            };
            if (cmd.action === "openExternal" && cmd.url) {
              window.open(cmd.url, "_blank", "noopener,noreferrer");
            } else if (cmd.action === "pickFolder" && cmd.requestId) {
              const chosen = window.prompt(
                "请输入要挂载的服务器文件夹路径（取消则放弃）：",
                cmd.defaultPath || "",
              );
              if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(
                  encodeWire({
                    __pibot_web_reply__: true,
                    requestId: cmd.requestId,
                    value: chosen,
                  }),
                );
              }
            } else if (cmd.action === "notify" && cmd.title && "Notification" in window) {
              if (Notification.permission === "granted") {
                new Notification(cmd.title, { body: cmd.body });
              }
            }
            return;
          }
          channel.port1.postMessage(decoded);
        };

        ws.onclose = () => {
          if (disposed) return;
          emitBrainStatus("restarting");
          reconnectTimer = setTimeout(connect, 1500);
        };

        ws.onerror = () => {
          ws?.close();
        };
      };

      connect();

      return () => {
        disposed = true;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        channel?.port1.close();
        ws?.close();
      };
    },
    onBrowserFrames() {
      return () => {};
    },
    updates: Object.freeze({
      async run() {
        return unsupportedUpdateState;
      },
      onState() {
        return () => {};
      },
    }),
    async systemProxy() {
      return null;
    },
    async exportLogs() {
      return "canceled" as const;
    },
  });

  Object.defineProperty(window, "pibot", {
    value: pibotApi,
    writable: false,
    configurable: false,
  });
}

installWebBridge();
