import { type Attachment, type PreviewFile, previewKind } from "@pibot/protocol";
import { memo, type ReactNode, useEffect, useState } from "react";
import type { GrokPeer } from "../rpc-client.tsx";
import { GlobeIcon } from "./GrokIcons.tsx";

function triggerDownload(url: string, filename: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || "download";
  a.rel = "noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function downloadBase64(base64: string, mimeType: string, filename: string) {
  const href = `data:${mimeType || "application/octet-stream"};base64,${base64}`;
  triggerDownload(href, filename);
}

function downloadText(text: string, mimeType: string, filename: string) {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isSafeMediaUrl(url: string): boolean {
  return (
    url.startsWith("/api/media/") ||
    url.startsWith("https://") ||
    url.startsWith("http://") ||
    url.startsWith("data:image/")
  );
}

function isVideoUrl(url: string): boolean {
  return /\.(?:mp4|webm|mov)(?:\?.*)?$/i.test(url);
}

function InlineImageCard({ src, alt }: { src: string; alt: string }) {
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState(false);
  const downloadHref = src.startsWith("/api/media/") ? `${src}?download=1` : src;
  const filename = src.startsWith("/api/media/")
    ? src.split("/").pop() || "image.png"
    : `${(alt || "image").replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, "_").slice(0, 32)}.png`;

  if (failed) {
    return (
      <a className="gb-url-chip" href={src} target="_blank" rel="noreferrer">
        <GlobeIcon size={12} />
        <span>{alt || "查看图片"}</span>
      </a>
    );
  }

  return (
    <>
      <div className="gb-media-card">
        <button
          type="button"
          aria-label={alt ? `放大图片：${alt}` : "放大图片"}
          onClick={() => setZoomed(true)}
          style={{
            display: "block",
            width: "100%",
            padding: 0,
            border: 0,
            background: "transparent",
            cursor: "zoom-in",
          }}
        >
          <img
            src={src}
            alt={alt || "生成图片"}
            className="gb-media-img"
            loading="lazy"
            onError={() => setFailed(true)}
          />
        </button>
        <div className="gb-media-toolbar">
          <span className="gb-media-caption">{alt || "图片交付物"}</span>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="gb-media-btn" onClick={() => setZoomed(true)}>
              放大
            </button>
            <a className="gb-media-btn" href={downloadHref} download={filename}>
              下载
            </a>
          </div>
        </div>
      </div>

      {zoomed && (
        <div
          className="gb-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="图片预览"
          onClick={(e) => {
            if (e.target === e.currentTarget) setZoomed(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setZoomed(false);
            }
          }}
        >
          <img src={src} alt={alt || "预览"} className="gb-lightbox-img" />
          <div className="gb-lightbox-bar">
            <a className="gb-pill-btn gb-pill-btn-dark" href={downloadHref} download={filename}>
              下载原图
            </a>
            <button type="button" className="gb-pill-btn" onClick={() => setZoomed(false)}>
              关闭
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function InlineVideoCard({ src, label }: { src: string; label: string }) {
  const downloadHref = src.startsWith("/api/media/") ? `${src}?download=1` : src;
  const filename = src.startsWith("/api/media/")
    ? src.split("/").pop() || "video.mp4"
    : "video.mp4";
  return (
    <div className="gb-media-card">
      <video src={src} controls playsInline preload="metadata" className="gb-media-video">
        {/*
          Deliverable videos are user/AI-generated and ship with no caption
          file; an (empty) captions track is exposed so the player offers a
          captions track instead of none.
        */}
        <track kind="captions" srcLang="zh" label="中文字幕" src="data:text/vtt,WEBVTT%0A%0A" />
      </video>
      <div className="gb-media-toolbar">
        <span className="gb-media-caption">{label || "视频交付物"}</span>
        <a className="gb-media-btn" href={downloadHref} download={filename}>
          下载视频
        </a>
      </div>
    </div>
  );
}

function HtmlSandboxCard({ code, lang }: { code: string; lang: "html" | "svg" }) {
  const [view, setView] = useState<"preview" | "code">("preview");
  const [expanded, setExpanded] = useState(false);
  const srcDoc =
    lang === "svg"
      ? `<!doctype html><html><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#fff">${code}</body></html>`
      : code;

  return (
    <div className="gb-sandbox-card">
      <div className="gb-sandbox-bar">
        <span className="gb-badge">{lang.toUpperCase()} 交互交付物</span>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="gb-media-btn"
            onClick={() => setView((v) => (v === "preview" ? "code" : "preview"))}
          >
            {view === "preview" ? "查看源码" : "实时预览"}
          </button>
          {view === "preview" && (
            <button type="button" className="gb-media-btn" onClick={() => setExpanded((v) => !v)}>
              {expanded ? "收起高度" : "展开画布"}
            </button>
          )}
          <button
            type="button"
            className="gb-media-btn"
            onClick={() =>
              downloadText(
                code,
                lang === "svg" ? "image/svg+xml" : "text/html;charset=utf-8",
                `meowdot-deliverable.${lang}`,
              )
            }
          >
            下载 .{lang}
          </button>
        </div>
      </div>

      {view === "preview" ? (
        <iframe
          title="HTML 交付物沙箱预览"
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          className="gb-sandbox-frame"
          style={{ height: expanded ? 480 : 280 }}
        />
      ) : (
        <pre style={{ margin: 0, borderRadius: 0, border: "none", maxHeight: 360 }}>
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

function renderInlineRichText(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe =
    /(!\[[^\]]*\]\((?:\/api\/media\/[^)\s]+|https?:\/\/[^)\s]+|data:image\/[^)\s]+)\)|\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((?:\/api\/media\/[^)\s]+|https?:\/\/[^)\s]+)\)|https?:\/\/[^\s)<>]+|\blocalhost(?::\d+)?\/[^\s，。！？,)]*)/g;
  let last = 0;
  let match: RegExpExecArray | null = tokenRe.exec(text);
  let key = 0;

  while (match !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const tok = match[0];
    if (tok.startsWith("![")) {
      const m = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(tok);
      if (m?.[2] && isSafeMediaUrl(m[2])) {
        nodes.push(<InlineImageCard key={key++} alt={m[1] || ""} src={m[2]} />);
      } else {
        nodes.push(tok);
      }
    } else if (tok.startsWith("**") && tok.endsWith("**")) {
      nodes.push(<strong key={key++}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("`") && tok.endsWith("`")) {
      nodes.push(<code key={key++}>{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith("[")) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      if (m?.[2] && isSafeMediaUrl(m[2])) {
        if (isVideoUrl(m[2])) {
          nodes.push(<InlineVideoCard key={key++} src={m[2]} label={m[1] || "视频"} />);
        } else {
          nodes.push(
            <a key={key++} className="gb-url-chip" href={m[2]} target="_blank" rel="noreferrer">
              <GlobeIcon size={12} />
              <span>{m[1]}</span>
            </a>,
          );
        }
      } else {
        nodes.push(tok);
      }
    } else {
      const href = tok.startsWith("http") ? tok : `http://${tok}`;
      if (isVideoUrl(href)) {
        nodes.push(<InlineVideoCard key={key++} src={href} label="视频交付物" />);
      } else {
        const label = tok.replace(/^https?:\/\//, "").slice(0, 48);
        nodes.push(
          <a key={key++} className="gb-url-chip" href={href} target="_blank" rel="noreferrer">
            <GlobeIcon size={12} />
            <span>{label}</span>
          </a>,
        );
      }
    }
    last = tokenRe.lastIndex;
    match = tokenRe.exec(text);
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

const MARKDOWN_RENDER_CACHE_MAX = 256;
const markdownRenderCache = new Map<string, ReactNode[]>();

export const GrokMarkdown = memo(function GrokMarkdown({ content }: { content: string }) {
  const cached = markdownRenderCache.get(content);
  if (cached) {
    return <>{cached}</>;
  }

  const blocks: ReactNode[] = [];
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim().toLowerCase();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i++;
      }
      if (i < lines.length) i++;
      const code = codeLines.join("\n");
      if (lang === "html" || lang === "svg") {
        blocks.push(<HtmlSandboxCard key={key++} code={code} lang={lang} />);
      } else {
        blocks.push(
          <pre key={key++}>
            <code>{code}</code>
          </pre>,
        );
      }
      continue;
    }

    if (!trimmed) {
      i++;
      continue;
    }

    // Standalone markdown image line renders directly as a media card outside <p>
    const standaloneImg = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(trimmed);
    if (standaloneImg?.[2] && isSafeMediaUrl(standaloneImg[2])) {
      blocks.push(
        <InlineImageCard key={key++} alt={standaloneImg[1] || ""} src={standaloneImg[2]} />,
      );
      i++;
      continue;
    }

    // Standalone video markdown link renders directly as an inline player
    const standaloneVid = /^\[([^\]]*)\]\(([^)\s]+)\)$/.exec(trimmed);
    if (standaloneVid?.[2] && isSafeMediaUrl(standaloneVid[2]) && isVideoUrl(standaloneVid[2])) {
      blocks.push(
        <InlineVideoCard key={key++} src={standaloneVid[2]} label={standaloneVid[1] || "视频"} />,
      );
      i++;
      continue;
    }

    const para: string[] = [line];
    i++;
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() &&
      !(lines[i] ?? "").trim().startsWith("```") &&
      !/^!\[([^\]]*)\]\(([^)\s]+)\)$/.test((lines[i] ?? "").trim()) &&
      !/^\[([^\]]*)\]\(([^)\s]+\.(?:mp4|webm|mov)(?:\?[^)\s]*)?)\)$/i.test((lines[i] ?? "").trim())
    ) {
      para.push(lines[i] ?? "");
      i++;
    }
    blocks.push(
      <p key={key++} style={{ whiteSpace: "pre-wrap" }}>
        {renderInlineRichText(para.join("\n"))}
      </p>,
    );
  }

  // Only cache reasonably sized settled blocks to avoid thrashing on tiny streaming fragments
  if (content.length >= 24 && content.length <= 32_000) {
    markdownRenderCache.set(content, blocks);
    if (markdownRenderCache.size > MARKDOWN_RENDER_CACHE_MAX) {
      const oldest = markdownRenderCache.keys().next().value;
      if (oldest !== undefined) markdownRenderCache.delete(oldest);
    }
  }
  return <>{blocks}</>;
});

