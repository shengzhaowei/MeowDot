import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  findDouyinCloudBinary,
  getDouyinCloudCliStatus,
  isNodeVersionSupported,
  loginDouyinCloud,
  logoutDouyinCloud,
  parseDouyinLoginInfo,
  redactSecretValues,
  resolveWindowsNpmNodeEntry,
  runDouyinCloudCli,
  stripAnsi,
  switchDouyinCloudEnv,
} from "./douyin-cloud-cli.ts";
import { createDouyinCloudMcpHandler, DOUYIN_CLOUD_TOOLS } from "./douyin-cloud-mcp.ts";

const tempDirs: string[] = [];

function createTempDir(prefix = "meowdot-dycloud-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFakeDycloudFixture(): {
  rootDir: string;
  npmDir: string;
  cmdPath: string;
  entryPath: string;
  workDir: string;
} {
  const rootDir = createTempDir();
  const npmDir = join(rootDir, "npm");
  const pkgDir = join(npmDir, "node_modules", "@open-dy", "cloud-cli");
  const binDir = join(pkgDir, "bin");
  const workDir = join(rootDir, "project");

  mkdirSync(binDir, { recursive: true });
  mkdirSync(workDir, { recursive: true });

  const entryPath = join(binDir, "dycloud.js");
  const cmdPath = join(npmDir, "dycloud.cmd");

  writeFileSync(
    join(pkgDir, "package.json"),
    JSON.stringify(
      {
        name: "@open-dy/cloud-cli",
        version: "1.4.2",
        bin: { dycloud: "bin/dycloud.js" },
      },
      null,
      2,
    ),
    "utf8",
  );

  writeFileSync(
    cmdPath,
    [
      "@ECHO off",
      "SET dp0=%~dp0",
      '"%_prog%" "%dp0%\\node_modules\\@open-dy\\cloud-cli\\bin\\dycloud.js" %*',
    ].join("\r\n"),
    "utf8",
  );

  const fakeCliScript = `
const args = process.argv.slice(2);
const cmd = args[0] || "";
if (cmd === "--version") {
  process.stdout.write("\\x1b[32m1.4.2\\x1b[0m\\n");
  process.exit(0);
}
if (cmd === "login" && args.includes("-i")) {
  if (process.env.FAKE_DYCLOUD_LOGGED_IN === "0") {
    process.stderr.write("\\x1b[31m当前未登录，请先执行 dycloud login\\x1b[0m\\n");
    process.exit(1);
  }
  process.stdout.write("\\x1b[36m当前登录邮箱: dev@douyincloud.test\\x1b[0m\\n");
  process.exit(0);
}
if (cmd === "login") {
  if (process.env.FAKE_DYCLOUD_FAIL_LOGIN === "1") {
    process.stderr.write("login failed for args: " + args.join(" ") + "\\n");
    process.exit(1);
  }
  process.stdout.write("登录成功: " + args.filter((a) => !a.startsWith("--password=")).join(" ") + "\\n");
  process.exit(0);
}
if (cmd === "logout") {
  process.stdout.write("已退出抖音云登录\\n");
  process.exit(0);
}
process.stdout.write(
  "\\x1b[32m" + JSON.stringify({ cmd, args, cwd: process.cwd() }) + "\\x1b[0m\\n"
);
`;
  writeFileSync(entryPath, fakeCliScript, "utf8");

  return { rootDir, npmDir, cmdPath, entryPath, workDir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("douyin-cloud-cli pure helpers", () => {
  it("validates Node.js major version >= 14", () => {
    expect(isNodeVersionSupported("v14.0.0")).toBe(true);
    expect(isNodeVersionSupported("v22.14.0")).toBe(true);
    expect(isNodeVersionSupported("18.20.4")).toBe(true);
    expect(isNodeVersionSupported("v13.14.0")).toBe(false);
    expect(isNodeVersionSupported("12.22.9")).toBe(false);
    expect(isNodeVersionSupported("")).toBe(false);
    expect(isNodeVersionSupported("invalid")).toBe(false);
  });

  it("strips ANSI CSI and OSC escape codes cleanly", () => {
    const esc = String.fromCharCode(27);
    const bel = String.fromCharCode(7);
    const colored = `${esc}[32mOK${esc}[0m ${esc}]0;title${bel}plain`;
    expect(stripAnsi(colored)).toBe("OK plain");
  });

  it("parses logged-in email, JSON, and logged-out outputs accurately", () => {
    const esc = String.fromCharCode(27);
    expect(parseDouyinLoginInfo(`${esc}[36m当前登录邮箱: alice@example.com${esc}[0m`)).toEqual({
      loggedIn: true,
      email: "alice@example.com",
      accountSummary: "当前登录邮箱: alice@example.com",
    });

    expect(
      parseDouyinLoginInfo('{"loggedIn":true,"email":"bob@example.com","nickname":"Bob"}'),
    ).toEqual({
      loggedIn: true,
      email: "bob@example.com",
      accountSummary: "Bob <bob@example.com>",
    });

    expect(parseDouyinLoginInfo('{"isLogin":false,"email":"stale@example.com"}')).toEqual({
      loggedIn: false,
    });

    expect(
      parseDouyinLoginInfo("Not logged in. Run `dycloud login --email=user@example.com` first."),
    ).toEqual({
      loggedIn: false,
    });

    expect(parseDouyinLoginInfo("未登录，请先执行 dycloud login")).toEqual({
      loggedIn: false,
    });
  });

  it("redacts secrets including regex metacharacters and overlapping values", () => {
    const secret = "P@ss$w(0)rd+1";
    const subSecret = "P@ss";
    const raw = `failed with --password=${secret} and prefix ${subSecret}`;
    const redacted = redactSecretValues(raw, [subSecret, secret, ""]);
    expect(redacted).toBe("failed with --password=[REDACTED] and prefix [REDACTED]");
    expect(redacted).not.toContain(secret);
  });
});

describe("douyin-cloud-cli binary discovery", () => {
  it("resolves Windows npm .cmd shim to its package.json JS entry", () => {
    const fixture = createFakeDycloudFixture();
    expect(resolveWindowsNpmNodeEntry(fixture.cmdPath)).toBe(fixture.entryPath);
  });

  it("falls back to parsing %dp0% JS entry inside a .cmd shim without package.json", () => {
    const dir = createTempDir();
    const customEntry = join(dir, "custom", "cli.cjs");
    mkdirSync(join(dir, "custom"), { recursive: true });
    writeFileSync(customEntry, "console.log('ok');", "utf8");

    const cmdPath = join(dir, "dycloud.cmd");
    writeFileSync(cmdPath, '@echo off\r\n"%_prog%" "%dp0%\\custom\\cli.cjs" %*\r\n', "utf8");

    expect(resolveWindowsNpmNodeEntry(cmdPath)).toBe(customEntry);
  });

  it("discovers binary from DYCLOUD_CLI_BIN, APPDATA, and PATH, and falls back to cmd-shim", () => {
    const fixture = createFakeDycloudFixture();

    const byEnv = findDouyinCloudBinary({
      env: { DYCLOUD_CLI_BIN: fixture.cmdPath },
      platform: "win32",
      homeDir: fixture.rootDir,
    });
    expect(byEnv).toEqual({
      kind: "node-entry",
      binPath: fixture.cmdPath,
      entryPath: fixture.entryPath,
    });

    const byAppData = findDouyinCloudBinary({
      env: { APPDATA: fixture.rootDir },
      platform: "win32",
      homeDir: fixture.rootDir,
    });
    expect(byAppData).toEqual({
      kind: "node-entry",
      binPath: fixture.cmdPath,
      entryPath: fixture.entryPath,
    });

    const byPath = findDouyinCloudBinary({
      env: { PATH: fixture.npmDir },
      platform: "win32",
      homeDir: fixture.rootDir,
    });
    expect(byPath).toEqual({
      kind: "node-entry",
      binPath: fixture.cmdPath,
      entryPath: fixture.entryPath,
    });

    const rawCmdDir = createTempDir();
    const rawCmdPath = join(rawCmdDir, "dycloud.cmd");
    writeFileSync(rawCmdPath, "@echo off\r\necho raw\r\n", "utf8");
    const fallbackShim = findDouyinCloudBinary({
      env: { DYCLOUD_CLI_BIN: rawCmdPath },
      platform: "win32",
      homeDir: rawCmdDir,
    });
    expect(fallbackShim).toEqual({
      kind: "cmd-shim",
      binPath: rawCmdPath,
    });

    const emptyDir = createTempDir();
    expect(
      findDouyinCloudBinary({
        env: { PATH: emptyDir },
        platform: "win32",
        homeDir: emptyDir,
      }),
    ).toBeNull();
  });
});

describe("douyin-cloud-cli end-to-end execution with fake CLI", () => {
  it("runs commands through resolved node-entry, strips ANSI, and validates cwd", async () => {
    const fixture = createFakeDycloudFixture();
    const env = { ...process.env, DYCLOUD_CLI_BIN: fixture.cmdPath };

    const res = await runDouyinCloudCli(["env:list"], { env, cwd: fixture.workDir });
    const parsed = JSON.parse(res.stdout) as { cmd: string; args: string[]; cwd: string };
    expect(parsed.cmd).toBe("env:list");
    expect(parsed.args).toEqual(["env:list"]);
    expect(realpathSync(parsed.cwd)).toBe(realpathSync(fixture.workDir));

    await expect(
      runDouyinCloudCli(["env:list"], { env, cwd: join(fixture.rootDir, "missing-dir") }),
    ).rejects.toThrow("工作目录不存在或不是目录");
  });

  it("reports installed status, CLI version, login email, and unlogged fallback", async () => {
    const fixture = createFakeDycloudFixture();

    const loggedInStatus = await getDouyinCloudCliStatus({
      env: { ...process.env, DYCLOUD_CLI_BIN: fixture.cmdPath, FAKE_DYCLOUD_LOGGED_IN: "1" },
    });
    expect(loggedInStatus.installed).toBe(true);
    expect(loggedInStatus.binPath).toBe(fixture.cmdPath);
    expect(loggedInStatus.version).toBe("1.4.2");
    expect(loggedInStatus.loggedIn).toBe(true);
    expect(loggedInStatus.email).toBe("dev@douyincloud.test");
    expect(loggedInStatus.nodeSupported).toBe(true);

    const loggedOutStatus = await getDouyinCloudCliStatus({
      env: { ...process.env, DYCLOUD_CLI_BIN: fixture.cmdPath, FAKE_DYCLOUD_LOGGED_IN: "0" },
    });
    expect(loggedOutStatus.installed).toBe(true);
    expect(loggedOutStatus.loggedIn).toBe(false);
    expect(loggedOutStatus.email).toBeUndefined();
  });

  it("logs in, redacts password on failure, logs out, and switches environments", async () => {
    const fixture = createFakeDycloudFixture();
    const secretPassword = "Super$ecret!Pass#9876";

    const loginRes = await loginDouyinCloud("dev@douyincloud.test", secretPassword, {
      env: { ...process.env, DYCLOUD_CLI_BIN: fixture.cmdPath },
    });
    expect(loginRes.ok).toBe(true);
    expect(loginRes.email).toBe("dev@douyincloud.test");
    expect(loginRes.output).not.toContain(secretPassword);

    await expect(
      loginDouyinCloud("not-an-email", secretPassword, {
        env: { ...process.env, DYCLOUD_CLI_BIN: fixture.cmdPath },
      }),
    ).rejects.toThrow("邮箱");

    let capturedErr = "";
    try {
      await loginDouyinCloud("dev@douyincloud.test", secretPassword, {
        env: {
          ...process.env,
          DYCLOUD_CLI_BIN: fixture.cmdPath,
          FAKE_DYCLOUD_FAIL_LOGIN: "1",
        },
      });
    } catch (err) {
      capturedErr = err instanceof Error ? err.message : String(err);
    }
    expect(capturedErr).toContain("[REDACTED]");
    expect(capturedErr).not.toContain(secretPassword);

    const logoutRes = await logoutDouyinCloud({
      env: { ...process.env, DYCLOUD_CLI_BIN: fixture.cmdPath },
    });
    expect(logoutRes.ok).toBe(true);

    const switchRes = await switchDouyinCloudEnv({
      appName: "demo-app",
      env: "prod",
      envVars: { ...process.env, DYCLOUD_CLI_BIN: fixture.cmdPath },
    });
    const switchPayload = JSON.parse(switchRes.output) as { args: string[] };
    expect(switchPayload.args).toEqual(["env:switch", "--app-name", "demo-app", "--env", "prod"]);

    await expect(switchDouyinCloudEnv({})).rejects.toThrow("至少需要提供");
  });
});

describe("douyin-cloud-mcp JSON-RPC handler", () => {
  it("handles initialize, ping, notifications, and lists all 14 tools with annotations", async () => {
    const handler = createDouyinCloudMcpHandler();

    const init = await handler({ id: 1, method: "initialize" });
    expect(init).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "meowdot-douyin-cloud-mcp", version: "1.0.0" },
      },
    });

    expect(await handler({ id: 2, method: "ping" })).toEqual({
      jsonrpc: "2.0",
      id: 2,
      result: {},
    });

    expect(await handler({ method: "notifications/initialized" })).toBeNull();

    const listResp = await handler({ id: 3, method: "tools/list" });
    expect(listResp).not.toBeNull();
    const listResult = listResp?.result as
      | {
          tools: Array<{
            name: string;
            annotations: { title: string; readOnlyHint: boolean; destructiveHint: boolean };
          }>;
        }
      | undefined;
    const tools = listResult?.tools ?? [];

    expect(tools).toHaveLength(14);
    expect(DOUYIN_CLOUD_TOOLS).toHaveLength(14);

    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get("dycloud_whoami")?.annotations.readOnlyHint).toBe(true);
    expect(byName.get("dycloud_env_list")?.annotations.readOnlyHint).toBe(true);
    expect(byName.get("dycloud_container_deploy")?.annotations.destructiveHint).toBe(true);
    expect(byName.get("dycloud_function_deploy")?.annotations.destructiveHint).toBe(true);
    expect(byName.get("dycloud_cli_read")?.annotations.readOnlyHint).toBe(true);
    expect(byName.get("dycloud_cli_exec")?.annotations.destructiveHint).toBe(true);
  });

  it("executes dycloud_env_list and dycloud_container_deploy end-to-end against fake CLI", async () => {
    const fixture = createFakeDycloudFixture();
    const env = { ...process.env, DYCLOUD_CLI_BIN: fixture.cmdPath, FAKE_DYCLOUD_LOGGED_IN: "1" };

    const handler = createDouyinCloudMcpHandler({
      getStatus: () => getDouyinCloudCliStatus({ env }),
      runCli: (args, options) => runDouyinCloudCli(args, { ...options, env }),
    });

    const whoamiResp = await handler({
      id: 10,
      method: "tools/call",
      params: { name: "dycloud_whoami", arguments: {} },
    });
    const whoamiResult = whoamiResp?.result as {
      isError?: boolean;
      content: Array<{ type: string; text: string }>;
    };
    expect(whoamiResult.isError).toBeUndefined();
    const whoamiJson = JSON.parse(whoamiResult.content[0]?.text ?? "{}") as {
      installed: boolean;
      loggedIn: boolean;
      email: string;
    };
    expect(whoamiJson.installed).toBe(true);
    expect(whoamiJson.loggedIn).toBe(true);
    expect(whoamiJson.email).toBe("dev@douyincloud.test");

    const envListResp = await handler({
      id: 11,
      method: "tools/call",
      params: { name: "dycloud_env_list", arguments: {} },
    });
    const envListResult = envListResp?.result as {
      isError?: boolean;
      content: Array<{ type: string; text: string }>;
    };
    expect(envListResult.isError).toBeUndefined();
    const envListPayload = JSON.parse(envListResult.content[0]?.text ?? "{}") as {
      args: string[];
    };
    expect(envListPayload.args).toEqual(["env:list"]);

    const deployResp = await handler({
      id: 12,
      method: "tools/call",
      params: {
        name: "dycloud_container_deploy",
        arguments: {
          service_name: "api-svc",
          tag: "v1.2.0",
          note: "release 1.2",
          env_params: { NODE_ENV: "production" },
          service_size: 2,
          no_confirm: true,
          cwd: fixture.workDir,
        },
      },
    });
    const deployResult = deployResp?.result as {
      isError?: boolean;
      content: Array<{ type: string; text: string }>;
    };
    expect(deployResult.isError).toBeUndefined();
    const deployPayload = JSON.parse(deployResult.content[0]?.text ?? "{}") as {
      args: string[];
      cwd: string;
    };
    expect(deployPayload.args).toEqual([
      "container:deploy",
      "--service-name",
      "api-svc",
      "-t",
      "v1.2.0",
      "-n",
      "release 1.2",
      "--env-params",
      '{"NODE_ENV":"production"}',
      "--service-size",
      "2",
      "--no-confirm",
    ]);
    expect(realpathSync(deployPayload.cwd)).toBe(realpathSync(fixture.workDir));
  });

  it("enforces read-only guardrails on dycloud_cli_read and auth-blocking on dycloud_cli_exec", async () => {
    const fixture = createFakeDycloudFixture();
    const env = { ...process.env, DYCLOUD_CLI_BIN: fixture.cmdPath };

    const handler = createDouyinCloudMcpHandler({
      getStatus: () => getDouyinCloudCliStatus({ env }),
      runCli: (args, options) => runDouyinCloudCli(args, { ...options, env }),
    });

    const allowedRead = await handler({
      id: 20,
      method: "tools/call",
      params: { name: "dycloud_cli_read", arguments: { args: ["env:list"] } },
    });
    expect((allowedRead?.result as { isError?: boolean } | undefined)?.isError).toBeUndefined();

    const rejectedReadCases = [
      ["container:deploy"],
      ["container:push", "--tag", "latest"],
      ["container:pull"],
      ["container:build"],
      ["env:switch", "--env", "prod"],
      ["dockerfile"],
      ["login", "-i"],
      ["logout"],
      ["env:list", "--password=secret"],
      ["env:list", "-p", "secret"],
    ];

    for (const [idx, blockedArgs] of rejectedReadCases.entries()) {
      const resp = await handler({
        id: 100 + idx,
        method: "tools/call",
        params: { name: "dycloud_cli_read", arguments: { args: blockedArgs } },
      });
      expect((resp?.result as { isError?: boolean } | undefined)?.isError).toBe(true);
    }

    const allowedExec = await handler({
      id: 200,
      method: "tools/call",
      params: { name: "dycloud_cli_exec", arguments: { args: ["container:list"] } },
    });
    expect((allowedExec?.result as { isError?: boolean } | undefined)?.isError).toBeUndefined();

    const blockedExecCases = [
      ["login", "--email=a@b.com"],
      ["logout"],
      ["container:list", "--password", "secret"],
      ["container:list", "--password=secret"],
      ["container:list", "-p", "secret"],
      ["container:list", "-p=secret"],
    ];

    for (const [idx, blockedArgs] of blockedExecCases.entries()) {
      const resp = await handler({
        id: 300 + idx,
        method: "tools/call",
        params: { name: "dycloud_cli_exec", arguments: { args: blockedArgs } },
      });
      expect((resp?.result as { isError?: boolean } | undefined)?.isError).toBe(true);
    }
  });
});
