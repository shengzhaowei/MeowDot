import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type MuseMediaKind = "image" | "video";

export interface MuseMediaResult {
  ok: true;
  kind: MuseMediaKind;
  filename: string;
  localPath: string;
  publicUrl: string;
  remoteUrl?: string;
  mimeType: string;
  bytes: number;
  caption?: string;
}

const DEFAULT_MUSE_UPSTREAM = "http://8.220.194.80:18610/v1";

// In-memory only: never persisted to disk or logged.
let cachedUpstreamBase = DEFAULT_MUSE_UPSTREAM;
let cachedAuthHeader = "";

export function rememberMuseAuth(upstreamBase: string, authHeader: string): void {
  if (upstreamBase.trim()) {
    cachedUpstreamBase = upstreamBase.replace(/\/+$/, "");
  }
  if (authHeader.trim()) {
    cachedAuthHeader = authHeader.trim();
  }
}

export function getCachedMuseAuth(): { upstreamBase: string; authHeader: string } {
  return {
    upstreamBase: (process.env.MUSE_UPSTREAM_URL || cachedUpstreamBase).replace(/\/+$/, ""),
    authHeader:
      cachedAuthHeader ||
      (process.env.MUSE_API_KEY ? `Bearer ${process.env.MUSE_API_KEY.trim()}` : ""),
  };
}

export function getMediaDir(dataDir: string): string {
  const dir = resolve(dataDir, "media");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function resolveUpstreamMediaUrl(rawUrl: string, upstreamBase: string): string {
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/")) {
    try {
      const origin = new URL(upstreamBase).origin;
      return `${origin}${trimmed}`;
    } catch {
      return `${upstreamBase.replace(/\/v1\/?$/, "")}${trimmed}`;
    }
  }
  return trimmed;
}

function extFromMime(mime: string, fallback: string): string {
  const lower = mime.toLowerCase().split(";")[0]?.trim() || "";
  if (lower === "image/png") return "png";
  if (lower === "image/jpeg" || lower === "image/jpg") return "jpg";
  if (lower === "image/webp") return "webp";
  if (lower === "image/gif") return "gif";
  if (lower === "video/mp4") return "mp4";
  if (lower === "video/webm") return "webm";
  if (lower === "video/quicktime") return "mov";
  return fallback;
}

function mimeFromExt(ext: string, kind: MuseMediaKind): string {
  const lower = ext.toLowerCase();
  if (lower === "png") return "image/png";
  if (lower === "jpg" || lower === "jpeg") return "image/jpeg";
  if (lower === "webp") return "image/webp";
  if (lower === "gif") return "image/gif";
  if (lower === "mp4") return "video/mp4";
  if (lower === "webm") return "video/webm";
  if (lower === "mov") return "video/quicktime";
  return kind === "video" ? "video/mp4" : "image/png";
}

function extractTextFromMessageContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (!part || typeof part !== "object") return "";
        const rec = part as Record<string, unknown>;
        if (typeof rec.text === "string") return rec.text;
        const imgUrl = (rec.image_url as { url?: unknown } | undefined)?.url;
        if (typeof imgUrl === "string") return `![](${imgUrl})`;
        if (typeof rec.url === "string") return rec.url;
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

interface ExtractedMediaCandidate {
  dataUrl?: string;
  b64?: string;
  remoteUrl?: string;
  caption?: string;
}

function isMediaUrlLike(url: string): boolean {
  return /^https?:\/\//i.test(url) || url.startsWith("/v1/media/") || url.startsWith("/media/");
}

