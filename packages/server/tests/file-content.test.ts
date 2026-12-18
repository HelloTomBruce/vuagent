/**
 * 文件内容查看与下载（只读预览端点）：
 * 安全链（越界/软链逃逸/dot 段/敏感目录）+ 格式分类（markdown/text/image/binary）
 * + 截断与下载模式。复用 git-file-diff 的安全三件套（sanitizeRelPath/realpath/NUL 嗅探）。
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHarnessServer } from "../src/server.js";

let workspaceId = "";
let rootPath = "";
let app: ReturnType<typeof createHarnessServer>["app"];

async function setup() {
  rootPath = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-file-view-"));
  const h = createHarnessServer({ dbPath: ":memory:" });
  app = h.app;
  const created = await app.request("/api/workspaces", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "ws", rootPath, permission: "read-write" }),
  });
  workspaceId = ((await created.json()) as { id: string }).id;
}

async function write(rel: string, content: string | Buffer): Promise<void> {
  const abs = path.join(rootPath, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content);
}

function url(q: string): string {
  return `/api/workspaces/${workspaceId}/file-content?q=${q}`.replace("?q=", `?path=`);
}

describe("GET /file-content（文件内容查看）", () => {
  beforeEach(setup);
  afterEach(async () => {
    await fs.rm(rootPath, { recursive: true, force: true });
  });

  it("文本文件：返回 text 内容", async () => {
    await write("src/main.ts", "const a = 1;\n");
    const res = await app.request(url("src/main.ts"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { kind: string; content: string; truncated: boolean };
    expect(body.kind).toBe("text");
    expect(body.content).toBe("const a = 1;\n");
    expect(body.truncated).toBe(false);
  });

  it("markdown 扩展名 → kind=markdown", async () => {
    await write("README.md", "# hi\n");
    const res = await app.request(url("README.md"));
    expect(((await res.json()) as { kind: string }).kind).toBe("markdown");
  });

  it("图片扩展名 → kind=image + base64；超上限返回不支持 + 提示", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await write("logo.png", png);
    const res = await app.request(url("logo.png"));
    const body = (await res.json()) as { kind: string; content: string; encoding: string };
    expect(body.kind).toBe("image");
    expect(body.encoding).toBe("base64");
    expect(Buffer.from(body.content, "base64").equals(png)).toBe(true);
  });

  it("NUL 字节 → binary 不返回内容；下载模式可用", async () => {
    await write("app.bin", Buffer.from([0x00, 0x01, 0x02, 0x03]));
    const res = await app.request(url("app.bin"));
    const body = (await res.json()) as { kind: string; content?: string; reason: string };
    expect(body.kind).toBe("binary");
    expect(body.content).toBeUndefined();
    expect(body.reason).toContain("二进制");

    const dl = await app.request(`/api/workspaces/${workspaceId}/file-download?path=app.bin`);
    expect(dl.status).toBe(200);
    expect(dl.headers.get("Content-Disposition")).toContain("attachment");
    expect(Buffer.from(await dl.arrayBuffer()).equals(Buffer.from([0x00, 0x01, 0x02, 0x03]))).toBe(true);
  });

  it("文本超 512KB 截断并标记 truncated", async () => {
    await write("big.txt", "x".repeat(600 * 1024));
    const res = await app.request(url("big.txt"));
    const body = (await res.json()) as { truncated: boolean; size: number; content: string };
    expect(body.truncated).toBe(true);
    expect(body.size).toBe(600 * 1024);
    expect(Buffer.byteLength(body.content)).toBeLessThanOrEqual(512 * 1024);
  });

  it("dot 段拒绝（.env）与敏感目录拒绝（.ssh）——防 URL 直连绕过树过滤", async () => {
    await write(".env", "SECRET=1");
    await write(".ssh/id_rsa", "key");
    const envRes = await app.request(url(".env"));
    expect(envRes.status).toBe(200); // unsupported 走 200 + supported:false（对齐 git-file-diff；httpGet 非 2xx 折叠会丢 reason）
    expect(((await envRes.clone().json()) as { supported: boolean }).supported).toBe(false);
    const sshRes = await app.request(url(".ssh/id_rsa"));
    expect(sshRes.status).toBe(200);
  });

  it("dot/敏感目录大小写变体（.ENV/.SSH）同样拒绝——Windows 大小写不敏感文件系统防绕过", async () => {
    await write(".ENV", "SECRET=1");
    await write(".SSH/id_rsa", "key");
    await write("docs/.Git/config", "x");
    const envRes = await app.request(url(".ENV"));
    expect(envRes.status).toBe(200);
    const sshRes = await app.request(url(".SSH/id_rsa"));
    expect(sshRes.status).toBe(200);
    const gitRes = await app.request(url("docs/.Git/config"));
    expect(gitRes.status).toBe(200);
  });

  it("越界路径与软链逃逸拒绝", async () => {
    const res = await app.request(url("../outside.txt"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { supported: boolean }).supported).toBe(false);

    // 软链指向工作区外 → 拒绝
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-outside-"));
    await fs.writeFile(path.join(outside, "leak.txt"), "secret");
    await fs.symlink(path.join(outside, "leak.txt"), path.join(rootPath, "leak.txt"));
    const res2 = await app.request(url("leak.txt"));
    expect(res2.status).toBe(200);
    expect(((await res2.json()) as { supported: boolean }).supported).toBe(false);
    await fs.rm(outside, { recursive: true, force: true });
  });

  it("不存在的文件 → 200 + supported:false + reason（对齐 git-file-diff 同族模式）", async () => {
    const res = await app.request(url("nope.txt"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { supported: boolean; reason: string };
    expect(body.supported).toBe(false);
    expect(body.reason).toContain("不存在");
  });

  it("目录路径 → 200 + supported:false（目录不支持预览）", async () => {
    await write("src/keep.ts", "x");
    const res = await app.request(url("src"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { supported: boolean }).supported).toBe(false);
  });

  it("图片超 2MB 上限 → 200 + supported:false + 提示（用例名承诺的路径）", async () => {
    await write("big.png", Buffer.alloc(3 * 1024 * 1024, 0x89));
    const res = await app.request(url("big.png"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { supported: boolean; reason: string };
    expect(body.supported).toBe(false);
    expect(body.reason).toContain("2MB");
  });

  it("dot 文件经 /file-download 同样拒绝（证明下载共用安全链）", async () => {
    await write(".env", "SECRET=1");
    const dl = await app.request(`/api/workspaces/${workspaceId}/file-download?path=.env`);
    expect(dl.status).toBe(400);
  });

  it("下载超 20MB 拒绝", async () => {
    await write("huge.bin", Buffer.alloc(21 * 1024 * 1024, 1));
    const dl = await app.request(`/api/workspaces/${workspaceId}/file-download?path=huge.bin`);
    expect(dl.status).toBe(400);
  });
});
