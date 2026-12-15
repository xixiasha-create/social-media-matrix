"use strict";

/**
 * 小红书「图文笔记」发布处理器（新增链路）。
 * 与 xhs.js（视频）完全独立：不修改、不复用视频上传流程，
 * 只在发布页 target=image 上完成多图上传 + 标题 + 正文 + 标签 + 发布。
 *
 * 页面结构变化时的调整入口：下面的 XHS_IMAGE_SELECTORS 常量。
 */

import path from "path";
import {
  readPageUrl,
  replyPublishFailure,
  replyPublishOutcome,
} from "./publishOutcome.js";
import {
  WAIT_UPLOAD_PROCESSING_MS,
  pollPageUntil,
  isPageClosedError,
} from "./uploadTimeouts.js";
import { getRandomDelayMs } from "../../../shared/xhsPublishPolicy.js";
import {
  sliceCodePoints,
  countCodePoints,
} from "../../../shared/videoMetadata.js";
import {
  buildImageNoteText,
  normalizeImagePaths,
  IMAGE_NOTE_TITLE_LIMIT,
} from "../../../shared/imageNote.js";

const XHS_IMAGE_SELECTORS = {
  // 图文页上传 input：优先 accept 含 image，其次通用 upload-input，最后遍历兜底
  fileInput: [
    "input[type='file'][accept*='image']",
    "input.upload-input[type='file']",
    "input[type='file'][multiple]",
    "input[type='file']",
  ],
  // 图片上传完成后的缩略图容器（任一命中即可）
  thumb: [
    ".img-item",
    ".pic-item",
    ".image-item",
    ".upload-item",
    "[class*='picture'] img",
    "[class*='image'] img",
  ],
  title: [
    ".publish-page-content-base .edit-container .d-input input.d-text",
    "input[placeholder*='标题']",
    ".d-input input.d-text",
  ],
  editor: [".tiptap.ProseMirror", "[contenteditable='true']"],
  publishHost: ["xhs-publish-btn", ".publish-page-publish-btn"],
};

function rand(min, max) {
  return getRandomDelayMs(min, max);
}

async function wait(page, min = 600, max = 1500) {
  await page.waitForTimeout(rand(min, max));
}

/** 按顺序找第一个存在的元素；找不到返回 null */
async function findFirst(page, selectors) {
  for (const selector of selectors) {
    try {
      const handle = await page.$(selector);
      if (handle) return { selector, handle };
    } catch (_) {}
  }
  return null;
}

function imagePathsOf(data) {
  const direct = data && (data.imagePaths || data.images);
  const nested = data && data.data && (data.data.imagePaths || data.data.images);
  return normalizeImagePaths(nested || direct || data?.filePath || "");
}

/** 上传多张图片。单图也走同一入口，避免两套分支。 */
async function uploadImages(page, imagePaths) {
  // 先尝试语义化 input；都不存在时遍历页面所有 file input，挑 accept 含 image 的
  let input = await findFirst(page, XHS_IMAGE_SELECTORS.fileInput);
  if (!input) {
    const all = await page.$$("input[type='file']");
    for (const candidate of all) {
      try {
        const accept = await candidate.evaluate((el) => el.getAttribute("accept") || "");
        if (/image/i.test(accept)) {
          input = { selector: "input[type='file'](accept=image)", handle: candidate };
          break;
        }
      } catch (_) {}
    }
  }
  if (!input) throw new Error("未找到图文上传 input");
  console.log("[xhs-image] 使用上传 input:", input.selector);
  await input.handle.uploadFile(...imagePaths.map((p) => path.resolve(p)));
}

/** 等缩略图出现；超时不抛错（部分页面上传后才渲染，交由发布按钮状态兜底） */
async function waitImagesReady(page, imagePaths) {
  const expected = Math.max(1, imagePaths.length);
  try {
    await pollPageUntil(
      page,
      "(function(){" +
        "var sels=" +
        JSON.stringify(XHS_IMAGE_SELECTORS.thumb) +
        ";var n=0;" +
        "for(var i=0;i<sels.length;i++){" +
        "try{var els=document.querySelectorAll(sels[i]);if(els.length>n)n=els.length;}catch(e){}" +
        "}" +
        "return n>=" +
        expected +
        ";" +
        "})()",
      WAIT_UPLOAD_PROCESSING_MS
    );
    console.log(`[xhs-image] 检测到至少 ${expected} 张图片已上传`);
  } catch (e) {
    if (isPageClosedError(e)) throw e;
    console.warn(`[xhs-image] 等 ${expected} 张图片缩略图超时，继续填写文本`);
  }
}

async function fillTitle(page, title) {
  if (!title) return;
  const found = await findFirst(page, XHS_IMAGE_SELECTORS.title);
  if (!found) throw new Error("未找到图文标题输入框");
  const clipped = sliceCodePoints(title, IMAGE_NOTE_TITLE_LIMIT);
  if (countCodePoints(title) > IMAGE_NOTE_TITLE_LIMIT) {
    console.warn(`[xhs-image] 标题超过 ${IMAGE_NOTE_TITLE_LIMIT} 字，已截断: ${clipped}`);
  }
  await found.handle.click({ clickCount: 3 });
  await page.keyboard.press("Backspace");
  await page.type(found.selector, clipped, { delay: rand(40, 110) });
  console.log("[xhs-image] 标题已填写");
}

