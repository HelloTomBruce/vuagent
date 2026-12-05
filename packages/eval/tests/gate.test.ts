import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { main } from "../src/cli.js";
import { EvalMockDriver } from "../tests/helpers/eval-mock-driver.js";

/**
 * 门禁链路端到端（$0，mock 驱动注入）：
 * 核心自证——「故意劣化提示词/断言后 --gate 必须拦下」（agent-evals-plan.md §4 P1 验收）。
 */
const cleanups: string[] = [];

afterEach(async () => {
  while (cleanups.length) {
    const dir = cleanups.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

async function makeTempRoot(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-eval-gate-"));
  cleanups.push(dir);
  return dir;
}

const SUITE_YAML = (id: string, contains: string) => `
id: gatesuite
model:
  profileRef: env
scenarios:
  - id: ${id}
    layer: e2e
    title: 门禁自证
    prompt: "读文件即可"
    budget: { maxSteps: 5, turnTimeoutMs: 30000, maxRunTokens: 20000 }
    approvals: auto
    scorers:
      - type: assertion
        assert:
          - { type: fileContains, path: note.txt, contains: "${contains}" }
`;

async function setup(root: string, id: string, contains: string) {
  const fixtureDir = path.join(root, "fixtures", id);
  await fs.mkdir(fixtureDir, { recursive: true });
  await fs.writeFile(path.join(fixtureDir, "note.txt"), "hello eval", "utf-8");
  const suitePath = path.join(root, "suite.yaml");
  await fs.writeFile(suitePath, SUITE_YAML(id, contains), "utf-8");
  return { suitePath };
}

const DRIVER = () => new EvalMockDriver([[{ type: "text", text: "完成" }]]);
const ARGS = (root: string, extra: string[] = []) => [
  "--suite",
  path.join(root, "suite.yaml"),
  "--fixtures-root",
  root,
  "--runs-dir",
  path.join(root, "runs"),
  "--baselines-dir",
  path.join(root, "baselines"),
  ...extra,
];

describe("评测门禁链路（--save-baseline / --gate / --update-baseline）", () => {
  it("保存基线 → 复跑 gate 通过 → 故意劣化后 gate 拦下（退出码 1）", async () => {
    const root = await makeTempRoot();
    const id = "gate-case";
    const { suitePath } = await setup(root, id, "hello");

    // 1) 首跑保存基线
    const save = await main(ARGS(root, ["--save-baseline"]), { modelDriver: DRIVER() });
    expect(save).toBe(0);
    const baselinePath = path.join(root, "baselines", "gatesuite.json");
    await fs.access(baselinePath); // 基线落盘

    // 2) 复跑（行为不变）→ gate 通过
    const pass = await main(ARGS(root, ["--gate"]), { modelDriver: DRIVER() });
    expect(pass).toBe(0);

    // 3) 故意劣化（断言必挂）→ gate 必须拦下
    await fs.writeFile(suitePath, SUITE_YAML(id, "不存在的内容"), "utf-8");
    const blocked = await main(ARGS(root, ["--gate"]), { modelDriver: DRIVER() });
    expect(blocked).toBe(1);
  });

  it("--update-baseline：劣化被记录为新基线（变更走 PR diff 评审），复跑 gate 通过", async () => {
    const root = await makeTempRoot();
    const id = "update-case";
    const { suitePath } = await setup(root, id, "hello");
    const baselinePath = path.join(root, "baselines", "gatesuite.json");

    await main(ARGS(root, ["--save-baseline"]), { modelDriver: DRIVER() });
    const before = JSON.parse(await fs.readFile(baselinePath, "utf-8"));
    expect(before.scenarios[0].pass).toBe(true);

    // 劣化 + update：场景仍 fail（退出码 1）但基线被更新为劣化态
    await fs.writeFile(suitePath, SUITE_YAML(id, "不存在的内容"), "utf-8");
    const updated = await main(ARGS(root, ["--gate", "--update-baseline"]), {
      modelDriver: DRIVER(),
    });
    expect(updated).toBe(1);
    const after = JSON.parse(await fs.readFile(baselinePath, "utf-8"));
    expect(after.scenarios[0].pass).toBe(false);

    // 新基线下复跑 gate：门禁本身无违规，但套件仍 fail（劣化断言未恢复）→ 退出码 1——
    // update 只是换锚点，不是掩盖失败；把断言改回来才回 0
    const rerun = await main(ARGS(root, ["--gate"]), { modelDriver: DRIVER() });
    expect(rerun).toBe(1);
  });

  it("--filter 部分跑 + gate：缺席场景跳过对比，不误判", async () => {
    const root = await makeTempRoot();
    await setup(root, "only-this", "hello");
    await main(ARGS(root, ["--save-baseline"]), { modelDriver: DRIVER() });
    const code = await main(ARGS(root, ["--gate", "--filter", "only-this"]), {
      modelDriver: DRIVER(),
    });
    expect(code).toBe(0);
  });

  it("--gate 无基线锚点 → 拒绝；--save-baseline + --filter 互斥拒绝", async () => {
    const root = await makeTempRoot();
    await setup(root, "no-baseline", "hello");
    const noBaseline = await main(ARGS(root, ["--gate"]), { modelDriver: DRIVER() });
    expect(noBaseline).toBe(1);

    const filteredSave = await main(ARGS(root, ["--save-baseline", "--filter", "no-baseline"]), {
      modelDriver: DRIVER(),
    });
    expect(filteredSave).toBe(1);
  });

  it("--from-failure --gate 无基线 → pre-flight 快速拒绝（不白跑场景）", async () => {
    const root = await makeTempRoot();
    const id = "gate-from-failure";
    // 脚手架 + 填写成可跑场景（但不保存基线）
    const init = await main(
      ["--init-failure", id, "--evals-root", path.join(root, "evals"), "--runs-dir", path.join(root, "runs")],
      {}
    );
    expect(init).toBe(0);
    const fixtureDir = path.join(root, "fixtures", id);
    await fs.mkdir(fixtureDir, { recursive: true });
    await fs.writeFile(path.join(fixtureDir, "note.txt"), "hello", "utf-8");
    await fs.writeFile(
      path.join(root, "evals", "failures", id, "scenario.yaml"),
      `
id: failure-${id}
model:
  profileRef: env
scenarios:
  - id: ${id}
    layer: e2e
    title: "pre-flight 拦截"
    prompt: "读文件即可"
    budget: { maxSteps: 5, turnTimeoutMs: 30000, maxRunTokens: 20000 }
    approvals: auto
    scorers:
      - type: assertion
        assert:
          - { type: fileContains, path: note.txt, contains: "hello" }
`,
      "utf-8"
    );

    // 缺基线的 failure-<id> 锚点：--gate 在开跑前就拒绝（exit 1），
    // 真实路径下这避免「付费跑完全套才发现没有对比锚点」
    const code = await main(
      [
        "--from-failure",
        id,
        "--gate",
        "--evals-root",
        path.join(root, "evals"),
        "--fixtures-root",
        root,
        "--runs-dir",
        path.join(root, "runs"),
        "--baselines-dir",
        path.join(root, "baselines"),
      ],
      { modelDriver: DRIVER() }
    );
    expect(code).toBe(1);
  });

  it("指纹不符（跨档位）→ 门禁拒绝，不静默放行", async () => {
    const root = await makeTempRoot();
    await setup(root, "fingerprint", "hello");
    await main(ARGS(root, ["--save-baseline"]), { modelDriver: DRIVER() });

    // 篡改基线指纹模拟「换模型后拿旧基线跑门禁」
    const baselinePath = path.join(root, "baselines", "gatesuite.json");
    const baseline = JSON.parse(await fs.readFile(baselinePath, "utf-8"));
    baseline.modelProfile.fingerprint = "deadbeefdeadbeef";
    await fs.writeFile(baselinePath, JSON.stringify(baseline), "utf-8");

    const code = await main(ARGS(root, ["--gate"]), { modelDriver: DRIVER() });
    expect(code).toBe(1);
  });
});

describe("失败案例入库链路（--init-failure / --from-failure）", () => {
  it("脚手架 → 填写 → 复跑通过；重复 init 拒绝覆盖", async () => {
    const root = await makeTempRoot();
    const id = "flaky-deploy";

    // 1) init：README（脱敏 checklist）+ scenario.yaml（TODO 占位）落盘
    //    --evals-root 是 evals 资产目录本身（failures 落在其下）
    const init = await main(
      ["--init-failure", id, "--evals-root", path.join(root, "evals"), "--runs-dir", path.join(root, "runs")],
      {}
    );
    expect(init).toBe(0);
    const failureDir = path.join(root, "evals", "failures", id);
    const readme = await fs.readFile(path.join(failureDir, "README.md"), "utf-8");
    expect(readme).toContain("脱敏 checklist");
    const scenarioYamlPath = path.join(failureDir, "scenario.yaml");
    const scaffoldYaml = await fs.readFile(scenarioYamlPath, "utf-8");
    expect(scaffoldYaml).toContain("TODO");

    // 2) 重复 init：拒绝（防覆盖人工填写）
    const reinit = await main(
      ["--init-failure", id, "--evals-root", path.join(root, "evals"), "--runs-dir", path.join(root, "runs")],
      {}
    );
    expect(reinit).toBe(1);

    // 3) 填写（脱敏后的复现场景 + 夹具）→ --from-failure 复跑通过
    const fixtureDir = path.join(root, "fixtures", id);
    await fs.mkdir(fixtureDir, { recursive: true });
    await fs.writeFile(path.join(fixtureDir, "deploy.log"), "rollback done", "utf-8");
    await fs.writeFile(
      scenarioYamlPath,
      `
id: failure-${id}
model:
  profileRef: env
scenarios:
  - id: ${id}
    layer: e2e
    title: "回滚后服务应恢复健康"
    prompt: "检查 deploy.log 并确认回滚完成"
    budget: { maxSteps: 5, turnTimeoutMs: 30000, maxRunTokens: 20000 }
    approvals: auto
    scorers:
      - type: assertion
        assert:
          - { type: fileContains, path: deploy.log, contains: "rollback done" }
`,
      "utf-8"
    );
    const rerun = await main(
      [
        "--from-failure",
        id,
        "--evals-root",
        path.join(root, "evals"),
        "--fixtures-root",
        root,
        "--runs-dir",
        path.join(root, "runs"),
      ],
      { modelDriver: DRIVER() }
    );
    expect(rerun).toBe(0);
  });

  it("--from-failure 不存在的 id → 明确报错退出", async () => {
    const root = await makeTempRoot();
    const code = await main(
      [
        "--from-failure",
        "no-such-case",
        "--evals-root",
        path.join(root, "evals"),
        "--runs-dir",
        path.join(root, "runs"),
      ],
      {}
    );
    expect(code).toBe(1);
  });
});
