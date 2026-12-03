import { register } from "tsx/esm/api";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const options = { engineKind: "factorio-dense" };
let plan = "src/scripts/eda/examples/pyrrolite-nugget.json";
const numbers = { "--local-evaluations": "localEvaluations", "--width": "width", "--height": "height", "--attempts": "attempts", "--seconds": "seconds", "--start-variant": "startVariant", "--candidate-seconds": "candidateSeconds", "--verification-seconds": "verificationSeconds" };
for (let index = 0; index < args.length; index += 2) {
  const key = args[index], value = args[index + 1];
  if (key === "--help") {
    console.log("npm run eda:batch -- --plan <配置.json> (--attempts X | --seconds X) [--strategy compact|baseline] [--seed search-seed.json] [--profile 参数.json] [--local-evaluations X] [--width W --height H] [--engine factorio-dense] [--start-variant N] [--candidate-seconds X] [--verification-seconds X]；固定 Dense 2 tick/秒");
    process.exit(0);
  }
  if (value === undefined) throw new Error(`缺少参数值：${key}`);
  if (key === "--plan") plan = value;
  else if (key === "--strategy") {
    if (!["compact", "baseline"].includes(value)) throw new Error("strategy 必须为 compact 或 baseline。");
    options.strategy = value;
  }
  else if (key === "--seed") options.seed = JSON.parse(readFileSync(value, "utf8"));
  else if (key === "--profile") {
    const input = JSON.parse(readFileSync(value, "utf8"));
    options.profile = input.profile ?? input;
  }
  else if (key === "--engine") {
    if (value !== "factorio-dense") throw new Error("EDA 测试固定使用 factorio-dense 引擎、2 tick/秒。");
    options.engineKind = value;
  } else if (key in numbers) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < (key === "--start-variant" ? 0 : Number.MIN_VALUE)
      || (["--attempts", "--start-variant"].includes(key) && !Number.isInteger(number))) throw new Error(`无效参数：${key}`);
    options[numbers[key]] = number;
  } else throw new Error(`未知参数：${key}`);
}
if (options.attempts !== undefined && options.seconds !== undefined) throw new Error("attempts 与 seconds 二选一。");
if (options.attempts === undefined && options.seconds === undefined) options.attempts = 1;
// 2026-10-17：eda 专指显式启动的有界面浏览器回归；原 Node 批量规划保留独立入口。
register({ tsconfig: new URL("../../tsconfig.app.json", import.meta.url).pathname });
try {
  const { runBatchCommand } = await import("./eda/batch-command.ts");
  await runBatchCommand(plan, options, process.env.EDA_REPORT_PATH);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

// AI-REMOVED 2026-10-25:
// Reason: 批量规划直接调用共享命令实现，不再通过 Vitest 子进程传递参数。
// Trigger: 批处理入口迁移到独立 CLI，避免将实验工具作为测试项目执行。
// Evidence: 当前入口注册 tsx 并调用 runBatchCommand，Vitest eda-batch 项目已归档。
// Replacement: src/scripts/eda/batch-command.ts。
// Risk: Low；命令仍写入相同报告目录，但不再运行旧测试断言。Human Review: Required
//
// Original code:
// import { spawn } from "node:child_process";
// const child = spawn(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--project", "eda-batch"], {
//   stdio: "inherit", env: { ...process.env, EDA_PLAN: plan, EDA_RUN_OPTIONS: JSON.stringify(options) },
// });
// for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => child.kill(signal));
// child.once("error", (error) => { console.error(error); process.exitCode = 1; });
// child.once("exit", (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
