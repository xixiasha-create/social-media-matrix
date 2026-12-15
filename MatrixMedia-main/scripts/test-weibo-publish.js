"use strict";

require("./lib/register-test-modules");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const {
  WEIBO_CONFIG, WEIBO_VIDEO_TYPES, validateWeiboPublish, buildWeiboBody, findNewWeiboVideo,
} = require("../src/shared/weiboPublish.js");
const { parsePublishArgs, parsePublishRequest, parseMultiPublishRequest } = require("../src/main/cli/parsePublishArgs.js");
const { parseAccountsArgs } = require("../src/main/cli/parseAccountsArgs.js");
const { parseHistoryArgs } = require("../src/main/cli/parseHistoryArgs.js");
const { resolvePublishPlatform, getVideoPublishPlatformList } = require("../src/shared/publishPlatforms.js");
const { evaluateLoginCookies } = require("../src/shared/loginState.js");
const { isPlatformLoginUrl } = require("../src/shared/platformPageState.js");
const { getPublishAttemptLimit } = require("../src/shared/xhsPublishPolicy.js");
const { resolvePublishCompletion } = require("../src/shared/publishResult.js");
const {
  createWeiboPublisher, readWeiboUploadStateDom, readWeiboListDom, WB_UPLOAD_SELECTOR,
} = require("../src/main/services/upLoad/wb.js");

const input = { platform: "wb", file: __filename, phone: "test-account", title: "测试视频标题", weiboVideoType: "original" };
const parsed = () => parsePublishRequest(input).value;
const row = { text: "测试视频标题 http://t.cn/Test1", date: "2026-12-15", cover: "cover1" };

function contracts() {
  for (const alias of ["wb", "weibo", "微博"]) {
    assert.equal(resolvePublishPlatform(alias), "微博");
    assert.equal(parsePublishRequest({ ...input, platform: alias }).ok, true);
    assert.equal(parseAccountsArgs(["-p", alias]).value.platform, "微博");
    assert.equal(parseHistoryArgs(["-p", alias]).value.platform, "微博");
  }
  assert.deepEqual(require("../src/main/config/ptConfig.js").default.微博, WEIBO_CONFIG);
  assert.deepEqual(require("../src/renderer/utils/configUrl.js").default.微博, WEIBO_CONFIG);
  assert.equal(getVideoPublishPlatformList().find((p) => p.code === "wb").automated, false);
  assert.equal(parsed().publishOptions.weiboVideoType, "original");
  const direct = parsePublishArgs(["-p", "wb", "--phone", "test", "-f", __filename, "-t", "测试", "--weibo-video-type", "remix"]);
  assert.equal(direct.value.publishOptions.weiboVideoType, "remix");
  assert.equal(parsePublishRequest({ ...input, weiboVideoType: undefined }).ok, false);
  for (const change of [
    { draft: true }, { publishAt: "2099-01-01 12:00:00" }, { preferNativeSchedule: true },
    { draft: "true" },
    { cover: "a.jpg" }, { horizontalCover: "a.jpg" }, { title: "长".repeat(31) },
    { weiboVideoType: "guess" }, { creativeStatement: "marketing" }, { creativeStatement: "unknown" },
    { creativeStatement: "repost" },
  ]) assert.equal(parsePublishRequest({ ...input, ...change }).ok, false, JSON.stringify(change));
  assert.equal(parsePublishRequest({ ...input, creativeStatement: "内容由AI生成" }).value.creativeStatement, "ai_generated");
  assert.equal(parsePublishArgs(["-p", "wb", "--phone", "t", "--dir", ".", "--config", "a.xlsx", "--weibo-video-type", "original"]).ok, false);
  assert.equal(validateWeiboPublish({ ...parsed(), publishToDraft: true }).ok, false);
  assert.equal(validateWeiboPublish({ ...parsed(), directoryBatch: true }).ok, false);
  assert.equal(validateWeiboPublish({ platform: "抖音", draft: true }).ok, true);
  const multi = parseMultiPublishRequest({
    ...input, platform: undefined, platforms: ["dy", { platform: "wb", weiboVideoType: "remix" }],
  });
  assert.equal(multi.ok, true);
  assert.equal(multi.value[1].publishOptions.weiboVideoType, "remix");
  assert.equal(multi.value[0].publishOptions.weiboVideoType, undefined);
  const nested = parsePublishRequest({ ...input, weiboVideoType: undefined, platformOptions: { wb: { videoType: "repost" } } });
  assert.equal(nested.value.publishOptions.weiboVideoType, "repost");
  assert.equal(parseMultiPublishRequest({ ...input, creativeStatements: { wb: "marketing" } }).ok, false);
  assert.equal(parseMultiPublishRequest({ ...input, creativeStatements: { wb: "bogus" } }).ok, false);
  const overridden = parseMultiPublishRequest({
    ...input, platform: undefined, creativeStatement: "marketing", creativeStatements: { wb: "none" },
    platforms: ["dy", "wb"],
  });
  assert.equal(overridden.ok, true);
  assert.equal(overridden.value[1].creativeStatement, "none");
  assert.equal(getPublishAttemptLimit({ pt: "微博" }, 5), 1);
  assert.equal(getPublishAttemptLimit({ pt: "哔哩哔哩" }, 5), 5);
  assert.equal(isPlatformLoginUrl("微博", "https://weibo.com/newlogin?next=x"), true);
  assert.equal(isPlatformLoginUrl("微博", "https://passport.weibo.com/sso/signin"), true);
  assert.equal(isPlatformLoginUrl("微博", WEIBO_CONFIG.upload), false);
  assert.equal(isPlatformLoginUrl("微博", "https://weibo.com.evil.test/newlogin"), false);
  assert.equal(evaluateLoginCookies("微博", [{ name: "SUB", value: "test", expirationDate: 9999999999 }]).loggedIn, true);
  assert.equal(evaluateLoginCookies("微博", [{ name: "SUB", value: "test", expirationDate: 1 }]).loggedIn, false);
  assert.equal(buildWeiboBody({ title: "标题", description: "简介", tags: ["#猫咪#", "生活", "生活"] }), "标题\n简介\n#猫咪# #生活#");
  assert.equal(findNewWeiboVideo([], [row], "测试视频标题"), row);
  assert.equal(findNewWeiboVideo([row], [row], "测试视频标题"), null);
  assert.equal(findNewWeiboVideo([], [row, { ...row, cover: "cover2" }], "测试视频标题"), null);
  assert.equal(findNewWeiboVideo([], [row], "测试"), null);
}

