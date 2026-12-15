"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const archive = path.resolve(process.argv[2] || path.join(root, "build/win-unpacked/resources/app.asar"));
if (!fs.existsSync(archive)) throw new Error(`请先打包，找不到 ${archive}`);
const output = path.resolve(process.argv[3] || path.join(root, "test/.cache/packaged-ui"));
fs.mkdirSync(output, { recursive: true });
const env = { ...process.env, NODE_ENV: "development" };
delete env.ELECTRON_RUN_AS_NODE;
const stdout = fs.openSync(path.join(output, "stdout.log"), "w");
const stderr = fs.openSync(path.join(output, "stderr.log"), "w");
let result;
try {
  result = spawnSync(require("electron"), [
    path.join(__dirname, "smoke-packaged-ui.cjs"),
    archive,
    output,
  ], { env, stdio: ["ignore", stdout, stderr], timeout: 60000 });
} finally {
  fs.closeSync(stdout);
  fs.closeSync(stderr);
}
const reportPath = path.join(output, "report.json");
// 不允许把旧报告当成本轮成功结果。
if (result.error || result.status !== 0) {
  console.error(result.error || fs.readFileSync(path.join(output, "stderr.log"), "utf8"));
  process.exitCode = 1;
} else {
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  if (!report.ok) process.exitCode = 1;
  console.log(JSON.stringify(report, null, 2));
}
