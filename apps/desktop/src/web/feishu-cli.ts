import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface LarkCliAuthStatus {
  installed: boolean;
  binPath: string | null;
  version?: string;
  appId?: string;
  brand?: string;
  botReady: boolean;
  userReady: boolean;
  userName?: string;
  note?: string;
}

export interface LarkCliLoginSession {
  sessionId: string;
  kind: "login" | "init";
  status: "pending" | "success" | "error";
  verificationUrl?: string;
  userCode?: string;
  qrDataUrl?: string;
  error?: string;
  createdAt: number;
}

const activeSessions = new Map<string, LarkCliLoginSession>();

/**
 * Discovers the installed `lark-cli` binary on Windows/macOS/Linux:
 * 1. Explicit env `LARK_CLI_BIN`
 * 2. Trae CN / Trae official plugin install (`~/.trae-cn/plugins/.../lark/<ver>/bin/lark-cli(.exe)`)
 * 3. Standard user bin directories (`~/.local/bin`, `%APPDATA%\npm`, `~/.lark-cli/bin`)
 * 4. System PATH (`where` / `which`)
 */
export function findLarkCliBinary(): string | null {
  const fromEnv = process.env.LARK_CLI_BIN?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  const home = homedir();
  const exe = process.platform === "win32" ? "lark-cli.exe" : "lark-cli";

  // Check Trae CN / Trae official Lark plugin folder (pick latest semver directory)
  for (const traeRoot of [
    join(home, ".trae-cn", "plugins", "trae-remote-official", "lark"),
    join(home, ".trae", "plugins", "trae-remote-official", "lark"),
  ]) {
    if (existsSync(traeRoot)) {
      try {
        const versions = readdirSync(traeRoot)
          .filter((name) => !name.startsWith("."))
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const ver of versions) {
          const candidate = join(traeRoot, ver, "bin", exe);
          if (existsSync(candidate)) return candidate;
        }
      } catch {
        // Ignore unreadable directory
      }
    }
  }

  const directCandidates = [
    join(home, ".local", "bin", exe),
    join(home, ".lark-cli", "bin", exe),
    ...(process.env.APPDATA
      ? [
          join(process.env.APPDATA, "npm", "lark-cli.cmd"),
          join(process.env.APPDATA, "npm", exe),
        ]
      : []),
    "/usr/local/bin/lark-cli",
    "/opt/homebrew/bin/lark-cli",
  ];
  for (const c of directCandidates) {
    if (existsSync(c)) return c;
  }

  return null;
}

export async function runLarkCli(
  args: string[],
  timeoutMs = 20_000,
): Promise<{ stdout: string; stderr: string; binPath: string }> {
  const binPath = findLarkCliBinary();
  if (!binPath) {
    throw new Error("未检测到本机飞书 CLI（lark-cli），请先安装 @larksuite/cli。");
  }
  const { stdout, stderr } = await execFileAsync(binPath, args, {
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, NO_COLOR: "1" },
  });
  return { stdout: stdout.trim(), stderr: stderr.trim(), binPath };
}

export async function generateQrDataUrl(binPath: string, url: string): Promise<string | undefined> {
  // lark-cli restricts PNG output to cwd, /tmp, or ~/files — use a short-lived file inside cwd
  const outPath = join(process.cwd(), `.lark-qr-${randomUUID()}.png`);
  try {
    await execFileAsync(binPath, ["auth", "qrcode", url, "--output", outPath, "--size", "240"], {
      timeout: 10_000,
      windowsHide: true,
    });
    if (existsSync(outPath)) {
      const b64 = readFileSync(outPath).toString("base64");
      return `data:image/png;base64,${b64}`;
    }
  } catch {
    // QR rendering is a UX enhancement; clickable verification URL still works
  } finally {
    try {
      rmSync(outPath, { force: true });
    } catch {
      // Safe cleanup ignore
    }
  }
  return undefined;
}

