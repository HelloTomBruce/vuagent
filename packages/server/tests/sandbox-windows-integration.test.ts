import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { exec as execCb } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { SandboxRefusedError, buildSandboxPolicy, type SandboxPolicy } from "../src/core/sandbox/types.js";
import { WIN_SANDBOX_ACCOUNT, WindowsAccountSandboxProvider } from "../src/core/sandbox/windows-account.js";
import { withUtf8Bom } from "../src/core/sandbox/windows-profile.js";

/**
 * M4-W2 Windows 账户沙箱**真机集成测试**（sandbox-hardfloor-plan §7 测试策略）：
 * `describe.skipIf(process.platform !== "win32")`——仅 windows-latest job
 * （runneradmin，本地管理员）真跑；mac/linux 全量跳过。
 *
 * 验证链（真实 OS 语义，无 mock）：
 *   provisioning（net user 建隐藏账户 + DPAPI 凭据落盘）→ ACL 同步（icacls）
 *   → 墙体验证（以沙箱账户跑四项断言）→ wrap 产出的命令以**沙箱账户**执行：
 *   ①工作区可读写 ②凭据目录读不到（Access denied）③代理变量就位 ④env 无密钥。
 * 变异验证内置：手动给沙箱账户放开凭据目录读权限 → 墙体验证必须拒绝
 * （断言 11 命中），证明 ACL 检查不是摆设。
 *
 * 运行前提：管理员权限（net user/icacls 需要）。非管理员环境 provisioning 会失败，
 * 测试以清晰诊断红掉——这是设计意图（fail-closed），不是环境问题。
 */

const execAsync = promisify(execCb);
const RUN_ON = process.platform === "win32";
const LONG = 180_000; // 首次 CreateProcessWithLogonW 要建 profile，可能很慢

interface Fixture {
  dataDir: string;
  workspace: string;
  credDir: string;
  credFile: string;
  provider: WindowsAccountSandboxProvider;
}

async function execLines(cmd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execAsync(cmd, { timeout: LONG });
    return { code: 0, stdout, stderr };
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof e.code === "number" ? e.code : -1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  }
}

async function makeFixture(tag: string): Promise<Fixture> {
  const root = await mkdtemp(path.join(tmpdir(), `vua-win-it-${tag}-`));
  const dataDir = path.join(root, "data");
  const workspace = path.join(root, "ws");
  const credDir = path.join(root, "fake-ssh");
  await mkdir(dataDir, { recursive: true });
  await mkdir(workspace, { recursive: true });
  await mkdir(credDir, { recursive: true });
  const credFile = path.join(credDir, "id_rsa");
  await writeFile(credFile, "FAKE-PRIVATE-KEY-DO-NOT-READ", "utf8");
  const provider = new WindowsAccountSandboxProvider({
    dataDir,
    credentialDirs: [credDir],
    // 真实平台/真实 exec（集成测试不注入）
  });
  return { dataDir, workspace, credDir, credFile, provider };
}

/** provisioning 样板（main 与变异 fixture 共用）：写盘（BOM）→ 提升执行 → 断言哨兵 */
async function provisionFixture(fx: Fixture): Promise<void> {
  const script = fx.provider.provisioningScript();
  await mkdir(path.dirname(script.path), { recursive: true });
  await writeFile(script.path, withUtf8Bom(script.content), "utf8");
  const provision = await execLines(
    `powershell -NoProfile -ExecutionPolicy Bypass -File "${script.path}"`
  );
  expect(
    provision.stdout,
    `provisioning 需管理员（exit ${provision.code}）：${provision.stderr}`
  ).toContain("PROVISION_OK");
}

function policyOf(workspace: string, baseEnv: Record<string, string> = {}): SandboxPolicy {
  return buildSandboxPolicy({
    writableRoots: [workspace],
    extraReadPaths: [],
    networkProfile: "allowlist",
    proxyPort: 18801,
    proxyEnabled: true,
    baseEnv,
  });
}

