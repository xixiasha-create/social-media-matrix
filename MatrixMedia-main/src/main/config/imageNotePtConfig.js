"use strict";

/**
 * 图文笔记发布页配置（新增链路，独立文件，不修改 ptConfig.js）。
 * 小红书沿用现有账号体系与登录分区，仅把发布页 target 换成 image。
 */
export default {
  小红书图文: {
    index: "https://creator.xiaohongshu.com/new/home",
    upload:
      "https://creator.xiaohongshu.com/publish/publish?from=menu&target=image",
    useragent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
    listIndex: "https://creator.xiaohongshu.com/new/note-manager",
  },
};
