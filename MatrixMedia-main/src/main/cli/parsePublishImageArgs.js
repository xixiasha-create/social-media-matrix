"use strict";

/**
 * 解析 `cli publish-image` 后的 argv（不含子命令名）。
 * 当前仅支持小红书图文笔记；保留 --platform 便于后续扩展时不再改调用方。
 */

function readOptionValue(args, index, optionName) {
  const next = args[index + 1];
  if (next === undefined || String(next).startsWith("-")) {
    return { ok: false, error: `缺少 ${optionName} 的值` };
  }
  return { ok: true, value: next, nextIndex: index + 1 };
}

export function parsePublishImageArgs(subArgv) {
  const args = Array.isArray(subArgv) ? subArgv : [];
  if (args.includes("--help") || args.includes("-h")) {
    return { ok: true, value: { help: true } };
  }

  const out = {
    platform: "小红书图文",
    images: [],
    title: "",
    body: "",
    tags: "",
    phone: "",
    partition: "",
    show: false,
    closeWindowAfterPublish: true,
    draft: false,
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--platform" || a === "-p") {
      const read = readOptionValue(args, i, "--platform");
      if (!read.ok) return { ok: false, error: read.error };
      out.platform = String(read.value);
      i = read.nextIndex;
    } else if (a === "--images" || a === "-i") {
      const read = readOptionValue(args, i, "--images");
      if (!read.ok) return { ok: false, error: read.error };
      out.images.push(...String(read.value).split(/[,;]/).map((s) => s.trim()).filter(Boolean));
      i = read.nextIndex;
    } else if (a === "--title" || a === "-t") {
      const read = readOptionValue(args, i, "--title");
      if (!read.ok) return { ok: false, error: read.error };
      out.title = String(read.value || "").trim();
      i = read.nextIndex;
    } else if (a === "--body" || a === "-b" || a === "--description") {
      const read = readOptionValue(args, i, a);
      if (!read.ok) return { ok: false, error: read.error };
      out.body = String(read.value || "").trim();
      i = read.nextIndex;
    } else if (a === "--tags") {
      const read = readOptionValue(args, i, "--tags");
      if (!read.ok) return { ok: false, error: read.error };
      out.tags = String(read.value || "").trim();
      i = read.nextIndex;
    } else if (a === "--phone") {
      const read = readOptionValue(args, i, "--phone");
      if (!read.ok) return { ok: false, error: read.error };
      out.phone = String(read.value || "").trim();
      i = read.nextIndex;
    } else if (a === "--partition") {
      const read = readOptionValue(args, i, "--partition");
      if (!read.ok) return { ok: false, error: read.error };
      out.partition = String(read.value || "").trim();
      i = read.nextIndex;
    } else if (a === "--show") {
      out.show = true;
    } else if (a === "--no-close-window") {
      out.closeWindowAfterPublish = false;
    } else if (a === "--draft") {
      out.draft = true;
    } else {
      return { ok: false, error: `未知参数: ${a}` };
    }
  }

  if (!out.images.length) return { ok: false, error: "请通过 --images 指定至少 1 张图片" };
  if (!out.title) return { ok: false, error: "请通过 --title 指定标题" };
  if (!out.body) return { ok: false, error: "请通过 --body 指定正文" };
  if (!out.phone && !out.partition) {
    return { ok: false, error: "请通过 --phone 或 --partition 指定账号" };
  }

  return { ok: true, value: out };
}

export function publishImageHelpText() {
  return [
    "用法: <应用> cli publish-image [options]",
    "",
    "发布小红书图文笔记（多图 + 标题 + 正文 + 标签）。",
    "",
    "选项:",
    "  -i, --images <路径,路径...>   图片路径，可多次传入，支持 jpg/jpeg/png/webp/gif/bmp",
    "  -t, --title <标题>            标题（最多 20 字）",
    "  -b, --body <正文>             正文内容",
    "      --tags <标签>             标签，空格或逗号分隔",
    "      --phone <手机号>          账号分组（与 GUI 一致）",
    "      --partition <分区>        直接指定 session partition",
    "      --show                    显示发布窗口",
    "      --no-close-window         发布后保留窗口",
    "      --draft                   仅保存草稿",
    "  -h, --help                    显示帮助",
    "",
    "示例:",
    '  yiot cli publish-image -i ./a.png,./b.png -t "周末徒步" -b "记录路线" --tags "徒步 户外" --phone 13800138000',
  ].join("\n");
}