async function fillBodyAndTags(page, body, tags) {
  const found = await findFirst(page, XHS_IMAGE_SELECTORS.editor);
  if (!found) throw new Error("未找到图文正文编辑器");
  await found.handle.click({ clickCount: 2 });
  await wait(page, 500, 1200);
  // 用字符串 evaluate，避免 webpack/babel 转译函数体造成运行期异常
  await page.evaluate(
    "(function(){var el=document.querySelector(" +
      JSON.stringify(found.selector) +
      ");if(!el)return;el.focus();var s=window.getSelection();if(s&&s.selectAllChildren){s.selectAllChildren(el);if(document.execCommand)document.execCommand('delete');}})()"
  );
  await wait(page, 300, 800);

  if (body) {
    await page.keyboard.type(body, { delay: rand(30, 90) });
    const ok = await page.evaluate(
      "(function(){var el=document.querySelector(" +
        JSON.stringify(found.selector) +
        ");return !!(el && (el.textContent||'').trim());})()"
    );
    if (!ok) {
      await page.evaluate(
        "(function(){var el=document.querySelector(" +
          JSON.stringify(found.selector) +
          ");if(el){el.focus();document.execCommand('insertText',false," +
          JSON.stringify(body) +
          ");}})()"
      );
    }
    console.log("[xhs-image] 正文已填写");
  }

  for (const tag of tags) {
    await page.keyboard.type("#" + tag, { delay: rand(40, 110) });
    await wait(page); // 等话题候选弹窗
    await page.keyboard.press("Enter"); // 选候选第一条
    await wait(page, 600, 1400);
    console.log("[xhs-image] 已添加话题:", tag);
  }
}

/** 点击发布：优先鼠标坐标命中 closed shadow 内的「发布」按钮，右侧区域避免误点暂存 */
async function clickPublish(page, isDraftMode) {
  const found = await findFirst(page, XHS_IMAGE_SELECTORS.publishHost);
  if (!found) throw new Error("未找到图文发布按钮容器");
  const box = await found.handle.boundingBox();
  if (!box) throw new Error("发布按钮容器无 boundingBox");

  // 发布按钮在容器右侧；暂存/取消在左侧。用比例定位，避开视频页写死的像素偏移。
  const ratio = isDraftMode ? 0.25 : 0.82;
  const cx = box.x + box.width * ratio + rand(-8, 8);
  const cy = box.y + box.height / 2 + rand(-5, 5);
  await page.mouse.move(cx + rand(-16, 16), cy + rand(-10, 10), {
    steps: rand(3, 7),
  });
  await page.waitForTimeout(rand(30, 80));
  await page.mouse.click(cx, cy, { delay: 80 });
  console.log(
    `[xhs-image] 已点击${isDraftMode ? "暂存" : "发布"} (${Math.round(cx)},${Math.round(cy)})`
  );
  await wait(page, 2500, 4500);
}

export default async function (page, data, window, event) {
  const imagePaths = imagePathsOf(data);
  if (!imagePaths.length) {
    await replyPublishFailure({
      page,
      data,
      window,
      event,
      message: "未找到可发布的图片（支持 jpg/jpeg/png/webp/gif/bmp）",
      closeWindow: data.closeWindowAfterPublish !== false,
    });
    return;
  }

  const isDraftMode =
    data.publishMode === "draft" || data.publishToDraft === true;
  const text = buildImageNoteText(data.data || data);
  console.log("[xhs-image] 图文发布开始:", {
    count: imagePaths.length,
    title: text.title,
    tags: text.tags,
  });

  try {
    await uploadImages(page, imagePaths);
  } catch (err) {
    console.error("[xhs-image] 图片上传失败:", err);
    throw new Error(`小红书图文图片上传失败：${err?.message || err}`);
  }

  try {
    await waitImagesReady(page, imagePaths);
    await fillTitle(page, text.title);
    await fillBodyAndTags(page, text.body, text.tags);
  } catch (err) {
    console.error("[xhs-image] 图文内容填写失败:", err);
    await replyPublishFailure({
      page,
      data,
      window,
      event,
      message: err?.message || "图文内容填写失败",
      closeWindow: data.closeWindowAfterPublish !== false,
    });
    return;
  }

  try {
    const urlBefore = readPageUrl(page);
    await clickPublish(page, isDraftMode);
    console.log(isDraftMode ? "✅ 小红书图文已保存草稿" : "✅ 小红书图文发布完成");
    await replyPublishOutcome({
      page,
      data,
      window,
      event,
      urlBefore,
      isDraftMode,
      successMessage: isDraftMode ? "保存草稿成功" : "图文发布成功",
      closeWindowData: isDraftMode
        ? { ...data, closeWindowAfterPublish: true }
        : data,
    });
  } catch (err) {
    await replyPublishFailure({
      page,
      data,
      window,
      event,
      message: err?.message || "图文发布失败",
      closeWindow: data.closeWindowAfterPublish !== false,
    });
    console.error("[xhs-image] 发布失败:", err);
  }
}
