import { main } from "../src/cli.js";

// 薄壳：真实模型路径（OPENAI_API_KEY / OPENAI_BASE_URL / DEFAULT_MODEL env 兜底档案）。
// 凭证缺失时 server 的 hasApiKey 判定会让 runner 启动即失败——评测必须真模型，不落演示分支。
const code = await main(process.argv.slice(2));
process.exit(code);
