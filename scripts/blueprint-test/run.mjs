import { spawn } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cases = [
  "bio-wuling-1.7-ultimate-multi-base",
  "wuling-1.7-ultimate-multi-base",
  "bio-wuling-rebuilding-depot-soak",
];
const { values } = parseArgs({
  options: {
    case: { type: "string" },
    file: { type: "string" },
    line: { type: "string" },
    "simulation-minutes": { type: "string" },
    "wall-minutes": { type: "string" },
    "run-directory": { type: "string" },
    help: { type: "boolean" },
  },
});

if (values.help) {
  console.log([
    "npm run test:blueprint:case -- --file <蓝图测试文件> [--line <用例行号>]",
    "npm run test:blueprint:soak -- [--case <id>] (--simulation-minutes <分钟> | --wall-minutes <分钟>)",
    `用例：${cases.join(", ")}；默认 ${cases[0]}。`,
    "模拟时长从第 0 分钟算起，最少 130 分钟。真实时长从装载场景并完成开局补仓后算起。",
    "结果保存在 .temp/blueprint-soak/runs。使用 --run-directory <目录> 时也将终端输出写入该目录。",
  ].join("\n"));
  process.exit(0);
}

function resolveSelection() {
  const simulationMinutes = values["simulation-minutes"];
  const wallMinutes = values["wall-minutes"];
  if (values.file !== undefined) {
    if (values.case !== undefined || simulationMinutes !== undefined || wallMinutes !== undefined) {
      throw new Error("Use --file for a standard single test, or --case with a soak duration.");
    }
    const file = realpathSync(resolve(root, values.file));
    const relativeFile = relative(root, file).replaceAll("\\", "/");
    const project = /^src\/tests\/simulation\/(blueprint(?:-slow)?)\/.+\.test\.tsx?$/.exec(relativeFile)?.[1];
    if (project === undefined || !statSync(file).isFile()) {
      throw new Error("Select a test file in src/tests/simulation/blueprint or blueprint-slow.");
    }
    if (values.line !== undefined && (!/^[1-9][0-9]*$/.test(values.line) || !Number.isSafeInteger(Number(values.line)))) {
      throw new Error("--line must be a positive test source line number.");
    }
    const fileFilter = values.line === undefined ? relativeFile : `${relativeFile}:${values.line}`;
    return { file, args: ["--project", project, fileFilter] };
  }

  if (values.line !== undefined) throw new Error("--line requires --file.");
  const scenario = values.case ?? cases[0];
  if (!cases.includes(scenario)) throw new Error(`Unknown blueprint soak case: ${scenario}.`);
  if ((simulationMinutes === undefined) === (wallMinutes === undefined)) {
    throw new Error("Provide exactly one of --simulation-minutes and --wall-minutes.");
  }
  const clock = simulationMinutes === undefined ? "wall" : "simulation";
  const minutes = Number(simulationMinutes ?? wallMinutes);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > Number.MAX_SAFE_INTEGER / 60_000
    || (clock === "simulation" && (!Number.isSafeInteger(minutes) || minutes < 130))) {
    throw new Error(`Invalid ${clock} duration in minutes: ${minutes}.`);
  }
  const relativeFile = `src/tests/simulation/blueprint-slow/${scenario}.test.ts`;
  return {
    file: realpathSync(resolve(root, relativeFile)),
    args: ["--project", "blueprint-slow", relativeFile, "--testNamePattern", "\\[factorio-dense\\]"],
    soak: `${clock}:${minutes}`,
  };
}

const runsRoot = join(root, ".temp", "blueprint-soak", "runs");
const captureOutput = values["run-directory"] !== undefined;
if (!captureOutput) mkdirSync(runsRoot, { recursive: true });
const runDirectory = captureOutput ? resolve(values["run-directory"]) : mkdtempSync(join(runsRoot, "node-"));
const reportPath = join(runDirectory, "vitest.json");
const collectedPath = join(runDirectory, "collected-tests.json");
let log;
if (captureOutput) {
  mkdirSync(runDirectory, { recursive: true });
  log = openSync(join(runDirectory, "vitest.log"), "wx");
} else {
  console.log(`[blueprint-soak] ${runDirectory}`);
}

async function runVitest(args, env) {
  const child = spawn(process.execPath, [
    "node_modules/vitest/vitest.mjs",
    ...args,
    ...(captureOutput ? ["--no-color"] : []),
  ], {
    cwd: root,
    env,
    stdio: log === undefined ? "inherit" : ["ignore", log, log],
    windowsHide: true,
  });
  const forwardInterrupt = () => child.kill("SIGINT");
  const forwardTermination = () => child.kill("SIGTERM");
  process.once("SIGINT", forwardInterrupt);
  process.once("SIGTERM", forwardTermination);
  try {
    return await new Promise((complete, fail) => {
      child.once("error", fail);
      child.once("close", (code) => complete(code ?? 1));
    });
  } finally {
    process.off("SIGINT", forwardInterrupt);
    process.off("SIGTERM", forwardTermination);
  }
}

try {
  const selection = resolveSelection();
  const env = { ...process.env, BLUEPRINT_TEST_NODE: "1" };
  delete env.REGIONAL_BLUEPRINT_SOAK;
  if (selection.soak !== undefined) env.REGIONAL_BLUEPRINT_SOAK = selection.soak;

  const testArgs = [...selection.args, "--maxWorkers", "1"];
  // 运行收集才能展开 describe.each，并按当前环境判断 skipIf。
  const collectCode = await runVitest([
    "list", ...testArgs, "--no-static-parse", "--includeTaskLocation", "--json", collectedPath,
  ], env);
  if (collectCode !== 0) throw new Error(`Vitest collection failed with exit code ${collectCode}.`);
  const collected = JSON.parse(readFileSync(collectedPath, "utf8"));
  if (collected.length !== 1 || realpathSync(collected[0].file) !== selection.file) {
    throw new Error(`Expected exactly one runnable test in the selected file; found ${collected.length}. See ${collectedPath}.`);
  }
  process.exitCode = await runVitest([
    "run", ...testArgs,
    "--disableConsoleIntercept",
    "--reporter", "default",
    "--reporter", "json",
    "--outputFile.json", reportPath,
  ], env);
  if (process.exitCode === 0) {
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    if (report.numPassedTests !== 1 || report.numFailedTests !== 0) {
      throw new Error("The selected blueprint run must execute and pass exactly one test.");
    }
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (log === undefined) console.error(message);
  else writeFileSync(log, `${message}\n`);
  process.exitCode = 1;
} finally {
  if (log !== undefined) closeSync(log);
  writeFileSync(join(runDirectory, "exit-code.txt"), `${process.exitCode}\n`);
}
