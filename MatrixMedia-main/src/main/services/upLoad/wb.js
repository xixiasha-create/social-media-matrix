"use strict";

import fs from "fs";
import {
  WEIBO_CONFIG, WEIBO_VIDEO_TYPES, WEIBO_STATEMENT_LABELS,
  validateWeiboPublish, buildWeiboBody, findNewWeiboVideo,
} from "../../../shared/weiboPublish.js";
import { normalizeVideoMetadata } from "../../../shared/videoMetadata.js";
import { isPlatformLoginUrl } from "../../../shared/platformPageState.js";
import { pollPageUntil, WAIT_UPLOAD_PROCESSING_MS } from "./uploadTimeouts.js";
import { capturePublishFailureScreenshot } from "./failureScreenshot.js";
import maybeClosePublishWindow from "./closeWindow.js";

// 选择器依据登录后发布页的 DOM，不使用动态编号或固定屏幕坐标。
export const WB_TITLE_SELECTOR = 'input[placeholder="填写标题（0～30个字）"]';
export const WB_BODY_SELECTOR = 'textarea[placeholder="有什么新鲜事想分享给大家？"]';
export const WB_UPLOAD_SELECTOR = 'button[id^="video_button_upload_"]';

/** 同时排除隐藏模板和不可见祖先，不能拿页面内预先渲染的成功文案当回执。 */
export function readWeiboListDom() {
  const visible = (el) => {
    if (!el || !el.getClientRects().length) return false;
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const css = getComputedStyle(node);
      if (css.display === "none" || css.visibility === "hidden" || css.opacity === "0") return false;
    }
    return true;
  };
  const buttons = [...document.querySelectorAll("button")].filter(
    (el) => visible(el) && el.textContent.trim() === "编辑"
  );
  const rows = buttons.map((button) => {
    const row = button.parentElement && button.parentElement.parentElement;
    if (!row) return null;
    const title = row.querySelector('[class*="_h3_"]');
    const date = row.querySelector('[class*="_h4_"]');
    const cover = row.querySelector("img");
    if (!title || !date || !cover) return null;
    return { text: title.innerText.trim(), date: date.innerText.trim(), cover: cover.getAttribute("src") || "" };
  }).filter(Boolean);
  const text = (document.body && document.body.innerText) || "";
  return {
    ready: (buttons.length > 0 && rows.length === buttons.length) ||
      (buttons.length === 0 && text.includes("没有更多内容了")),
    rows,
  };
}

export function readWeiboUploadStateDom() {
  const visible = (el) => {
    if (!el || !el.getClientRects().length) return false;
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const css = getComputedStyle(node);
      if (css.display === "none" || css.visibility === "hidden" || css.opacity === "0") return false;
    }
    return true;
  };
  const leaves = [...document.querySelectorAll("span,div,p")].filter(
    (el) => el.children.length === 0 && visible(el)
  );
  const text = leaves.map((el) => el.innerText || "").join("\n");
  // 实际受理提示为含 <br> 和 <a> 的 span，不能仅扫描叶子元素。
  const acceptedBanner = [...document.querySelectorAll("span")].some((el) =>
    visible(el) && el.firstChild && el.firstChild.nodeType === 3 &&
    String(el.firstChild.nodeValue || "").trim().startsWith("视频已上传成功，将在转码后发布")
  );
  const restartVisible = [...document.querySelectorAll("button")].some((el) =>
    visible(el) && (el.textContent || "").trim() === "再发一条视频"
  );
  return {
    complete: /上传完成/.test(text),
    uploading: /上传中|暂停中/.test(text),
    failed: /上传失败|转码失败/.test(text),
    accepted: acceptedBanner && restartVisible,
  };
}

function assertLoggedIn(page) {
  if (isPlatformLoginUrl("微博", page.url())) {
    const error = new Error("微博登录态失效，请在账号管理中重新登录");
    error.loginRequired = true;
    throw error;
  }
}

