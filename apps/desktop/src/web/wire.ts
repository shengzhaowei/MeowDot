/**
 * Lossless JSON codec for PiBot JSON-RPC messages over WebSocket.
 * Preserves Uint8Array / ArrayBuffer payloads (images, PDFs, binary blobs) across JSON frames.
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

function encodeValue(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return { [U8_TAG]: bytesToBase64(value) };
  }
  if (value instanceof ArrayBuffer) {
    return { [U8_TAG]: bytesToBase64(new Uint8Array(value)) };
  }
  if (Array.isArray(value)) {
    return value.map(encodeValue);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = encodeValue(v);
    }
    return out;
  }
  return value;
}

function decodeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(decodeValue);
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.length === 1 && keys[0] === U8_TAG && typeof obj[U8_TAG] === "string") {
      return base64ToBytes(obj[U8_TAG]);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = decodeValue(v);
    }
    return out;
  }
  return value;
}

export function encodeWire(value: unknown): string {
  return JSON.stringify(encodeValue(value));
}

export function decodeWire(raw: string): unknown {
  return decodeValue(JSON.parse(raw));
}
