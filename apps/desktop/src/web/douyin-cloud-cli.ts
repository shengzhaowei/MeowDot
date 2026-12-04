import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const ANSI_PATTERN = new RegExp(
  `${ESC}(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|[@-Z\\\\-_])`,
  "g",
);

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const STRICT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UNLOGGED_PATTERN =
  /未登录|请先登录|尚未登录|登录已过期|登录失效|未获取到登录|not\s+logged\s+in|no\s+login|please\s+login|login\s+expired|token\s+expired|not\s+authenticated|unauthorized/i;
const POSITIVE_LOGIN_PATTERN = /已登录|当前登录|logged\s+in/i;

export type DouyinCloudBinary =
  | { kind: "node-entry"; binPath: string; entryPath: string }
  | { kind: "executable"; binPath: string }
  | { kind: "cmd-shim"; binPath: string };

export interface DouyinCloudCliStatus {
  installed: boolean;
  binPath: string | null;
  version?: string;
  loggedIn: boolean;
  email?: string;
  accountSummary?: string;
  nodeVersion: string;
  nodeSupported: boolean;
  dockerAvailable: boolean;
  dockerVersion?: string;
  note?: string;
}

export interface FindDouyinCloudBinaryOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
}

export interface RunDouyinCloudCliOptions {
  timeoutMs?: number;
  cwd?: string;
  redact?: readonly string[];
  env?: NodeJS.ProcessEnv;
  binary?: DouyinCloudBinary;
}

export interface RunDouyinCloudCliResult {
  stdout: string;
  stderr: string;
  binPath: string;
}

export type DouyinCloudEnvName = "dev" | "prod" | "boe";

export interface SwitchDouyinCloudEnvOptions {
  appName?: string;
  env?: DouyinCloudEnvName;
  cwd?: string;
  envVars?: NodeJS.ProcessEnv;
}

function isRegularFile(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, "");
}

export function isNodeVersionSupported(version: string): boolean {
  const match = version.trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match?.[1]) return false;
  const major = Number.parseInt(match[1], 10);
  return Number.isFinite(major) && major >= 14;
}