async function exactVisibleHandle(page, selector, text) {
  const handles = await page.$$(selector);
  const matches = [];
  for (const handle of handles) {
    if (await handle.evaluate((el, expected) => {
      if ((el.textContent || "").trim() !== expected || !el.getClientRects().length) return false;
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const css = getComputedStyle(n);
        if (css.display === "none" || css.visibility === "hidden" || css.opacity === "0") return false;
      }
      return true;
    }, text)) matches.push(handle);
  }
  if (matches.length !== 1) throw new Error(`微博控件「${text}」无法唯一定位，已停止发布`);
  return matches[0];
}

async function fillAndVerify(page, selector, text) {
  const handle = await page.waitForSelector(selector, { visible: true, timeout: 30000 });
  await handle.click({ clickCount: 3 });
  await page.keyboard.down(process.platform === "darwin" ? "Meta" : "Control");
  await page.keyboard.press("A");
  await page.keyboard.up(process.platform === "darwin" ? "Meta" : "Control");
  await page.keyboard.press("Backspace");
  if (text) await handle.type(text);
  const actual = await handle.evaluate((el) => el.value);
  if (String(actual).replace(/\r\n/g, "\n") !== text.replace(/\r\n/g, "\n")) {
    throw new Error("微博标题/正文回读不一致，已停止发布");
  }
}

async function applyStatement(page, value) {
  if (!value || value === "none") return;
  const control = await exactVisibleHandle(page, ".woo-pop-ctrl", "内容声明");
  await control.click();
  const label = WEIBO_STATEMENT_LABELS[value];
  const option = await exactVisibleHandle(page, "button", label);
  await option.click();
  // 只检查弹层控制区的回显，不把仍在弹层里的选项文本当作已选择。
  const confirmed = await page.evaluate((expected) => [...document.querySelectorAll(".woo-pop-ctrl")]
    .some((el) => el.getClientRects().length && (el.innerText || "").includes(expected)), label);
  if (!confirmed) throw new Error("微博内容声明未能回读确认，已停止发布，请人工检查");
}

async function readList(page) {
  await page.goto(WEIBO_CONFIG.listIndex, { waitUntil: "domcontentloaded", timeout: 60000 });
  assertLoggedIn(page);
  await pollPageUntil(page, () => {
    // 等待已观察到的管理页卡片或空列表标志；读失败不能用空数组代替基线。
    return [...document.querySelectorAll("button")].some((el) => el.getClientRects().length && el.textContent.trim() === "编辑") ||
      (document.body.innerText || "").includes("没有更多内容了");
  }, 30000, 500, "微博视频管理列表未加载完成，无法建立发布核验基线");
  assertLoggedIn(page);
  const snapshot = await page.evaluate(readWeiboListDom);
  if (!snapshot.ready) throw new Error("微博视频管理列表结构发生变化，停止自动发布");
  return snapshot.rows;
}

