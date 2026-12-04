import { disposeChatControllers } from "@pibot/client-core";
import { createPeer, Events, Methods, type Peer, type Port } from "@pibot/protocol";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { decodeWire, encodeWire } from "../web/wire.ts";

export type GrokPeer = Peer<typeof Methods, typeof Events>;

interface GrokRpcContextValue {
  peer: GrokPeer | null;
  status: "connecting" | "ready" | "reconnecting";
  reconnect(): void;
}

const GrokRpcContext = createContext<GrokRpcContextValue>({
  peer: null,
  status: "connecting",
  reconnect: () => {},
});

function buildWsUrl(): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws`;
}

function createWsPort(ws: WebSocket): Port {
  const messageListeners = new Set<(message: unknown) => void>();
  const closeListeners = new Set<() => void>();

  const onMessage = (evt: MessageEvent) => {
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
          "请输入服务器工作目录路径（取消则放弃）：",
          cmd.defaultPath || "",
        );
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            encodeWire({
              __pibot_web_reply__: true,
              requestId: cmd.requestId,
              value: chosen,
            }),
          );
        }
      } else if (cmd.action === "confirmCommand" && cmd.requestId) {
        const extra = cmd as {
          command?: string;
          args?: string[];
          networkDomains?: string[];
        };
        const cmdText = [extra.command, ...(extra.args || [])].filter(Boolean).join(" ");
        const domains = (extra.networkDomains || []).join(", ");
        const approved = window.confirm(
          `允许 meowDot 启动本地 MCP 连接器？\n\n命令：${cmdText}${domains ? `\n访问域名：${domains}` : ""}`,
        );
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            encodeWire({
              __pibot_web_reply__: true,
              requestId: cmd.requestId,
              value: approved ? "approved" : "denied",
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
    for (const listener of messageListeners) listener(decoded);
  };

  const onClose = () => {
    for (const listener of closeListeners) listener();
  };

  ws.addEventListener("message", onMessage);
  ws.addEventListener("close", onClose);

  return {
    post(message) {
      if (ws.readyState === WebSocket.OPEN) ws.send(encodeWire(message));
    },
    cancelRequest(id) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(encodeWire({ $pibot: "rpc.cancel", id }));
      }
    },
    onMessage(listener) {
      messageListeners.add(listener);
      return () => {
        messageListeners.delete(listener);
      };
    },
    onClose(listener) {
      closeListeners.add(listener);
      return () => {
        closeListeners.delete(listener);
      };
    },
    dispose() {
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("close", onClose);
      messageListeners.clear();
      closeListeners.clear();
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    },
  };
}

export function GrokRpcProvider({ children }: { children: ReactNode }) {
  const [peer, setPeer] = useState<GrokPeer | null>(null);
  const [status, setStatus] = useState<"connecting" | "ready" | "reconnecting">("connecting");
  // Manual reconnect calls the live connect() directly instead of bumping a
  // generation counter to retrigger this effect.
  const connectRef = useRef<() => void>(() => {});

  useEffect(() => {
    let disposed = false;
    let activePeer: GrokPeer | null = null;
    let activeWs: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (activePeer) {
        disposeChatControllers(activePeer);
        activePeer.dispose();
        activePeer = null;
      }
      if (activeWs) {
        activeWs.close();
        activeWs = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      // A pending auto-retry must not tear down a fresh manual reconnect.
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      cleanup();
      const ws = new WebSocket(buildWsUrl());
      activeWs = ws;

      ws.addEventListener("open", () => {
        if (disposed) {
          ws.close();
          return;
        }
        const nextPeer = createPeer(createWsPort(ws), {
          methods: Methods,
          events: Events,
        });
        activePeer = nextPeer;
        setPeer(nextPeer);
        setStatus("ready");
      });

      ws.addEventListener("close", () => {
        if (disposed) return;
        if (activePeer) {
          disposeChatControllers(activePeer);
          activePeer.dispose();
          activePeer = null;
        }
        setPeer(null);
        setStatus("reconnecting");
        timer = setTimeout(connect, 1500);
      });

      ws.addEventListener("error", () => {
        ws.close();
      });
    };

    connectRef.current = connect;
    connect();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      cleanup();
      connectRef.current = () => {};
    };
  }, []);

  return (
    <GrokRpcContext.Provider
      value={{
        peer,
        status,
        reconnect: () => connectRef.current(),
      }}
    >
      {children}
    </GrokRpcContext.Provider>
  );
}

export function useGrokRpc() {
  return useContext(GrokRpcContext);
}