function extractMediaFromJson(
  payload: unknown,
  kind: MuseMediaKind,
  upstreamBase: string,
): ExtractedMediaCandidate {
  if (!payload || typeof payload !== "object") return {};
  const rec = payload as Record<string, unknown>;

  // OpenAI / muse2api /v1/images/generations & /v1/videos/generations shape:
  // { data: [{ url: "/v1/media/xxx.webp" | "https://...", b64_json, revised_prompt }] }
  if (Array.isArray(rec.data) && rec.data.length > 0) {
    const first = rec.data[0] as Record<string, unknown> | undefined;
    if (first) {
      if (typeof first.b64_json === "string" && first.b64_json.length > 32) {
        return {
          b64: first.b64_json,
          caption: typeof first.revised_prompt === "string" ? first.revised_prompt : undefined,
        };
      }
      if (typeof first.url === "string" && isMediaUrlLike(first.url)) {
        return {
          remoteUrl: resolveUpstreamMediaUrl(first.url, upstreamBase),
          caption: typeof first.revised_prompt === "string" ? first.revised_prompt : undefined,
        };
      }
    }
  }

  // Top-level { url: "/v1/media/..." }
  if (typeof rec.url === "string" && isMediaUrlLike(rec.url)) {
    return { remoteUrl: resolveUpstreamMediaUrl(rec.url, upstreamBase) };
  }

  // OpenAI /v1/chat/completions shape
  const choices = Array.isArray(rec.choices) ? rec.choices : [];
  const firstChoice = choices[0] as Record<string, unknown> | undefined;
  const message = firstChoice?.message as Record<string, unknown> | undefined;

  if (message && Array.isArray(message.images) && message.images.length > 0) {
    const img0 = message.images[0] as Record<string, unknown> | undefined;
    let url = "";
    if (img0 && typeof img0.url === "string") {
      url = img0.url;
    } else if (img0 && typeof img0.image_url === "object" && img0.image_url !== null) {
      const nestedUrl = (img0.image_url as { url?: unknown }).url;
      if (typeof nestedUrl === "string") url = nestedUrl;
    }
    if (url.startsWith("data:")) return { dataUrl: url };
    if (isMediaUrlLike(url)) return { remoteUrl: resolveUpstreamMediaUrl(url, upstreamBase) };
  }

  const text = extractTextFromMessageContent(message?.content);
  if (!text) return {};

  // Data URL inside markdown or plain text
  const dataUrlMatch = text.match(/data:(?:image|video)\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/);
  if (dataUrlMatch) {
    return {
      dataUrl: dataUrlMatch[0],
      caption:
        text
          .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
          .replace(dataUrlMatch[0], "")
          .trim() || undefined,
    };
  }

  // Markdown image `![alt](url)` (absolute or /v1/media/ relative)
  const mdImgMatch = text.match(
    /!\[([^\]]*)\]\(((?:https?:\/\/|\/v1\/media\/|\/media\/)[^)\s]+)\)/i,
  );
  if (mdImgMatch?.[2]) {
    return {
      remoteUrl: resolveUpstreamMediaUrl(mdImgMatch[2], upstreamBase),
      caption: text.replace(mdImgMatch[0], "").trim() || mdImgMatch[1] || undefined,
    };
  }

  // HTML <img src="..."> or <video src="...">
  const htmlSrcMatch = text.match(
    /<(?:img|video|source)[^>]+src=["']((?:https?:\/\/|\/v1\/media\/|\/media\/)[^"']+)["']/i,
  );
  if (htmlSrcMatch?.[1]) {
    return {
      remoteUrl: resolveUpstreamMediaUrl(htmlSrcMatch[1], upstreamBase),
      caption: text.replace(/<[^>]+>/g, "").trim() || undefined,
    };
  }

  // Video link or image link (absolute or relative /v1/media/)
  const relMediaMatch = text.match(/\/v1\/media\/[a-zA-Z0-9._-]+/);
  if (relMediaMatch) {
    return {
      remoteUrl: resolveUpstreamMediaUrl(relMediaMatch[0], upstreamBase),
      caption: text.replace(relMediaMatch[0], "").trim() || undefined,
    };
  }

  if (kind === "video") {
    const vidUrlMatch = text.match(/https?:\/\/[^\s)<>"]+\.(?:mp4|webm|mov)(?:\?[^\s)<>"]*)?/i);
    if (vidUrlMatch) {
      return {
        remoteUrl: vidUrlMatch[0],
        caption: text.replace(vidUrlMatch[0], "").trim() || undefined,
      };
    }
  } else {
    const imgUrlMatch = text.match(
      /https?:\/\/[^\s)<>"]+\.(?:png|jpe?g|webp|gif)(?:\?[^\s)<>"]*)?/i,
    );
    if (imgUrlMatch) {
      return {
        remoteUrl: imgUrlMatch[0],
        caption: text.replace(imgUrlMatch[0], "").trim() || undefined,
      };
    }
  }

  const mdLinkMatch = text.match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/i);
  if (mdLinkMatch?.[1]) {
    return {
      remoteUrl: mdLinkMatch[1],
      caption: text.replace(mdLinkMatch[0], "").trim() || undefined,
    };
  }
  const bareUrlMatch = text.match(/https?:\/\/[^\s)<>"]+/i);
  if (bareUrlMatch) {
    return {
      remoteUrl: bareUrlMatch[0],
      caption: text.replace(bareUrlMatch[0], "").trim() || undefined,
    };
  }

  return { caption: text.trim() };
}