/** 暴露依赖边界以离线验证真实控制流；默认始终使用浏览器页面而非第三方 API。 */
export function createWeiboPublisher(deps = {}) {
  const readVideos = deps.readVideos || readList;
  const screenshot = deps.screenshot || capturePublishFailureScreenshot;
  const closeWindow = deps.closeWindow || maybeClosePublishWindow;
  return async function publishWeibo(page, data, window, event) {
    let submitAttempted = false;
    let message = "";
    try {
      const validated = validateWeiboPublish(data);
      if (!validated.ok) throw new Error(validated.error);
      if (!data.filePath || !fs.statSync(data.filePath).isFile()) throw new Error("微博视频文件不存在");
      assertLoggedIn(page);
      const initial = await page.evaluate(readWeiboUploadStateDom);
      if (initial.complete || initial.uploading) {
        throw new Error("微博发布页已有上传素材，请先人工处理后重试");
      }
      const before = await readVideos(page);
      await page.goto(WEIBO_CONFIG.upload, { waitUntil: "domcontentloaded", timeout: 60000 });
      assertLoggedIn(page);
      // 页面已有素材时停止，避免覆盖或误发用户手动准备的内容。
      if ((await page.evaluate(readWeiboUploadStateDom)).complete) {
        throw new Error("微博发布页已有上传素材，请先人工处理后重试");
      }
      const upload = await page.waitForSelector(WB_UPLOAD_SELECTOR, { visible: true, timeout: 30000 });
      const chooserPromise = page.waitForFileChooser({ timeout: 30000 });
      // 同时监听 chooser，使用 SDK 的视频入口，不能误用正文的图片/视频混发 input。
      const [chooser] = await Promise.all([chooserPromise, upload.click()]);
      await chooser.accept([data.filePath]);
      const deadline = Date.now() + WAIT_UPLOAD_PROCESSING_MS;
      let complete = false;
      while (Date.now() < deadline) {
        assertLoggedIn(page);
        const state = await page.evaluate(readWeiboUploadStateDom);
        if (state.failed) throw new Error("微博视频上传或转码失败");
        if (state.complete) { complete = true; break; }
        await page.waitForTimeout(1000);
      }
      if (!complete) throw new Error("微博视频上传超时；未点击发布，请人工核对上传页");
      const meta = normalizeVideoMetadata(data, "微博");
      const body = buildWeiboBody(meta);
      const typeLabel = WEIBO_VIDEO_TYPES.find((item) => item.value === validated.videoType).label;
      const type = await exactVisibleHandle(page, "label", typeLabel);
      await type.click();
      if (!await type.evaluate((el) => !!el.querySelector('input[type="radio"]:checked'))) {
        throw new Error("微博视频类型未选中，停止发布");
      }
      await fillAndVerify(page, WB_TITLE_SELECTOR, meta.title);
      await fillAndVerify(page, WB_BODY_SELECTOR, body);
      await applyStatement(page, data.data.creativeStatement);
      assertLoggedIn(page);
      // 仅在上传完成后点「发布」一次，不启用“上传完毕自动发布”。
      const publish = await exactVisibleHandle(page, "button", "发布");
      if (await publish.evaluate((el) => el.disabled || el.getAttribute("aria-disabled") === "true")) {
        throw new Error("微博发布按钮不可用，请检查视频类型、标题、分类和内容声明");
      }
      submitAttempted = true;
      await publish.click();
      let accepted = false;
      for (let attempt = 0; attempt < 30; attempt++) {
        if ((await page.evaluate(readWeiboUploadStateDom)).accepted) { accepted = true; break; }
        await page.waitForTimeout(1000);
      }
      if (!accepted) throw new Error("微博提交后未获得可见受理提示");
      let verified = false;
      for (let attempt = 0; attempt < 6; attempt++) {
        const after = await readVideos(page);
        if (findNewWeiboVideo(before, after, body)) { verified = true; break; }
        await page.waitForTimeout(5000);
      }
      if (!verified) throw new Error("微博已受理上传，但管理列表暂未核验到本次新增视频，可能仍在转码");
      event.reply("puppeteerFile-done", {
        ...data, status: true, noRetry: true, publishVerified: true,
        publishSignal: "weibo_new_video", publishPageUrl: page.url(),
        message: "微博视频已提交，管理列表已核验到新增视频；审核和公开可见性以微博为准",
      });
      closeWindow(data, window);
      return;
    } catch (error) {
      message = (error && error.message) || "微博发布失败";
      const failScreenshot = await screenshot(page, data, { window }).catch(() => "");
      event.reply("puppeteerFile-done", {
        ...data, status: submitAttempted, noRetry: true,
        ...(submitAttempted
          ? { publishAbnormal: true, needsAttention: true, outcome: "publish_abnormal" }
          : { loginRequired: !!error.loginRequired }),
        message: submitAttempted ? `${message}；结果待核对，请勿自动重新上传` : message,
        ...(failScreenshot ? { failScreenshot } : {}),
      });
      closeWindow(data, window);
    }
  };
}

export default createWeiboPublisher();