export function redactSecretValues(text: string, secrets: readonly string[]): string {
  if (!text || secrets.length === 0) return text;
  const unique = [...new Set(secrets.filter((s) => s.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  let output = text;
  for (const secret of unique) {
    output = output.split(secret).join("[REDACTED]");
  }
  return output;
}

function extractStringField(
  obj: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

function tryParseJsonRecord(cleaned: string): Record<string, unknown> | null {
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Non-JSON CLI output safely falls through to line parsing.
  }
  return null;
}

export function parseDouyinLoginInfo(output: string): {
  loggedIn: boolean;
  email?: string;
  accountSummary?: string;
} {
  const cleaned = stripAnsi(output).trim();
  if (!cleaned) return { loggedIn: false };

  const jsonObj = tryParseJsonRecord(cleaned);
  if (jsonObj) {
    const nested =
      (jsonObj.data && typeof jsonObj.data === "object" && !Array.isArray(jsonObj.data)
        ? (jsonObj.data as Record<string, unknown>)
        : undefined) ??
      (jsonObj.user && typeof jsonObj.user === "object" && !Array.isArray(jsonObj.user)
        ? (jsonObj.user as Record<string, unknown>)
        : undefined);
    const source = nested ?? jsonObj;

    const explicitLoggedIn =
      typeof jsonObj.loggedIn === "boolean"
        ? jsonObj.loggedIn
        : typeof jsonObj.isLogin === "boolean"
          ? jsonObj.isLogin
          : typeof jsonObj.login === "boolean"
            ? jsonObj.login
            : typeof source.loggedIn === "boolean"
              ? source.loggedIn
              : typeof source.isLogin === "boolean"
                ? source.isLogin
                : undefined;

    if (explicitLoggedIn === false) {
      return { loggedIn: false };
    }

    const emailCandidate = extractStringField(source, ["email", "userEmail", "mail", "account"]);
    const email =
      emailCandidate && STRICT_EMAIL_PATTERN.test(emailCandidate) ? emailCandidate : undefined;
    const name = extractStringField(source, [
      "nickname",
      "name",
      "userName",
      "username",
      "company",
      "orgName",
      "tenantName",
    ]);

    if (email || name || explicitLoggedIn === true) {
      const accountSummary =
        name && email && name !== email ? `${name} <${email}>` : email || name || undefined;
      return {
        loggedIn: true,
        ...(email ? { email } : {}),
        ...(accountSummary ? { accountSummary } : {}),
      };
    }
    return { loggedIn: false };
  }

  if (UNLOGGED_PATTERN.test(cleaned)) {
    return { loggedIn: false };
  }

  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const emailMatch = cleaned.match(EMAIL_PATTERN);
  if (emailMatch?.[0]) {
    const email = emailMatch[0];
    const summary = lines.length <= 2 ? lines.join(" | ") : email;
    return {
      loggedIn: true,
      email,
      accountSummary: summary,
    };
  }

  if (POSITIVE_LOGIN_PATTERN.test(cleaned)) {
    return {
      loggedIn: true,
      accountSummary: lines[0],
    };
  }

  const labeledUserMatch = cleaned.match(/(?:账号|用户|邮箱|account|user)\s*[:：]\s*(\S+)/i);
  if (labeledUserMatch?.[1]) {
    return {
      loggedIn: true,
      accountSummary: labeledUserMatch[1],
    };
  }

  return { loggedIn: false };
}

function resolveRelativeSegments(baseDir: string, rawRelative: string): string {
  const segments = rawRelative
    .trim()
    .split(/[\\/]+/)
    .filter((part) => part.length > 0);
  return resolve(baseDir, ...segments);
}

/**
 * Resolves a Windows npm/pnpm `.cmd` or `.bat` shim to its underlying Node JS entry
 * so callers can spawn `process.execPath` directly without shell interpolation.
 */
export function resolveWindowsNpmNodeEntry(cmdPath: string): string | null {
  if (!cmdPath) return null;
  const cmdDir = dirname(cmdPath);

  const pkgDir = join(cmdDir, "node_modules", "@open-dy", "cloud-cli");
  const pkgJsonPath = join(pkgDir, "package.json");
  if (isRegularFile(pkgJsonPath)) {
    try {
      const parsed = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as {
        bin?: string | Record<string, string>;
      };
      let binRel: string | undefined;
      if (typeof parsed.bin === "string") {
        binRel = parsed.bin;
      } else if (parsed.bin && typeof parsed.bin === "object") {
        binRel =
          typeof parsed.bin.dycloud === "string"
            ? parsed.bin.dycloud
            : Object.values(parsed.bin).find((v): v is string => typeof v === "string");
      }
      if (binRel) {
        const candidate = resolveRelativeSegments(pkgDir, binRel);
        if (isRegularFile(candidate)) return candidate;
      }
    } catch {
      // Malformed package.json safely falls through to parsing the .cmd shim text.
    }
  }

  if (isRegularFile(cmdPath)) {
    try {
      const content = readFileSync(cmdPath, "utf8");
      const patterns = [
        /"(?:%dp0%|%~dp0)[\\/]+([^"\r\n]+?\.(?:m?c?js))"/gi,
        /(?:%dp0%|%~dp0)[\\/]+([^\s"'\r\n]+?\.(?:m?c?js))/gi,
      ];
      for (const pattern of patterns) {
        for (const match of content.matchAll(pattern)) {
          const rel = match[1];
          if (!rel) continue;
          const candidate = resolveRelativeSegments(cmdDir, rel);
          if (isRegularFile(candidate)) return candidate;
        }
      }
    } catch {
      // Unreadable shim safely returns null so the caller falls back to cmd-shim.
    }
  }

  return null;
}

function classifyBinaryCandidate(candidate: string, platform: NodeJS.Platform): DouyinCloudBinary {
  const lower = candidate.toLowerCase();
  if (lower.endsWith(".cmd") || lower.endsWith(".bat")) {
    const entryPath = resolveWindowsNpmNodeEntry(candidate);
    if (entryPath) {
      return { kind: "node-entry", binPath: candidate, entryPath };
    }
    return { kind: "cmd-shim", binPath: candidate };
  }
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return { kind: "node-entry", binPath: candidate, entryPath: candidate };
  }
  if (platform === "win32" && !lower.endsWith(".exe")) {
    const pairedCmd = `${candidate}.cmd`;
    if (isRegularFile(pairedCmd)) {
      return classifyBinaryCandidate(pairedCmd, platform);
    }
  }
  return { kind: "executable", binPath: candidate };
}

function collectCandidateDirs(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  home: string,
  includeHostDefaults: boolean,
): string[] {
  const dirs: string[] = [];
  const push = (dir?: string) => {
    const trimmed = dir?.trim().replace(/^"(.*)"$/, "$1");
    if (trimmed) dirs.push(trimmed);
  };

  if (platform === "win32") {
    if (env.APPDATA) {
      push(join(env.APPDATA, "npm"));
      push(join(env.APPDATA, "pnpm"));
    }
    if (env.LOCALAPPDATA) {
      push(join(env.LOCALAPPDATA, "pnpm"));
      push(join(env.LOCALAPPDATA, "Volta", "bin"));
      push(join(env.LOCALAPPDATA, "Programs", "nodejs"));
    }
    push(env.NVM_SYMLINK);
  } else {
    push(join(home, ".local", "bin"));
    push(join(home, ".npm-global", "bin"));
    push(join(home, ".local", "share", "pnpm"));
    push(join(home, "Library", "pnpm"));
    push(join(home, ".pnpm-global", "bin"));
    push(env.NVM_BIN);
    if (includeHostDefaults) {
      push("/usr/local/bin");
      push("/opt/homebrew/bin");
    }
  }

  push(env.PNPM_HOME);
  push(env.FNM_MULTISHELL_PATH);
  if (env.VOLTA_HOME) {
    push(join(env.VOLTA_HOME, "bin"));
  } else {
    push(join(home, ".volta", "bin"));
  }
  if (env.npm_config_prefix) {
    push(join(env.npm_config_prefix, "bin"));
    push(env.npm_config_prefix);
  }
  if (includeHostDefaults) {
    push(dirname(process.execPath));
  }

  const rawPath = env.PATH ?? env.Path ?? "";
  const pathSep = platform === process.platform ? delimiter : platform === "win32" ? ";" : ":";
  for (const entry of rawPath.split(pathSep)) {
    push(entry);
  }

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const dir of dirs) {
    const key = platform === "win32" ? dir.toLowerCase() : dir;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(dir);
    }
  }
  return deduped;
}

