"use strict";

/**
 * 图文笔记链路专用常量与工具。
 * 该模块为新增链路，不改动任何现有视频 / 文章发布逻辑。
 */

export const IMAGE_NOTE_PT = "小红书图文";
export const IMAGE_NOTE_CONTENT_TYPE = "imageNote";
export const IMAGE_NOTE_TITLE_LIMIT = 20;

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp)$/i;

/** 接受数组或逗号 / 分号 / 换行分隔的字符串，统一转成图片路径数组 */
export function normalizeImagePaths(input) {
  const raw = Array.isArray(input)
    ? input
    : String(input || "")
        .split(/[,;\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
  return raw
    .map((p) => String(p || "").trim())
    .filter((p) => p && IMAGE_EXT_RE.test(p));
}

/** 记录里的 selectedFile：第一张图文件名 + 张数，便于和视频记录区分 */
export function imageNoteSelectedFile(paths) {
  const list = normalizeImagePaths(paths);
  if (!list.length) return "";
  const first = list[0].replace(/\\/g, "/").split("/").pop() || list[0];
  return list.length > 1 ? `${first} 等${list.length}张` : first;
}

/** 标签统一去掉 # 前缀并去重 */
export function normalizeImageNoteTags(tags) {
  const arr = Array.isArray(tags)
    ? tags
    : String(tags || "")
        .split(/[\s,，#]+/)
        .map((s) => s.trim())
        .filter(Boolean);
  const out = [];
  const seen = new Set();
  arr.forEach((item) => {
    const t = String(item || "")
      .trim()
      .replace(/^#+/, "")
      .trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  });
  return out;
}

/** 兼容 GUI（body）与 CLI（description/content）三种正文字段名 */
export function buildImageNoteText(data = {}) {
  const d = data && typeof data === "object" ? data : {};
  return {
    title: String(d.title || "").trim(),
    body: String(d.body ?? d.description ?? d.content ?? "").trim(),
    tags: normalizeImageNoteTags(d.tags),
  };
}