export async function getLarkCliStatus(): Promise<LarkCliAuthStatus> {
  const binPath = findLarkCliBinary();
  if (!binPath) {
    return {
      installed: false,
      binPath: null,
      botReady: false,
      userReady: false,
      note: "未检测到本机 lark-cli",
    };
  }

  let version: string | undefined;
  try {
    const v = await execFileAsync(binPath, ["--version"], { timeout: 5_000, windowsHide: true });
    version = v.stdout.trim();
  } catch {
    // Optional version string
  }

  try {
    const { stdout } = await execFileAsync(binPath, ["auth", "status"], {
      timeout: 10_000,
      windowsHide: true,
    });
    const parsed = JSON.parse(stdout) as {
      appId?: string;
      brand?: string;
      note?: string;
      identities?: {
        bot?: { available?: boolean; status?: string };
        user?: { available?: boolean; status?: string; name?: string; userName?: string };
      };
    };
    return {
      installed: true,
      binPath,
      version,
      appId: parsed.appId,
      brand: parsed.brand || "feishu",
      botReady: Boolean(parsed.identities?.bot?.available),
      userReady: Boolean(parsed.identities?.user?.available),
      userName: parsed.identities?.user?.name || parsed.identities?.user?.userName,
      note: parsed.note,
    };
  } catch (err) {
    return {
      installed: true,
      binPath,
      version,
      botReady: false,
      userReady: false,
      note: err instanceof Error ? err.message : "尚未初始化飞书应用",
    };
  }
}

function pruneOldSessions() {
  const cutoff = Date.now() - 15 * 60_000;
  for (const [id, s] of activeSessions) {
    if (s.createdAt < cutoff) activeSessions.delete(id);
  }
}

/**
 * Starts `lark-cli auth login --recommend --no-wait --json`, renders a PNG QR code,
 * and polls `--device-code` in the background until the user scans & approves on Feishu.
 */
export async function startLarkUserLogin(): Promise<LarkCliLoginSession> {
  pruneOldSessions();
  const binPath = findLarkCliBinary();
  if (!binPath) {
    throw new Error("未检测到本机飞书 CLI（lark-cli）");
  }

  const { stdout } = await execFileAsync(
    binPath,
    ["auth", "login", "--recommend", "--no-wait", "--json"],
    { timeout: 15_000, windowsHide: true },
  );

  // Extract JSON object even if CLI prints informational lines
  const jsonStart = stdout.indexOf("{");
  const jsonEnd = stdout.lastIndexOf("}");
  if (jsonStart < 0 || jsonEnd < jsonStart) {
    throw new Error(`飞书授权启动输出格式异常：${stdout.slice(0, 200)}`);
  }
  const data = JSON.parse(stdout.slice(jsonStart, jsonEnd + 1)) as {
    verification_url?: string;
    verification_uri_complete?: string;
    verification_uri?: string;
    user_code?: string;
    device_code?: string;
    url?: string;
  };

  const verificationUrl =
    data.verification_url ||
    data.verification_uri_complete ||
    data.verification_uri ||
    data.url ||
    "";
  const urlCodeMatch = verificationUrl.match(/[?&]user_code=([A-Za-z0-9-]+)/);
  const userCode = data.user_code || urlCodeMatch?.[1] || "";
  const deviceCode = data.device_code || "";

  if (!verificationUrl || !deviceCode) {
    throw new Error("未能从飞书获取到设备授权链接或 device_code，请确认已初始化飞书 CLI 应用。");
  }

  const qrDataUrl = await generateQrDataUrl(binPath, verificationUrl);
  const sessionId = randomUUID();
  const session: LarkCliLoginSession = {
    sessionId,
    kind: "login",
    status: "pending",
    verificationUrl,
    userCode,
    qrDataUrl,
    createdAt: Date.now(),
  };
  activeSessions.set(sessionId, session);

  // Spawn background waiter that resolves as soon as user scans & clicks Confirm in Feishu
  const child = spawn(binPath, ["auth", "login", "--device-code", deviceCode, "--json"], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdoutBuf = "";
  let stderrBuf = "";
  child.stdout.on("data", (d: Buffer) => {
    stdoutBuf += d.toString("utf8");
  });
  child.stderr.on("data", (d: Buffer) => {
    stderrBuf += d.toString("utf8");
  });

  // lark-cli device flow waits up to 10 minutes (600s)
  const killTimer = setTimeout(() => {
    if (session.status === "pending") {
      session.status = "error";
      session.error = "扫码授权超时（超过 10 分钟），请重新获取二维码。";
      child.kill();
    }
  }, 10 * 60_000);

  child.on("close", (code) => {
    clearTimeout(killTimer);
    if (session.status !== "pending") return;
    void (async () => {
      // Even if lark-cli exits with a partial-scope warning or logs to stderr,
      // treat login as succeeded whenever `auth status` confirms user identity is ready.
      const fresh = await getLarkCliStatus().catch(() => null);
      if (code === 0 || fresh?.userReady) {
        session.status = "success";
        return;
      }
      const meaningfulErr = [stderrBuf, stdoutBuf]
        .join("\n")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !/^\[lark-cli\]\s+device-flow:/i.test(line))
        .slice(-3)
        .join(" ");
      session.status = "error";
      session.error = meaningfulErr || "飞书授权未完成，请重新扫码并点击「同意授权」。";
    })();
  });

  child.on("error", (err) => {
    clearTimeout(killTimer);
    if (session.status === "pending") {
      session.status = "error";
      session.error = err.message;
    }
  });

  return session;
}