export function findDouyinCloudBinary(
  options?: FindDouyinCloudBinaryOptions,
): DouyinCloudBinary | null {
  const env = options?.env ?? process.env;
  const platform = options?.platform ?? process.platform;
  const home = options?.homeDir ?? homedir();
  const includeHostDefaults =
    options?.env === undefined && options?.homeDir === undefined && options?.platform === undefined;

  const explicit = env.DYCLOUD_CLI_BIN?.trim();
  if (explicit && isRegularFile(explicit)) {
    return classifyBinaryCandidate(explicit, platform);
  }

  // On Windows, prefer `.cmd` over extensionless `dycloud` (the POSIX shell shim npm also creates).
  const names =
    platform === "win32" ? ["dycloud.cmd", "dycloud.exe", "dycloud.bat", "dycloud"] : ["dycloud"];

  const dirs = collectCandidateDirs(env, platform, home, includeHostDefaults);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (isRegularFile(candidate)) {
        return classifyBinaryCandidate(candidate, platform);
      }
    }
  }

  return null;
}

function buildExecutionEnv(baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const home = homedir();
  const platformDefaults: Record<string, string> =
    process.platform === "win32"
      ? {
          USERPROFILE: baseEnv.USERPROFILE || home,
          HOME: baseEnv.HOME || home,
          LOCALAPPDATA: baseEnv.LOCALAPPDATA || join(home, "AppData", "Local"),
          APPDATA: baseEnv.APPDATA || join(home, "AppData", "Roaming"),
          TEMP: baseEnv.TEMP || join(home, "AppData", "Local", "Temp"),
          TMP: baseEnv.TMP || join(home, "AppData", "Local", "Temp"),
          SystemRoot: baseEnv.SystemRoot || "C:\\Windows",
          WINDIR: baseEnv.WINDIR || "C:\\Windows",
        }
      : {
          HOME: baseEnv.HOME || home,
        };
  return {
    ...platformDefaults,
    ...baseEnv,
    NO_COLOR: "1",
    FORCE_COLOR: "0",
  };
}

function assertValidCwd(cwd: string): string {
  const resolved = resolve(cwd);
  if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
    throw new Error(`工作目录不存在或不是目录：${cwd}`);
  }
  return resolved;
}

