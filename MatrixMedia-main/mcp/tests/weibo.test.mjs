import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFakeBin } from "./fake-bin.mjs";
import { handlePublishVideo, publishVideoTool } from "../dist/tools/publish.js";
import { listAccountsTool } from "../dist/tools/accounts.js";
import { listHistoryTool } from "../dist/tools/history.js";

const input = { platform: "wb", phone: "test", file: "/test.mp4", title: "测试视频标题", weiboVideoType: "original" };

test("微博工具枚举与不支持参数的前置拒绝", async () => {
  for (const tool of [publishVideoTool, listAccountsTool, listHistoryTool]) {
    assert.ok(tool.inputSchema.properties.platform.enum.includes("wb"));
  }
  for (const extra of [
    { weiboVideoType: undefined }, { weiboVideoType: "guess" }, { draft: true },
    { publishAt: "2099-01-01 12:00:00" }, { preferNativeSchedule: true },
    { cover: "/x.jpg" }, { horizontalCover: "/x.jpg" }, { title: "长".repeat(31) },
  ]) await assert.rejects(handlePublishVideo({ ...input, ...extra }), /微博/);
});

test("微博类型和核验回执穿透真实 MCP→CLI 适配层（CLI 为离线假程序）", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mm-weibo-test-"));
  const previous = process.env.MATRIXMEDIA_BIN;
  try {
    const argvFile = path.join(dir, "args.json");
    const bin = await createFakeBin(dir, "weibo-fake", `
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({ resultStatus: "success", publishVerified: true, message: "管理列表已核验" }));
`);
    process.env.MATRIXMEDIA_BIN = bin;
    const result = JSON.parse(await handlePublishVideo(input));
    assert.equal(result.publishVerified, true);
    const argv = JSON.parse(await readFile(argvFile, "utf8"));
    assert.equal(argv[argv.indexOf("--weibo-video-type") + 1], "original");
    assert.equal(argv[argv.indexOf("-p") + 1], "wb");
    assert.ok(!argv.includes("--draft"));
  } finally {
    if (previous === undefined) delete process.env.MATRIXMEDIA_BIN;
    else process.env.MATRIXMEDIA_BIN = previous;
    assert.equal(path.dirname(dir), tmpdir());
    assert.ok(path.basename(dir).startsWith("mm-weibo-test-"));
    await rm(dir, { recursive: true, force: true });
  }
});