function ImageAttachmentTile({ peer, attachment }: { peer: GrokPeer; attachment: Attachment }) {
  const [src, setSrc] = useState<string>("");
  const [fullSrc, setFullSrc] = useState<string>("");
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let active = true;
    void peer
      .call("chat.attachmentPreview", { id: attachment.id })
      .then((res) => {
        if (active && res?.data) {
          setSrc(`data:${res.mimeType};base64,${res.data}`);
        }
      })
      .catch(() => {
        void peer
          .call("chat.attachment", { id: attachment.id })
          .then((res) => {
            if (active && res?.data) {
              setSrc(`data:${res.mimeType};base64,${res.data}`);
            }
          })
          .catch(() => {});
      });
    return () => {
      active = false;
    };
  }, [peer, attachment.id]);

  const openFull = () => {
    setZoomed(true);
    if (!fullSrc) {
      void peer
        .call("chat.attachment", { id: attachment.id })
        .then((res) => {
          if (res?.data) setFullSrc(`data:${res.mimeType};base64,${res.data}`);
        })
        .catch(() => {});
    }
  };

  if (!src) {
    return (
      <div className="gb-deliverable-chip">
        <span>{attachment.name}</span>
        <span style={{ color: "var(--gb-text-3)" }}>{formatBytes(attachment.size)}</span>
      </div>
    );
  }

  const activeSrc = fullSrc || src;
  return (
    <>
      <div className="gb-media-card" style={{ maxWidth: 320 }}>
        <button
          type="button"
          aria-label={`放大预览 ${attachment.name}`}
          onClick={openFull}
          style={{
            display: "block",
            width: "100%",
            padding: 0,
            border: 0,
            background: "transparent",
            cursor: "zoom-in",
          }}
        >
          <img src={src} alt={attachment.name} className="gb-media-img" />
        </button>
        <div className="gb-media-toolbar">
          <span className="gb-media-caption">
            {attachment.name} · {formatBytes(attachment.size)}
          </span>
          <a className="gb-media-btn" href={activeSrc} download={attachment.name}>
            下载
          </a>
        </div>
      </div>

      {zoomed && (
        <div
          className="gb-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="图片预览"
          onClick={(e) => {
            if (e.target === e.currentTarget) setZoomed(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setZoomed(false);
            }
          }}
        >
          <img src={activeSrc} alt={attachment.name} className="gb-lightbox-img" />
          <div className="gb-lightbox-bar">
            <a className="gb-pill-btn gb-pill-btn-dark" href={activeSrc} download={attachment.name}>
              下载原图
            </a>
            <button type="button" className="gb-pill-btn" onClick={() => setZoomed(false)}>
              关闭
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function FileAttachmentCard({
  peer,
  messageId,
  attachment,
}: {
  peer: GrokPeer;
  messageId: string;
  attachment: Attachment;
}) {
  const kind = previewKind(attachment.name);
  const ext = attachment.name.split(".").pop()?.toLowerCase() || "";
  const isHtml = ext === "html" || ext === "htm";
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<PreviewFile | null>(null);
  const [err, setErr] = useState("");

  const loadPreview = async () => {
    if (preview) return preview;
    setLoading(true);
    setErr("");
    try {
      const res = await peer.call("preview.read", {
        attachmentId: attachment.id,
        messageId,
        requestId: crypto.randomUUID(),
      });
      setPreview(res);
      return res;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "预览加载失败");
      return null;
    } finally {
      setLoading(false);
    }
  };

  const handleToggle = async () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    await loadPreview();
  };

  const handleDownload = async () => {
    const res = await loadPreview();
    if (!res) return;
    if (res.data) {
      downloadBase64(res.data, attachment.mimeType, attachment.name);
    } else if (res.text !== undefined) {
      downloadText(res.text, attachment.mimeType || "text/plain;charset=utf-8", attachment.name);
    }
  };

  const formatLabel = isHtml ? "HTML" : kind ? kind.toUpperCase() : ext.toUpperCase() || "FILE";

  return (
    <div className="gb-deliverable-card">
      <div className="gb-deliverable-head">
        <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <span className="gb-badge">{formatLabel}</span>
          <span className="gb-deliverable-name" title={attachment.name}>
            {attachment.name}
          </span>
          <span style={{ fontSize: 11.5, color: "var(--gb-text-3)", flexShrink: 0 }}>
            {formatBytes(attachment.size)}
          </span>
        </div>
        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
          {kind && (
            <button
              type="button"
              className="gb-media-btn"
              disabled={loading}
              onClick={() => void handleToggle()}
            >
              {loading ? "读取中…" : expanded ? "收起预览" : "内联预览"}
            </button>
          )}
          <button
            type="button"
            className="gb-media-btn"
            disabled={loading}
            onClick={() => void handleDownload()}
          >
            下载
          </button>
        </div>
      </div>

      {err && (
        <div style={{ fontSize: 12, color: "var(--gb-danger)", padding: "6px 12px" }}>{err}</div>
      )}

      {expanded && preview && (
        <div className="gb-deliverable-body">
          {preview.kind === "markdown" && preview.text !== undefined ? (
            <GrokMarkdown content={preview.text} />
          ) : isHtml && preview.text !== undefined ? (
            <HtmlSandboxCard code={preview.text} lang="html" />
          ) : preview.kind === "svg" && preview.text !== undefined ? (
            <HtmlSandboxCard code={preview.text} lang="svg" />
          ) : preview.kind === "image" && preview.data ? (
            <InlineImageCard
              src={`data:${attachment.mimeType || "image/png"};base64,${preview.data}`}
              alt={attachment.name}
            />
          ) : preview.text !== undefined ? (
            <pre style={{ margin: 0, maxHeight: 320 }}>
              <code>{preview.text}</code>
            </pre>
          ) : (
            <div style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}>
              该文件（{formatLabel}）已就绪，点击右上角「下载」即可本地打开。
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function MessageAttachmentsStrip({
  peer,
  messageId,
  attachments,
}: {
  peer: GrokPeer;
  messageId: string;
  attachments?: Attachment[];
}) {
  if (!attachments || attachments.length === 0) return null;
  return (
    <div className="gb-attachments-strip">
      {attachments.map((att) =>
        att.kind === "image" || previewKind(att.name) === "image" ? (
          <ImageAttachmentTile key={att.id} peer={peer} attachment={att} />
        ) : (
          <FileAttachmentCard key={att.id} peer={peer} messageId={messageId} attachment={att} />
        ),
      )}
    </div>
  );
}