function extractExecFailureMessage(
  err: unknown,
  secrets: readonly string[],
  timeoutMs: number,
): string {
  if (err && typeof err === "object") {
    const rec = err as {
      killed?: boolean;
      signal?: string | null;
      code?: string | number | null;
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      message?: string;
    };
    const stdoutText = stripAnsi(
      typeof rec.stdout === "string"
        ? rec.stdout
        : Buffer.isBuffer(rec.stdout)
          ? rec.stdout.toString("utf8")
          : "",
    ).trim();
    const stderrText = stripAnsi(
      typeof rec.stderr === "string"
        ? rec.stderr
        : Buffer.isBuffer(rec.stderr)
          ? rec.stderr.toString("utf8")
          : "",
    ).trim();

    if (rec.killed && rec.signal === "SIGTERM") {
      return redactSecretValues(`dycloud 执行超时 (${timeoutMs}ms)`, secrets);
    }

    const combined = [stderrText, stdoutText].filter(Boolean).join("\n");
    if (combined) {
      return redactSecretValues(combined, secrets);
    }

    if (typeof rec.message === "string" && rec.message.trim()) {
      return redactSecretValues(stripAnsi(rec.message).trim(), secrets);
    }

    if (rec.code !== undefined && rec.code !== null) {
      return `dycloud 退出码 ${String(rec.code)}`;
    }
  }
  return redactSecretValues(stripAnsi(String(err)), secrets);
}

export async function runDouyinCloudCli(
  args: string[],
  options?: RunDouyinCloudCliOptions,
): Promise<RunDouyinCloudCliResult> {
  const secrets = options?.redact ?? [];
  const timeoutMs = options?.timeoutMs ?? 30_000;
  const cwd = options?.cwd ? assertValidCwd(options.cwd) : undefined;
  const baseEnv = options?.env ?? process.env;
  const binary = options?.binary ?? findDouyinCloudBinary({ env: baseEnv });

  if (!binary) {
    throw new Error(
      "未检测到抖音云 CLI（dycloud），请先运行 `npm install -g @open-dy/cloud-cli` 安装。",
    );
  }

  const execEnv = buildExecutionEnv(baseEnv);
  const commonExecOpts = {
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    env: execEnv,
    ...(cwd ? { cwd } : {}),
  };

  try {
    let result: { stdout: string; stderr: string };
    switch (binary.kind) {
      case "node-entry":
        result = await execFileAsync(process.execPath, [binary.entryPath, ...args], commonExecOpts);
        break;
      case "executable":
        result = await execFileAsync(binary.binPath, args, commonExecOpts);
        break;
      case "cmd-shim":
        if (args.some((arg) => /[\r\n]/.test(arg))) {
          throw new Error("参数不能包含换行符。");
        }
        result = await execFileAsync(binary.binPath, args, {
          ...commonExecOpts,
          shell: process.platform === "win32",
        });
        break;
    }

    return {
      stdout: redactSecretValues(stripAnsi(result.stdout).trim(), secrets),
      stderr: redactSecretValues(stripAnsi(result.stderr).trim(), secrets),
      binPath: binary.binPath,
    };
  } catch (err) {
    throw new Error(extractExecFailureMessage(err, secrets, timeoutMs));
  }
}

async function detectDockerStatus(
  env?: NodeJS.ProcessEnv,
): Promise<{ dockerAvailable: boolean; dockerVersion?: string }> {
  try {
    const { stdout } = await execFileAsync("docker", ["--version"], {
      timeout: 5_000,
      maxBuffer: 256 * 1024,
      windowsHide: true,
      env: buildExecutionEnv(env ?? process.env),
    });
    const version = stripAnsi(stdout).trim();
    return { dockerAvailable: true, ...(version ? { dockerVersion: version } : {}) };
  } catch {
    return { dockerAvailable: false };
  }
}

