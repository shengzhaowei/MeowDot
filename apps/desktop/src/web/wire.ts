/**
 * Lossless JSON codec for meowDot JSON-RPC messages over WebSocket.
 * Preserves Uint8Array / ArrayBuffer payloads across JSON frames without
 * deep-cloning ordinary JSON payloads (99.9% of traffic).
 */
const U8_TAG = "__pibot_u8__";

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function wireReplacer(this: Record<string, unknown>, key: string, value: unknown): unknown {
  const raw = key === "" ? value : this[key];
  if (raw instanceof Uint8Array) {
    return { [U8_TAG]: bytesToBase64(raw) };
  }
  if (raw instanceof ArrayBuffer) {
    return { [U8_TAG]: bytesToBase64(new Uint8Array(raw)) };
  }
  return value;
}

function wireReviver(_key: string, value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (U8_TAG in obj && typeof obj[U8_TAG] === "string" && Object.keys(obj).length === 1) {
      return base64ToBytes(obj[U8_TAG]);
    }
  }
  return value;
}

export function encodeWire(value: unknown): string {
  if (value instanceof Uint8Array) {
    return JSON.stringify({ [U8_TAG]: bytesToBase64(value) });
  }
  if (value instanceof ArrayBuffer) {
    return JSON.stringify({ [U8_TAG]: bytesToBase64(new Uint8Array(value)) });
  }
  return JSON.stringify(value, wireReplacer);
}

export function decodeWire(raw: string): unknown {
  if (!raw.includes(U8_TAG)) {
    return JSON.parse(raw);
  }
  return JSON.parse(raw, wireReviver);
}
