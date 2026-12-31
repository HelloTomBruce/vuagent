import { defineConfig, postcssIsolateStyles } from "vitepress";

// 站点部署在子路径（GitHub Pages /vuagent/）。实证：本版 VitePress（1.6.x）不会给
// head 里的 link[href] 自动拼 base，绝对路径图标链接必须显式带前缀，否则线上 404。
const base = "/vuagent/";

export default defineConfig({
  lang: "zh-CN",
  base,
  title: "Vuagent",
  description: "Vue 生态 Agent 运行时与操作层套件：业务快速嵌入、自定义工具/UI、协议解耦对接、工业级 Harness 服务端",
  head: [
    // Favicon（品牌规范见 logo/README.md）：SVG 现代浏览器优先，PNG 32px 回退，
    // /favicon.ico 兜底「按默认路径探测」的客户端（此前该文件缺失，整站图标 404）
    ["link", { rel: "icon", type: "image/svg+xml", href: `${base}logo/vuagent-favicon.svg` }],
    ["link", { rel: "icon", type: "image/png", sizes: "32x32", href: `${base}logo/favicon-32.png` }],
    ["link", { rel: "shortcut icon", href: `${base}favicon.ico` }],
  ],
  // i18n（docs Phase 1）：root = 中文（现状全量），en = /en/ 镜像（核心入口页英文 +
  // 未译页占位回退）。共享键（head/socialLinks/footer）留顶层，语言相关（nav/sidebar/
  // description）下沉到各 locale——VitePress 会把 locale themeConfig 与顶层合并。
  locales: {
    root: {
      label: "简体中文",
      lang: "zh-CN",
      themeConfig: {
        nav: [
          { text: "产品定位", link: "/guide/overview" },
          { text: "接入指南", link: "/guide/getting-started" },
          { text: "开放协议 (Protocol)", link: "/protocol/overview" },
          { text: "官方服务端 (Server)", link: "/server/overview" },
          { text: "组件库", link: "/components/" },
        ],
        sidebar: {
          "/guide/": [
            {
              text: "核心理念",
              items: [
                { text: "产品定位与架构理念", link: "/guide/overview" },
                { text: "可交互组件（L0–L3）", link: "/guide/interactive-components" },
                { text: "快速接入现有 Vue 项目", link: "/guide/getting-started" },
                { text: "10 分钟全栈联调（Server + HITL）", link: "/guide/fullstack-starter" },
                { text: "接入项目特有工具与自定义 UI", link: "/guide/custom-tools-and-ui" },
                { text: "自定义交互组件（interaction 契约）", link: "/guide/custom-interactive-components" },
                { text: "流式消费 Hooks（自建数据域）", link: "/guide/streaming-hooks" },
                { text: "能力下沉子包（stream-domain）", link: "/guide/capability-packages" },
                { text: "主题化与样式定制", link: "/guide/theming" },
                { text: "国际化（i18n）", link: "/guide/internationalization" },
                { text: "CLI 一条命令跑起来", link: "/guide/cli" },
                { text: "内置供应商与请求头规则", link: "/guide/providers" },
              ],
            },
          ],
          "/protocol/": [
            {
              text: "开放契约层",
              items: [
                { text: "协议总览与契约设计", link: "/protocol/overview" },
                { text: "18 个流式事件全集", link: "/protocol/events" },
                { text: "对接自定义后端 (Python/Go/Java)", link: "/protocol/custom-backend" },
                { text: "HITL 动作与审批回调", link: "/protocol/actions" },
              ],
            },
          ],
          "/server/": [
            {
              text: "官方 Harness Server",
              items: [
                { text: "服务端总体架构", link: "/server/overview" },
                { text: "模式体系：场景预设包", link: "/server/modes" },
                { text: "IM 通道：飞书大管家入口", link: "/server/im-channel" },
                { text: "执行枢纽与断线重连", link: "/server/execution-hub" },
                { text: "权限模型与 HITL 协程挂起", link: "/server/permissions-and-hitl" },
                { text: "Envoy：agent 派发任务的执行器（特使）", link: "/server/envoy" },
                { text: "Token 预算与上下文治理", link: "/server/context-management" },
                { text: "跨会话记忆", link: "/server/memory" },
                { text: "Agent 行为评测闭环", link: "/server/evals" },
                { text: "部署与生产运维", link: "/server/deployment" },
              ],
            },
          ],
          "/components/": [
            {
              text: "组件参考",
              items: [
                { text: "组件总览与分类", link: "/components/" },
                { text: "Agent-Ops 旗舰组件", link: "/components/agent-ops" },
                { text: "Chat 对话交互组件", link: "/components/chat" },
                { text: "基础与浮层组件", link: "/components/overlays" },
                { text: "表单与集成组件", link: "/components/forms" },
                { text: "反馈与图表可视化", link: "/components/charts" },
                { text: "Screens 与工作区块", link: "/components/screens" },
                { text: "动效与插画组件", link: "/components/effects" },
              ],
            },
          ],
        },
      },
    },
    en: {
      label: "English",
      lang: "en-US",
      description:
        "Agent runtime & ops toolkit for the Vue ecosystem: drop-in chat UI, custom tools/UI, a decoupled open protocol, and an industrial-grade harness server",
      themeConfig: {
        nav: [
          { text: "Overview", link: "/en/guide/overview" },
          { text: "Getting started", link: "/en/guide/getting-started" },
          { text: "Protocol", link: "/en/protocol/overview" },
          { text: "Server", link: "/en/server/overview" },
          { text: "Components", link: "/en/components/" },
        ],
        sidebar: {
          "/en/guide/": [
            {
              text: "Core concepts",
              items: [
                { text: "Positioning & architecture", link: "/en/guide/overview" },
                { text: "Interactive components (L0–L3)", link: "/en/guide/interactive-components" },
                { text: "Quick start for existing Vue projects", link: "/en/guide/getting-started" },
                { text: "Full-stack walkthrough (Server + HITL)", link: "/en/guide/fullstack-starter" },
                { text: "Custom tools & UI", link: "/en/guide/custom-tools-and-ui" },
                { text: "Custom interactive components", link: "/en/guide/custom-interactive-components" },
                { text: "Streaming hooks", link: "/en/guide/streaming-hooks" },
                { text: "Capability packages", link: "/en/guide/capability-packages" },
                { text: "Theming & styling", link: "/en/guide/theming" },
                { text: "Internationalization (i18n)", link: "/en/guide/internationalization" },
                { text: "CLI", link: "/en/guide/cli" },
                { text: "Built-in providers & header rules", link: "/en/guide/providers" },
              ],
            },
          ],
          "/en/protocol/": [
            {
              text: "Open contract layer",
              items: [
                { text: "Protocol overview & contract design", link: "/en/protocol/overview" },
                { text: "Streaming events (18 kinds)", link: "/en/protocol/events" },
                { text: "Custom backends (Python/Go/Java)", link: "/en/protocol/custom-backend" },
                { text: "HITL actions & approval callbacks", link: "/en/protocol/actions" },
              ],
            },
          ],
          "/en/server/": [
            {
              text: "Official Harness server",
              items: [
                { text: "Server architecture", link: "/en/server/overview" },
                { text: "Execution hub & reconnection", link: "/en/server/execution-hub" },
                { text: "Permission model & HITL suspension", link: "/en/server/permissions-and-hitl" },
                { text: "Envoy: headless mission executor", link: "/en/server/envoy" },
                { text: "Token budget & context governance", link: "/en/server/context-management" },
                { text: "Agent evals loop", link: "/en/server/evals" },
                { text: "Deployment & operations", link: "/en/server/deployment" },
              ],
            },
          ],
          "/en/components/": [
            {
              text: "Component reference",
              items: [
                { text: "Overview & categories", link: "/en/components/" },
                { text: "Agent-Ops flagship components", link: "/en/components/agent-ops" },
                { text: "Chat components", link: "/en/components/chat" },
                { text: "Base & overlay components", link: "/en/components/overlays" },
                { text: "Forms & integration components", link: "/en/components/forms" },
                { text: "Feedback & chart components", link: "/en/components/charts" },
                { text: "Screens & workspace blocks", link: "/en/components/screens" },
                { text: "Effects & illustration components", link: "/en/components/effects" },
              ],
            },
          ],
        },
      },
    },
  },
  vite: {
    server: {
      // 专用 dev 端口（避免默认 5173 与其他项目冲突）；strictPort：被占直接报错而非悄悄漂移
      port: 6970,
      strictPort: true,
    },
    css: {
      postcss: {
        plugins: [
          // 根因修复：VitePress 文档排版样式（.vp-doc h4/p/ol/code…，特异性 0,1,1）
          // 会泄漏进 markdown 页内直接渲染的组件，压过组件自身 BEM 样式（0,1,0），
          // 导致 VaApprovalCard 标题 h4 被加上 margin: 24px / font-size: 18px 等而错位。
          // 给 vp-doc.css 全部选择器追加 :not(:where(.vp-raw, .vp-raw *)) 豁免前缀，
          // 演示容器标注 .vp-raw 后，组件不再被文档排版污染（base.css 的 reset 保留，无害）。
          postcssIsolateStyles({ includeFiles: [/vp-doc\.css/] }),
        ],
      },
    },
  },
  themeConfig: {
    siteTitle: "Vuagent",
    // nav / sidebar 按语言分别在 locales.root / locales.en.themeConfig 中定义
    socialLinks: [
      { icon: "github", link: "https://github.com/HelloTomBruce/vuagent" },
    ],
    footer: {
      message: "Released under the MIT License.",
      copyright: "Copyright © 2024-present Vuagent Team",
    },
  },
});
