"use strict";

/** 2026-12-15 登录后页面核对；首版仅接入单视频立即发布。 */
export const WEIBO_CONFIG = {
  index: "https://weibo.com/",
  upload: "https://weibo.com/upload/channel",
  listIndex: "https://me.weibo.com/content/video",
  useragent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
};

export const WEIBO_VIDEO_TYPES = [
  { value: "original", label: "原创" },
  { value: "remix", label: "二创" },
  { value: "repost", label: "转载" },
];

export const WEIBO_STATEMENT_LABELS = {
  none: "无",
  ai_generated: "内容由AI生成",
  fiction: "内容为虚构演绎",
  repost: "内容为转载",
};

/** 同一校验供 GUI、CLI/HTTP、执行层使用；不支持的参数绝不静默丢弃。 */
export function validateWeiboPublish(input = {}) {
  const pt = input.platform || input.pt;
  if (!["微博", "wb", "weibo"].includes(pt)) return { ok: true };
  const data = input.data || input;
  if (input.draft || input.publishToDraft || input.publishMode === "draft") {
    return { ok: false, error: "微博视频发布页未提供可验证的草稿入口，不支持草稿模式；不会退回直接发布" };
  }
  if (input.dir || input.directoryBatch) {
    return { ok: false, error: "微博首版仅支持单视频发布，暂不支持目录批量" };
  }
  if (input.publishAt || input.scheduledPublishAt || input.nativeScheduleAt || input.preferNativeSchedule) {
    return { ok: false, error: "微博首版暂不支持定时发布，请关闭排期后重试" };
  }
  if (input.cover || input.horizontalCover || data.coverPath || data.horizontalCoverPath) {
    return { ok: false, error: "微博首版暂不支持自定义封面，请清空封面参数；使用平台默认视频封面" };
  }
  const videoType = input.weiboVideoType || (input.publishOptions || {}).weiboVideoType || "";
  if (!WEIBO_VIDEO_TYPES.some((item) => item.value === videoType)) {
    return { ok: false, error: "微博必须明确选择视频类型：original（原创）、remix（二创）或 repost（转载），不会自动声明原创" };
  }
  const title = String(data.title || data.bt1 || "").trim();
  if (!title || Array.from(title).length > 30) {
    return { ok: false, error: "微博视频标题必须为 1～30 字，不会自动截断标题" };
  }
  const statement = data.creativeStatement || "none";
  if (!Object.prototype.hasOwnProperty.call(WEIBO_STATEMENT_LABELS, statement)) {
    return { ok: false, error: "微博暂仅支持无标注、AI生成、虚构演绎、转载声明" };
  }
  if (videoType === "original" && statement === "repost") {
    return { ok: false, error: "微博视频类型为原创时不能同时声明内容为转载" };
  }
  return { ok: true, videoType };
}

export function buildWeiboBody(metadata = {}) {
  // 微博话题须为 #话题#；标题也写入正文，用于管理列表精确回查。
  const rawTags = Array.isArray(metadata.tags) ? metadata.tags : String(metadata.tags || metadata.bq || "").split(/[\s,，、;；|]+/);
  const tags = [...new Set(rawTags.map((tag) => String(tag).trim().replace(/^#+|#+$/g, "")).filter(Boolean))];
  return [
    String(metadata.title || metadata.bt1 || "").trim(),
    String(metadata.description || metadata.bdText || "").trim(),
    tags.map((tag) => `#${tag}#`).join(" "),
  ].filter(Boolean).join("\n");
}

/** 管理页追加的短链不属于正文；保留其它文本，禁止只按标题子串命中旧作品。 */
export function normalizeWeiboBody(text) {
  return String(text || "")
    .replace(/https?:\/\/t\.cn\/[A-Za-z0-9]+/g, "")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function findNewWeiboVideo(before, after, body) {
  const counts = new Map();
  const key = (row) => JSON.stringify([row.text, row.date, row.cover]);
  for (const row of before) counts.set(key(row), (counts.get(key(row)) || 0) + 1);
  const expected = normalizeWeiboBody(body);
  const candidates = [];
  for (const row of after) {
    const count = counts.get(key(row)) || 0;
    if (count > 0) {
      counts.set(key(row), count - 1);
    } else if (expected && normalizeWeiboBody(row.text) === expected && row.cover && row.date) {
      candidates.push(row);
    }
  }
  return candidates.length === 1 ? candidates[0] : null;
}