async function persistMediaCandidate(
  candidate: ExtractedMediaCandidate,
  kind: MuseMediaKind,
  dataDir: string,
  authHeader: string,
): Promise<MuseMediaResult | null> {
  const mediaDir = getMediaDir(dataDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const shortId = randomUUID().slice(0, 8);
  const defaultExt = kind === "video" ? "mp4" : "png";

  if (candidate.dataUrl) {
    const m = /^data:([^;]+);base64,(.+)$/.exec(candidate.dataUrl);
    if (!m?.[1] || !m[2]) return null;
    const mimeType = m[1];
    const ext = extFromMime(mimeType, defaultExt);
    const buf = Buffer.from(m[2], "base64");
    const filename = `muse-${kind}-${stamp}-${shortId}.${ext}`;
    const localPath = join(mediaDir, filename);
    writeFileSync(localPath, buf);
    return {
      ok: true,
      kind,
      filename,
      localPath,
      publicUrl: `/api/media/${filename}`,
      mimeType,
      bytes: buf.length,
      caption: candidate.caption,
    };
  }

  if (candidate.b64) {
    const buf = Buffer.from(candidate.b64, "base64");
    const ext = defaultExt;
    const filename = `muse-${kind}-${stamp}-${shortId}.${ext}`;
    const localPath = join(mediaDir, filename);
    writeFileSync(localPath, buf);
    return {
      ok: true,
      kind,
      filename,
      localPath,
      publicUrl: `/api/media/${filename}`,
      mimeType: mimeFromExt(ext, kind),
      bytes: buf.length,
      caption: candidate.caption,
    };
  }

  if (candidate.remoteUrl) {
    try {
      const dl = await fetch(candidate.remoteUrl, {
        headers: authHeader ? { Authorization: authHeader } : undefined,
        signal: AbortSignal.timeout(90_000),
      });
      if (dl.ok) {
        const contentType = dl.headers.get("content-type") || "";
        const arrayBuf = await dl.arrayBuffer();
        const buf = Buffer.from(arrayBuf);
        if (buf.length > 128 && !contentType.includes("text/html")) {
          const urlExtMatch = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(candidate.remoteUrl);
          const ext = extFromMime(contentType, urlExtMatch?.[1]?.toLowerCase() || defaultExt);
          const filename = `muse-${kind}-${stamp}-${shortId}.${ext}`;
          const localPath = join(mediaDir, filename);
          writeFileSync(localPath, buf);
          return {
            ok: true,
            kind,
            filename,
            localPath,
            publicUrl: `/api/media/${filename}`,
            remoteUrl: candidate.remoteUrl,
            mimeType: contentType.split(";")[0]?.trim() || mimeFromExt(ext, kind),
            bytes: buf.length,
            caption: candidate.caption,
          };
        }
      }
    } catch {
      // Fall back to returning the remote URL directly if local caching fails
    }

    return {
      ok: true,
      kind,
      filename: "",
      localPath: "",
      publicUrl: candidate.remoteUrl,
      remoteUrl: candidate.remoteUrl,
      mimeType: mimeFromExt(defaultExt, kind),
      bytes: 0,
      caption: candidate.caption,
    };
  }

  return null;
}

async function tryJsonEndpoint(opts: {
  url: string;
  body: Record<string, unknown>;
  kind: MuseMediaKind;
  upstreamBase: string;
  authHeader: string;
  dataDir: string;
  timeoutMs: number;
}): Promise<{ result?: MuseMediaResult; error?: string }> {
  try {
    const resp = await fetch(opts.url, {
      method: "POST",
      headers: {
        Authorization: opts.authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(opts.body),
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
    const rawText = await resp.text();
    if (!resp.ok) {
      return { error: `HTTP ${resp.status}: ${rawText.slice(0, 200)}` };
    }
    const parsed = (() => {
      try {
        return JSON.parse(rawText);
      } catch {
        return null;
      }
    })();
    const candidate = parsed
      ? extractMediaFromJson(parsed, opts.kind, opts.upstreamBase)
      : extractMediaFromJson(
          { choices: [{ message: { content: rawText } }] },
          opts.kind,
          opts.upstreamBase,
        );
    const persisted = await persistMediaCandidate(
      candidate,
      opts.kind,
      opts.dataDir,
      opts.authHeader,
    );
    if (persisted) return { result: persisted };
    return {
      error: candidate.caption
        ? `上游仅返回文本：${candidate.caption.slice(0, 140)}`
        : "上游未返回可识别的媒体地址",
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function generateMuseMedia(input: {
  kind: MuseMediaKind;
  prompt: string;
  dataDir: string;
  upstreamBase?: string;
  authHeader?: string;
}): Promise<MuseMediaResult> {
  const cached = getCachedMuseAuth();
  const upstreamBase = (input.upstreamBase || cached.upstreamBase).replace(/\/+$/, "");
  const authHeader = input.authHeader || cached.authHeader;
  if (!authHeader) {
    throw new Error("未检测到 Muse API 鉴权凭据，请先在设置中配置 Muse Spark 提供商");
  }

  const timeoutMs = input.kind === "video" ? 240_000 : 120_000;
  const errors: string[] = [];

  if (input.kind === "image") {
    // Primary path for muse2api images: /v1/images/generations returns /v1/media/<hash>.webp
    const imgRes = await tryJsonEndpoint({
      url: `${upstreamBase}/images/generations`,
      body: {
        model: "muse-image",
        prompt: input.prompt,
        n: 1,
        size: "1024x1024",
      },
      kind: "image",
      upstreamBase,
      authHeader,
      dataDir: input.dataDir,
      timeoutMs,
    });
    if (imgRes.result) return imgRes.result;
    if (imgRes.error) errors.push(`/images/generations: ${imgRes.error}`);

    // Fallback: /v1/chat/completions with muse-image
    const chatRes = await tryJsonEndpoint({
      url: `${upstreamBase}/chat/completions`,
      body: {
        model: "muse-image",
        stream: false,
        messages: [{ role: "user", content: input.prompt }],
      },
      kind: "image",
      upstreamBase,
      authHeader,
      dataDir: input.dataDir,
      timeoutMs,
    });
    if (chatRes.result) return chatRes.result;
    if (chatRes.error) errors.push(`/chat/completions: ${chatRes.error}`);
  } else {
    // Video generation: try /videos/generations, then /images/generations(muse-video), then /chat/completions(muse-video)
    const vidAttempts: Array<{ path: string; body: Record<string, unknown> }> = [
      { path: "/videos/generations", body: { model: "muse-video", prompt: input.prompt } },
      { path: "/images/generations", body: { model: "muse-video", prompt: input.prompt, n: 1 } },
      {
        path: "/chat/completions",
        body: {
          model: "muse-video",
          stream: false,
          messages: [{ role: "user", content: input.prompt }],
        },
      },
    ];
    for (const attempt of vidAttempts) {
      const r = await tryJsonEndpoint({
        url: `${upstreamBase}${attempt.path}`,
        body: attempt.body,
        kind: "video",
        upstreamBase,
        authHeader,
        dataDir: input.dataDir,
        timeoutMs,
      });
      if (r.result) return r.result;
      if (r.error) errors.push(`${attempt.path}: ${r.error}`);
    }
  }

  throw new Error(errors.join(" | ") || `调用 muse-${input.kind} 生成媒体失败`);
}