function readFallbackPackageVersion(binary: DouyinCloudBinary): string | undefined {
  const pkgJsonPath = join(
    dirname(binary.binPath),
    "node_modules",
    "@open-dy",
    "cloud-cli",
    "package.json",
  );
  if (!isRegularFile(pkgJsonPath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as {
      name?: string;
      version?: string;
    };
    if (typeof parsed.version === "string" && parsed.version.trim()) {
      return parsed.name ? `${parsed.name}/${parsed.version.trim()}` : parsed.version.trim();
    }
  } catch {
    // Malformed package.json safely falls back to undefined version metadata.
  }
  return undefined;
}

export async function getDouyinCloudCliStatus(options?: {
  env?: NodeJS.ProcessEnv;
}): Promise<DouyinCloudCliStatus> {
  const nodeVersion = process.version;
  const nodeSupported = isNodeVersionSupported(nodeVersion);
  const binary = findDouyinCloudBinary({ env: options?.env });

  if (!binary) {
    const docker = await detectDockerStatus(options?.env);
    return {
      installed: false,
      binPath: null,
      loggedIn: false,
      nodeVersion,
      nodeSupported,
      dockerAvailable: docker.dockerAvailable,
      ...(docker.dockerVersion ? { dockerVersion: docker.dockerVersion } : {}),
      note: "未检测到本机抖音云 CLI（dycloud），请先运行 `npm install -g @open-dy/cloud-cli` 安装。",
    };
  }

  const [docker, versionOutcome, infoOutcome] = await Promise.all([
    detectDockerStatus(options?.env),
    runDouyinCloudCli(["--version"], {
      timeoutMs: 20_000,
      env: options?.env,
      binary,
    })
      .then((v) => v.stdout || v.stderr || undefined)
      .catch(() => readFallbackPackageVersion(binary)),
    runDouyinCloudCli(["login", "-i"], {
      timeoutMs: 25_000,
      env: options?.env,
      binary,
    })
      .then((res) => ({
        ok: true as const,
        text: [res.stdout, res.stderr].filter(Boolean).join("\n"),
      }))
      .catch((err) => ({
        ok: false as const,
        text: err instanceof Error ? err.message : String(err),
      })),
  ]);

  const version = versionOutcome;
  const parsed = parseDouyinLoginInfo(infoOutcome.text);
  const note = parsed.loggedIn
    ? undefined
    : infoOutcome.ok
      ? "尚未登录抖音云账号"
      : infoOutcome.text || "尚未登录抖音云账号";

  return {
    installed: true,
    binPath: binary.binPath,
    ...(version ? { version } : {}),
    loggedIn: parsed.loggedIn,
    ...(parsed.email ? { email: parsed.email } : {}),
    ...(parsed.accountSummary ? { accountSummary: parsed.accountSummary } : {}),
    nodeVersion,
    nodeSupported,
    dockerAvailable: docker.dockerAvailable,
    ...(docker.dockerVersion ? { dockerVersion: docker.dockerVersion } : {}),
    ...(note ? { note } : {}),
  };
}

export async function loginDouyinCloud(
  email: string,
  password: string,
  options?: { env?: NodeJS.ProcessEnv },
): Promise<{ ok: true; email: string; output: string }> {
  const trimmedEmail = email.trim();
  if (!trimmedEmail || !STRICT_EMAIL_PATTERN.test(trimmedEmail) || /[\r\n\0]/.test(trimmedEmail)) {
    throw new Error("请输入有效的抖音云登录邮箱。");
  }
  if (!password || /[\r\n\0]/.test(password)) {
    throw new Error("登录密码不能为空且不能包含换行符。");
  }

  const res = await runDouyinCloudCli(
    ["login", `--email=${trimmedEmail}`, `--password=${password}`],
    {
      timeoutMs: 30_000,
      redact: [password],
      env: options?.env,
    },
  );
  return {
    ok: true,
    email: trimmedEmail,
    output: redactSecretValues(res.stdout || res.stderr || "登录成功", [password]),
  };
}

export async function logoutDouyinCloud(options?: {
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: true; output: string }> {
  const res = await runDouyinCloudCli(["logout"], {
    timeoutMs: 15_000,
    env: options?.env,
  });
  return {
    ok: true,
    output: res.stdout || res.stderr || "已退出登录",
  };
}

const ALLOWED_ENVS = new Set<DouyinCloudEnvName>(["dev", "prod", "boe"]);

export async function switchDouyinCloudEnv(
  opts: SwitchDouyinCloudEnvOptions,
): Promise<{ ok: true; output: string }> {
  const appName = opts.appName?.trim();
  const envName = opts.env;
  if (!appName && !envName) {
    throw new Error("切换环境时至少需要提供 appName 或 env（dev / prod / boe）。");
  }
  if (envName !== undefined && !ALLOWED_ENVS.has(envName)) {
    throw new Error(`不支持的环境标识：${String(envName)}，仅支持 dev / prod / boe。`);
  }

  const args = ["env:switch"];
  if (appName) args.push("--app-name", appName);
  if (envName) args.push("--env", envName);

  const res = await runDouyinCloudCli(args, {
    timeoutMs: 20_000,
    cwd: opts.cwd,
    env: opts.envVars,
  });
  return {
    ok: true,
    output: res.stdout || res.stderr || "环境切换成功",
  };
}