function guiContract() {
  const vue = fs.readFileSync(path.join(root, "src/renderer/components/LocalVideoPublish.vue"), "utf8");
  const script = vue.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import[\s\S]*?from\s+["'][^"']+["'];\s*$/gm, "")
    .replace("export default", "globalThis.component =");
  const names = [...vue.matchAll(/^import\s+([\s\S]*?)\s+from\s+["'][^"']+["'];/gm)]
    .flatMap((match) => match[1].replace(/[{}]/g, "").split(",").map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean));
  const stubs = Object.fromEntries(names.map((name) => [name, () => { throw new Error(`unexpected dependency ${name}`); }]));
  const context = vm.createContext({
    ...stubs,
    ...require("../src/shared/videoLink.js"),
    WEIBO_VIDEO_TYPES, validateWeiboPublish,
  });
  vm.runInContext(script, context);
  const state = {
    platformVideoLinks: {}, platformWeiboVideoTypes: { account1: "remix" },
    $set: (obj, key, value) => { obj[key] = value; },
  };
  for (const [key, fn] of Object.entries(context.component.methods)) state[key] = fn.bind(state);
  state.getPlatformStatement = () => "none";
  const platform = { id: "account1", pt: "微博" };
  assert.equal(state.buildPlatformVideoPayload(platform, { data: { title: "标题" } }).publishOptions.weiboVideoType, "remix");
  state.getAllPlatformLeafNodes = () => [platform];
  state.findRepublishRecord = () => ({ publishOptions: { weiboVideoType: "repost" } });
  state.applyRepublishPlatformVideoLinks();
  assert.equal(state.platformWeiboVideoTypes.account1, "repost");
  assert.match(vue, /validateWeiboPublish\(/);
  assert.match(vue, /微博首版仅支持单视频发布/);
}

function domEvidence() {
  const leaf = (text, hidden = false) => ({
    children: [], nodeType: 1, innerText: text, parentElement: null,
    getClientRects: () => hidden ? [] : [{}],
  });
  const visibleText = leaf("上传完成");
  const hiddenSuccess = leaf("视频已上传成功，将在转码后发布", true);
  hiddenSuccess.firstChild = { nodeType: 3, nodeValue: hiddenSuccess.innerText };
  hiddenSuccess.children = [{}, {}]; // 真实提示包含 br 和链接
  const restart = leaf("再发一条视频");
  restart.textContent = restart.innerText;
  const sandbox = {
    document: { querySelectorAll: (selector) => selector === "button" ? [restart] : [visibleText, hiddenSuccess] },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
  };
  const result = vm.runInNewContext(`(${readWeiboUploadStateDom})()`, sandbox);
  assert.equal(result.complete, true);
  assert.equal(result.accepted, false);
  hiddenSuccess.getClientRects = () => [{}];
  assert.equal(vm.runInNewContext(`(${readWeiboUploadStateDom})()`, sandbox).accepted, true);
  hiddenSuccess.parentElement = { nodeType: 1, parentElement: null, hidden: true };
  sandbox.getComputedStyle = (el) => ({ display: el.hidden ? "none" : "block", visibility: "visible", opacity: "1" });
  assert.equal(vm.runInNewContext(`(${readWeiboUploadStateDom})()`, sandbox).accepted, false);
  const emptyList = vm.runInNewContext(`(${readWeiboListDom})()`, {
    document: { querySelectorAll: () => [], body: { innerText: "加载中" } },
  });
  assert.equal(emptyList.ready, false);
}

