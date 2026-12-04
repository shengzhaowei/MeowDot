import { disposeChatControllers } from "@pibot/client-core";
import {
  type Events,
  type Methods,
  type Peer,
  RpcError,
  RpcErrorCodes,
} from "@pibot/protocol";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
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

/**
 * Lightweight typed JSON-RPC 2.0 browser peer conforming to `Peer<typeof Methods, typeof Events>`.
 * Avoids bundling all 580+ server Zod schemas into the browser entry chunk and skips redundant
 * client-side Zod parsing on every streaming frame, because the Brain server validates every
 * inbound request, outbound result, and event payload with Zod at the WebSocket boundary.
 */
function createFastWsPeer(ws: WebSocket): GrokPeer {
  let seq = 1;
  let closed = false;
  const pending = new Map<
    string,
    {
      resolve: (value: unknown) => void;
      reject: (err: unknown) => void;
      timer: ReturnType<typeof setTimeout>;
      cleanup: () => void;
      onStream?: (chunk: unknown) => void;
    }
  >();
  const listeners = new Map<string, Set<(payload: unknown, meta: { seq: number }) => void>>();

  const rejectAllPending = (err: RpcError) => {
    for (const [id, entry] of pending) {
      pending.delete(id);
      clearTimeout(entry.timer);
      entry.cleanup();
      entry.reject(err);
    }
  };

  const handleHostCommand = (cmd: Record<string, unknown>) => {
    const action = typeof cmd.action === "string" ? cmd.action : "";
    const requestId = typeof cmd.requestId === "string" ? cmd.requestId : "";
    if (action === "openExternal" && typeof cmd.url === "string") {
      window.open(cmd.url, "_blank", "noopener,noreferrer");
    } else if (action === "pickFolder" && requestId) {
      const chosen = window.prompt(
        "请输入服务器工作目录路径（取消则放弃）：",
        typeof cmd.defaultPath === "string" ? cmd.defaultPath : "",
      );
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(encodeWire({ __pibot_web_reply__: true, requestId, value: chosen }));
      }
    } else if (action === "confirmCommand" && requestId) {
      const command = typeof cmd.command === "string" ? cmd.command : "";
      const args = Array.isArray(cmd.args) ? cmd.args.map(String) : [];
      const domains = Array.isArray(cmd.networkDomains) ? cmd.networkDomains.map(String) : [];
      const cmdText = [command, ...args].filter(Boolean).join(" ");
      const approved = window.confirm(
        `允许 meowDot 启动本地 MCP 连接器？\n\n命令：${cmdText}${domains.length ? `\n访问域名：${domains.join(", ")}` : ""}`,
      );
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          encodeWire({
            __pibot_web_reply__: true,
            requestId,
            value: approved ? "approved" : "denied",
          }),
        );
      }
    } else if (
      action === "notify" &&
      typeof cmd.title === "string" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      new Notification(cmd.title, {
        body: typeof cmd.body === "string" ? cmd.body : undefined,
      });
    }
  };

  const onMessage = (evt: MessageEvent) => {
    if (closed) return;
    let decoded: unknown;
    try {
      decoded = decodeWire(String(evt.data));
    } catch {
      return;
    }
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) return;
    const msg = decoded as Record<string, unknown>;

    if (msg.__pibot_web_host__ === true) {
      handleHostCommand(msg);
      return;
    }

    // Request-scoped streaming chunk
    if (msg.$pibot === "rpc.stream" && typeof msg.id === "string") {
      const entry = pending.get(msg.id);
      if (entry?.onStream && msg.done !== true && "chunk" in msg) {
        try {
          entry.onStream(msg.chunk);
        } catch {
          // Stream consumer error must not break transport
        }
      }
      return;
    }

    // Server event notification: { jsonrpc: "2.0", method, params: { seq, payload } }
    if (typeof msg.method === "string" && msg.id === undefined) {
      const set = listeners.get(msg.method);
      if (!set || set.size === 0) return;
      const params = msg.params as { seq?: number; payload?: unknown } | undefined;
      const eventSeq = typeof params?.seq === "number" ? params.seq : 0;
      const payload = params && "payload" in params ? params.payload : params;
      for (const fn of set) {
        try {
          fn(payload, { seq: eventSeq });
        } catch {
          // One subscriber must not break other subscribers
        }
      }
      return;
    }

    // JSON-RPC response
    if (typeof msg.id === "string" && pending.has(msg.id)) {
      const entry = pending.get(msg.id)!;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      entry.cleanup();
      if (msg.error && typeof msg.error === "object") {
        const err = msg.error as { code?: number; message?: string; data?: unknown };
        entry.reject(
          new RpcError(
            typeof err.code === "number" ? err.code : RpcErrorCodes.internal,
            typeof err.message === "string" ? err.message : "RPC error",
            err.data,
          ),
        );
      } else {
        entry.resolve(msg.result);
      }
    }
  };

  const onClose = () => {
    if (closed) return;
    closed = true;
    rejectAllPending(new RpcError(RpcErrorCodes.closed, "WebSocket closed"));
  };

  ws.addEventListener("message", onMessage);
  ws.addEventListener("close", onClose);

  const peer = {
    call(
      method: string,
      params: unknown,
      options?: {
        timeoutMs?: number;
        signal?: AbortSignal;
        onStream?: (chunk: unknown) => void;
      },
    ): Promise<unknown> {
      if (closed || ws.readyState !== WebSocket.OPEN) {
        return Promise.reject(new RpcError(RpcErrorCodes.closed, "WebSocket not connected"));
      }
      if (options?.signal?.aborted) {
        return Promise.reject(new RpcError(RpcErrorCodes.cancelled, "Request aborted"));
      }
      const id = String(seq++);
      const timeoutMs = options?.timeoutMs ?? 60_000;
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          const entry = pending.get(id);
          if (!entry) return;
          pending.delete(id);
          clearTimeout(entry.timer);
          entry.cleanup();
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(encodeWire({ $pibot: "rpc.cancel", id }));
          }
          reject(new RpcError(RpcErrorCodes.cancelled, "Request aborted"));
        };
        const cleanup = () => {
          options?.signal?.removeEventListener("abort", onAbort);
        };
        const timer = setTimeout(() => {
          if (!pending.has(id)) return;
          pending.delete(id);
          cleanup();
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(encodeWire({ $pibot: "rpc.cancel", id }));
          }
          reject(new RpcError(RpcErrorCodes.timeout, `RPC timeout: ${method}`));
        }, timeoutMs);

        options?.signal?.addEventListener("abort", onAbort, { once: true });
        pending.set(id, { resolve, reject, timer, cleanup, onStream: options?.onStream });
        ws.send(
          encodeWire({
            jsonrpc: "2.0",
            id,
            method,
            ...(params !== undefined ? { params } : {}),
          }),
        );
      });
    },
    handle() {
      // Browser client does not serve incoming RPC methods.
    },
    emit() {
      // Browser client does not emit server events.
    },
    on(event: string, fn: (payload: unknown, meta: { seq: number }) => void) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(fn);
      return () => {
        set?.delete(fn);
        if (set && set.size === 0) listeners.delete(event);
      };
    },
    dispose() {
      if (closed) return;
      closed = true;
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("close", onClose);
      rejectAllPending(new RpcError(RpcErrorCodes.closed, "Peer disposed"));
      listeners.clear();
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    },
  };

  return peer as unknown as GrokPeer;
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
        const nextPeer = createFastWsPeer(ws);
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