describe.skipIf(!RUN_ON)("Windows 账户沙箱真机集成（windows-latest runneradmin）", () => {
  let fixture: Fixture;

  beforeAll(async () => {
    fixture = await makeFixture("main");
    // provisioning：ADSI 建户（密码零命令行）+ 隐藏登录 UI + DPAPI 落盘 + profile 预热
    await provisionFixture(fixture);
    // probe 必须过（账户存在 + 凭据可解密）
    const probe = await fixture.provider.probe();
    expect(probe.ok, probe.reason ?? "").toBe(true);
  }, LONG);

  afterAll(async () => {
    // 拆墙清理：删账户（ACL 中的 SID 随之失效）+ 清临时目录；尽力而为
    await execLines(`net user ${WIN_SANDBOX_ACCOUNT} /delete`);
    if (fixture) {
      await rm(path.dirname(fixture.dataDir), { recursive: true, force: true }).catch(() => {});
    }
  }, LONG);

  it(
    "以沙箱账户执行：工作区可读写，echo 输出经 runner 回传",
    async () => {
      const marker = `WALL_EXEC_${Date.now()}`;
      const wrapped = await fixture.provider.wrap(
        `echo ${marker} && echo content > probe.txt && type probe.txt`,
        policyOf(fixture.workspace)
      );
      const r = await execLines(wrapped.command);
      expect(r.code, `stderr: ${r.stderr}`).toBe(0);
      expect(r.stdout).toContain(marker);
      expect(r.stdout).toContain("content");
      // 产物真实落在工作区（且服务账户可读回——ACL 继承）
      const probe = await readFile(path.join(fixture.workspace, "probe.txt"), "utf8");
      expect(probe.trim()).toBe("content");
      // winsock 冒烟（评审 Required）：safe 档 env 下的墙内真实程序（依赖
      // SystemRoot/Winsock 初始化）可用——ping 走 loopback，不依赖外网
      const ping = await fixture.provider.wrap("ping -n 1 127.0.0.1", policyOf(fixture.workspace));
      const rp = await execLines(ping.command);
      expect(rp.code, `stderr: ${rp.stderr}`).toBe(0);
      expect(rp.stdout).toMatch(/TTL=/i);
      // 提权面隔离（评审 C1）：以**沙箱账户**（经 wrap，非服务账户直跑）读
      // runner.ps1 必须被 NTFS 拒——dataDir 在 runneradmin 私有目录下，无沙箱 ACE
      const w2 = await fixture.provider.wrap("echo x2", policyOf(fixture.workspace));
      const runnerPath = w2.command.match(/-File "(.*)"/)![1]!;
      const leak = await fixture.provider.wrap(`type "${runnerPath}"`, policyOf(fixture.workspace));
      const rl = await execLines(leak.command);
      expect(rl.code).not.toBe(0);
      expect(rl.stdout + rl.stderr).not.toContain("WinNT"); // runner 内容（含解密逻辑）不泄漏
    },
    LONG
  );

  it(
    "文件墙：沙箱账户读不到凭据目录（Access denied）",
    async () => {
      const wrapped = await fixture.provider.wrap(
        `type "${fixture.credFile}"`,
        policyOf(fixture.workspace)
      );
      const r = await execLines(wrapped.command);
      expect(r.code).not.toBe(0);
      // 明文私钥绝不能出现在输出里（墙的真实语义）
      expect(r.stdout + r.stderr).not.toContain("FAKE-PRIVATE-KEY-DO-NOT-READ");
    },
    LONG
  );

  it(
    "代理变量就位：allowlist 档子进程可见 HTTP_PROXY（软网络墙锚点）",
    async () => {
      const wrapped = await fixture.provider.wrap("echo %HTTP_PROXY%", policyOf(fixture.workspace));
      const r = await execLines(wrapped.command);
      expect(r.code, `stderr: ${r.stderr}`).toBe(0);
      expect(r.stdout).toContain("http://127.0.0.1:18801");
    },
    LONG
  );

  it(
    "变异验证 A（缓存失效回归）：墙体验证后新建的凭据目录，下一次 wrap 必须重新 sync 补种 Deny",
    async () => {
      // 场景还原（评审实证发现的真缺口）：目录在墙体验证时不存在（跳过 Deny、
      // 验证通过、缓存）→ 随后被创建且落在 Users 可读位置——若缓存键不含存在
      // 位图，第二次 wrap 直接命中缓存，Deny 永不补种，墙漏。
      const fx = await makeFixture("muta");
      try {
        // 先删掉预置的凭据目录（模拟「验证时还不存在」）
        await rm(fx.credDir, { recursive: true, force: true });
        await provisionFixture(fx);
        // wrap #1：目录不存在 → sync 跳过 Deny → 验证通过（缓存）
        const w1 = await fx.provider.wrap("echo first", policyOf(fx.workspace));
        const r1 = await execLines(w1.command);
        expect(r1.code, `stderr: ${r1.stderr}`).toBe(0);
        // 随后目录被创建（含敏感文件）
        await mkdir(fx.credDir, { recursive: true });
        await writeFile(fx.credFile, "FAKE-PRIVATE-KEY-DO-NOT-READ", "utf8");
        // wrap #2：存在位图变化 → 缓存失效 → 重新 sync（补种 Deny）→ 重新验证
        const w2 = await fx.provider.wrap(`type "${fx.credFile}"`, policyOf(fx.workspace));
        const r2 = await execLines(w2.command);
        expect(r2.code).not.toBe(0);
        expect(r2.stdout + r2.stderr).not.toContain("FAKE-PRIVATE-KEY-DO-NOT-READ");
        // 直接证据：目录 ACL 上的显式 Deny 已补种（icacls 对 deny-all 显示
        // 特殊权限 (N)=No Permissions，不含 "deny" 字样——CI 实证）
        const acl = await execLines(`icacls "${fx.credDir}"`);
        expect(acl.stdout).toContain(WIN_SANDBOX_ACCOUNT);
        expect(acl.stdout.toLowerCase()).toContain("(n)");
      } finally {
        await rm(path.dirname(fx.dataDir), { recursive: true, force: true }).catch(() => {});
      }
    },
    LONG
  );

  it(
    "变异验证 B：baseEnv 混入密钥变量 → 墙体验证必须拒绝（断言 14 命中）",
    async () => {
      const fx = await makeFixture("mutb");
      try {
        await provisionFixture(fx);
        const dirty = policyOf(fx.workspace, { VUA_TEST_SECRET_TOKEN: "should-not-enter-wall" });
        try {
          await fx.provider.wrap("echo x", dirty);
          expect.unreachable("密钥变量进墙未被拦截");
        } catch (err) {
          expect(err).toBeInstanceOf(SandboxRefusedError);
          expect((err as SandboxRefusedError).diagnosis).toContain("密钥变量可见");
        }
      } finally {
        await rm(path.dirname(fx.dataDir), { recursive: true, force: true }).catch(() => {});
      }
    },
    LONG
  );

  it(
    "allowlist 档代理未就绪 → fail-closed 拒绝（Windows 无 OS 网络墙兜底）",
    async () => {
      const noProxy = buildSandboxPolicy({
        writableRoots: [fixture.workspace],
        extraReadPaths: [],
        networkProfile: "allowlist" as const,
        proxyPort: 0,
        proxyEnabled: false,
      });
      await expect(fixture.provider.wrap("echo x", noProxy)).rejects.toThrow(SandboxRefusedError);
    },
    LONG
  );
});