function harness(options = {}) {
  const replies = [];
  const calls = [];
  let uploaded = false, submitted = false, current = WEIBO_CONFIG.upload, activeField = null, reads = 0;
  const values = new Map();
  const evaluate = (fn, el, arg) => vm.runInNewContext(`(${fn})(el,arg)`, {
    el, arg, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
  });
  const handle = (text, kind) => {
    const el = {
      nodeType: 1, parentElement: null, textContent: text,
      disabled: !!options.disabled && kind === "publish",
      getAttribute: () => null, getClientRects: () => [{}],
      querySelector: () => options.typeUnconfirmed ? null : {},
      get value() { return options.readbackMismatch ? "wrong" : values.get(kind) || ""; },
    };
    return {
      evaluate: async (fn, arg) => evaluate(fn, el, arg),
      click: async () => {
        calls.push(kind);
        if (kind === "publish") { submitted = true; if (options.clickThrows) throw new Error("click transport lost"); }
        if (kind.startsWith("input")) activeField = kind;
      },
      type: async (text) => values.set(kind, (values.get(kind) || "") + text),
    };
  };
  const page = {
    url: () => options.login ? "https://weibo.com/newlogin" : current,
    goto: async (url) => { current = url; },
    waitForSelector: async (selector) => handle("", selector === WB_UPLOAD_SELECTOR ? "upload" : `input:${selector}`),
    waitForFileChooser: async () => ({ accept: async () => { uploaded = true; calls.push("accept"); } }),
    $$: async (selector) => selector === "label" ? [handle("原创", "type")] : [handle("发布", "publish")],
    keyboard: { down: async () => {}, up: async () => {}, press: async (key) => { if (key === "Backspace") values.set(activeField, ""); } },
    waitForTimeout: async () => {},
    evaluate: async (fn) => {
      assert.equal(fn, readWeiboUploadStateDom);
      return {
        complete: options.existingUpload || uploaded,
        failed: options.uploadFailed && uploaded,
        accepted: submitted && !options.noAcceptance,
      };
    },
  };
  const publish = createWeiboPublisher({
    screenshot: async () => "",
    closeWindow: () => calls.push("close"),
    readVideos: async () => {
      reads++;
      if (options.baselineError && reads === 1) throw new Error("baseline unavailable");
      if (options.verifyError && reads > 1) throw new Error("list unavailable");
      if (reads === 1) return options.oldVideo ? [row] : [];
      return options.missing ? [] : options.ambiguous ? [row, { ...row, cover: "cover2" }] : [row];
    },
  });
  const data = {
    pt: "微博", filePath: __filename, taskId: "test", publishOptions: { weiboVideoType: "original" },
    data: { title: input.title, description: "", tags: [], creativeStatement: "none" },
    ...(options.data || {}),
  };
  return {
    async run() {
      await publish(page, data, null, { reply: (_channel, payload) => replies.push(payload) });
      assert.equal(replies.length, 1);
      assert.equal(replies[0].noRetry, true);
      return { payload: replies[0], calls, result: resolvePublishCompletion(replies[0]) };
    },
  };
}

async function main() {
  contracts();
  guiContract();
  domEvidence();
  let result = await harness().run();
  assert.equal(result.result.exitCode, 0);
  assert.equal(result.payload.publishVerified, true);
  assert.equal(result.calls.filter((call) => call === "publish").length, 1);
  for (const options of [{ noAcceptance: true }, { missing: true }, { oldVideo: true }, { ambiguous: true }, { clickThrows: true }, { verifyError: true }]) {
    result = await harness(options).run();
    assert.equal(result.result.exitCode, 4, JSON.stringify(options));
    assert.equal(result.calls.filter((call) => call === "publish").length, 1);
    assert.equal(result.payload.needsAttention, true);
  }
  for (const options of [{ baselineError: true }, { uploadFailed: true }, { existingUpload: true }, { typeUnconfirmed: true }, { readbackMismatch: true }, { disabled: true }, { data: { publishMode: "draft" } }]) {
    result = await harness(options).run();
    assert.equal(result.result.exitCode, 3, JSON.stringify(options));
    assert.ok(!result.calls.includes("publish"));
  }
  result = await harness({ login: true }).run();
  assert.equal(result.result.exitCode, 5);
  assert.ok(!result.calls.includes("accept"));
  console.log("weibo-publish: 参数/GUI/HTTP契约、隐藏模板、基线核验与发布控制流全部通过（无真实上传）");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
