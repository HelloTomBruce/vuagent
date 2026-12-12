#!/usr/bin/env node
/**
 * 文档站构建卡口（`pnpm docs:build` 的实际入口）。
 *
 * 背景：VitePress 在「rendering pages」阶段捕获组件渲染异常后**只打印不失败**，
 * 进程仍 exit 0。2026-12 首页 landing 组件把取词函数当对象用，导致整页文案空、
 * 8 处 SSR TypeError，而 ci.yml / pages.yml 里的 `pnpm docs:build` 一路绿灯。
 * 本脚本包一层构建：输出里出现渲染期异常即非零退出，把「构建通过但页面是空的」
 * 变成红灯。
 *
 * 判定口径只认**明确的异常行**（行首 TypeError/ReferenceError/RangeError、
 * VitePress 的 "Error during build"、以及 undefined 属性访问的报错文案），
 * 不匹配普通日志，避免误伤。
 *
 * 用法：node scripts/build-docs.mjs（即 pnpm docs:build）
 */
import { spawn } from "node:child_process";

const PATTERNS = [
  /^TypeError:/m,
  /^ReferenceError:/m,
  /^RangeError:/m,
  /\bError during build\b/,
  /Cannot read propert(?:y|ies) of (?:undefined|null)/,
];

const child = spawn("pnpm", ["--filter", "@vuagent/docs", "build"], {
  stdio: ["inherit", "pipe", "pipe"],
  // Windows 下 pnpm 是 .cmd 垫片，需要 shell 才能解析；类 Unix 保持直接执行
  shell: process.platform === "win32",
});

let log = "";
for (const stream of [child.stdout, child.stderr]) {
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    log += chunk;
    process.stdout.write(chunk);
  });
}

child.on("close", (code) => {
  if (code !== 0) {
    console.error(`\n[docs:check] VitePress 构建失败（exit ${code}）`);
    process.exit(code ?? 1);
  }
  const hits = PATTERNS.map((re) => log.match(re)).filter(Boolean);
  if (hits.length > 0) {
    console.error(
      "\n[docs:check] 构建期间出现渲染期异常（VitePress 会吞掉并以 exit 0 收场），" +
        "这些页面可能已渲染为空或不完整：\n" +
        hits.map((m) => `  - ${m[0].split("\n")[0]}`).join("\n") +
        "\n修复后再提交：构建绿不等于页面有内容。"
    );
    process.exit(1);
  }
  console.log("\n[docs:check] 构建通过：无渲染期异常");
});