/**
 * Starts `lark-cli config init --new` (zero-input browser app creation like Trae Screenshot 1),
 * extracts the `https://open.feishu.cn/page/cli?user_code=...` URL & QR code,
 * and waits in the background until the user finishes creating the app in browser.
 */
export async function startLarkAppInit(brand: "feishu" | "lark" = "feishu"): Promise<LarkCliLoginSession> {
  pruneOldSessions();
  const binPath = findLarkCliBinary();
  if (!binPath) {
    throw new Error("未检测到本机飞书 CLI（lark-cli）");
  }

  const sessionId = randomUUID();
  const session: LarkCliLoginSession = {
    sessionId,
    kind: "init",
    status: "pending",
    createdAt: Date.now(),
  };
  activeSessions.set(sessionId, session);

  const child = spawn(binPath, ["config", "init", "--new", "--brand", brand, "--lang", "zh"], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  return new Promise((resolveStart, rejectStart) => {
    let resolved = false;
    let combined = "";

    const tryCaptureUrl = async () => {
      if (resolved) return;
      const match = combined.match(/https:\/\/open\.(?:feishu\.cn|larksuite\.com)\/[^\s"'<>]+/i);
      if (match) {
        resolved = true;
        session.verificationUrl = match[0];
        const codeMatch = match[0].match(/user_code=([A-Za-z0-9-]+)/);
        if (codeMatch) session.userCode = codeMatch[1];
        session.qrDataUrl = await generateQrDataUrl(binPath, match[0]);
        resolveStart(session);
      }
    };

    const onChunk = (chunk: Buffer) => {
      combined += chunk.toString("utf8");
      void tryCaptureUrl();
    };
    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);

    const startTimeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        child.kill();
        rejectStart(new Error("等待飞书应用创建链接超时，请重试。"));
      }
    }, 15_000);

    const lifeTimeout = setTimeout(() => {
      if (session.status === "pending") {
        session.status = "error";
        session.error = "创建应用超时，请重新发起。";
        child.kill();
      }
    }, 5 * 60_000);

    child.on("close", (code) => {
      clearTimeout(startTimeout);
      clearTimeout(lifeTimeout);
      if (!resolved) {
        resolved = true;
        if (code === 0) {
          session.status = "success";
          resolveStart(session);
        } else {
          rejectStart(new Error(combined.trim() || "初始化飞书应用失败"));
        }
        return;
      }
      if (session.status === "pending") {
        if (code === 0) session.status = "success";
        else {
          session.status = "error";
          session.error = "未完成飞书应用创建，请重试。";
        }
      }
    });

    child.on("error", (err) => {
      clearTimeout(startTimeout);
      clearTimeout(lifeTimeout);
      if (!resolved) {
        resolved = true;
        rejectStart(err);
      } else if (session.status === "pending") {
        session.status = "error";
        session.error = err.message;
      }
    });
  });
}

export function getLarkSession(sessionId: string): LarkCliLoginSession | undefined {
  return activeSessions.get(sessionId);
}
