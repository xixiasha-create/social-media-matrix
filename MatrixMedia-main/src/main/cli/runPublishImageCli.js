"use strict";

import path from "path";
import {
  runPuppeteerTask,
  cancelPuppeteerTaskById,
} from "../services/puppeteerFile";
import { withCliPublishShutdownHook } from "../services/cliShutdownGuard";
import { changeData } from "../server/utils";
import { CLI_PUBLISH_TIMEOUT_MS } from "../services/upLoad/uploadTimeouts.js";
import { resolveTaskPartition } from "../services/accountLookup.js";
import imageNotePtConfig from "../config/imageNotePtConfig.js";
import {
  IMAGE_NOTE_PT,
  IMAGE_NOTE_CONTENT_TYPE,
  imageNoteSelectedFile,
  normalizeImagePaths,
} from "../../shared/imageNote.js";

function todayYmd() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 执行 cli publish-image。返回进程退出码。
 * 只新增图文链路，不触碰 publish / publish-article 的既有实现。
 */
export function runPublishImageCli(v) {
  const cfg = imageNotePtConfig[IMAGE_NOTE_PT];
  if (!cfg) {
    console.error("内部错误: 未找到小红书图文配置");
    return 2;
  }

  const imagePaths = normalizeImagePaths(
    (v.images || []).map((p) => path.resolve(p))
  );
  if (!imagePaths.length) {
    console.error("未找到有效的图片文件（支持 jpg/jpeg/png/webp/gif/bmp）");
    return 2;
  }
  const title = String(v.title || "").trim();
  const body = String(v.body || "").trim();
  const tags = String(v.tags || "").trim();
  const partition = resolveTaskPartition({
    partition: v.partition,
    phone: v.phone,
    pt: IMAGE_NOTE_PT,
  });
  const selectedFile = imageNoteSelectedFile(imagePaths);
  const recordDate = todayYmd();
  const publishMode = v.draft ? "draft" : "publish";

  const taskPayload = {
    taskId: Date.now() + Math.random(),
    bookName: title,
    textType: "article",
    contentType: IMAGE_NOTE_CONTENT_TYPE,
    data: { title, body, tags, imagePaths },
    textOtherName: title,
    selectedFile,
    pt: IMAGE_NOTE_PT,
    url: cfg.upload,
    useragent: cfg.useragent,
    partition,
    phone: v.phone || "",
    publishMode,
    show: v.show,
    mmCliSuppressWindow: true,
    closeWindowAfterPublish: v.draft ? true : v.closeWindowAfterPublish,
    useRealBrowser: false,
    imagePaths,
  };

  const recordItem = {
    bookName: title,
    textOtherName: title,
    textType: "article",
    contentType: IMAGE_NOTE_CONTENT_TYPE,
    pt: IMAGE_NOTE_PT,
    selectedFile,
    bt: title,
    bq: tags,
    content: body,
    imagePaths,
    useragent: cfg.useragent,
    phone: v.phone || "",
    partition,
    url: cfg.listIndex,
    uploadUrl: cfg.upload,
    date: recordDate,
    publishMode,
    publishAttemptCount: 1,
    republishCount: 0,
    publishSuccessCount: 0,
    publishFailCount: 0,
    publishStatus: "publishing",
    lastPublishMessage: "等待发布结果",
    lastPublishAt: Date.now(),
  };

  let recordId = null;
  try {
    const addRes = changeData({ fileName: "pushData", type: "add", item: recordItem });
    if (addRes && addRes.success && Array.isArray(addRes.data)) {
      const found = [...addRes.data]
        .reverse()
        .find(
          (it) =>
            String(it.pt || "") === IMAGE_NOTE_PT &&
            String(it.selectedFile || "") === selectedFile &&
            String(it.partition || "") === String(partition || "")
        );
      if (found) recordId = found.id;
    }
  } catch (e) {
    console.error("yiot: 写入图文 pushData 初始记录失败:", e && e.message);
  }
  if (recordId) taskPayload.recordId = recordId;
  taskPayload.recordDate = recordDate;

  const updateRecord = (status, message) => {
    if (!recordId) return;
    try {
      changeData({
        fileName: "pushData",
        type: "update",
        item: {
          id: recordId,
          date: recordDate,
          publishStatus: status,
          publishSuccessCount: status === "success" ? 1 : 0,
          publishFailCount:
            status === "failed" || status === "login_required" ? 1 : 0,
          publishAbnormalCount: status === "abnormal" ? 1 : 0,
          lastPublishMessage: message || "",
          lastPublishAt: Date.now(),
        },
      });
    } catch (e) {
      console.error("yiot: 更新图文 pushData 记录失败:", e && e.message);
    }
  };

  return withCliPublishShutdownHook(
    () =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(code);
        };
        const timer = setTimeout(() => {
          const msg = `CLI publish-image 超时（${Math.round(
            CLI_PUBLISH_TIMEOUT_MS / 60000
          )} 分钟）`;
          console.error(msg);
          cancelPuppeteerTaskById(taskPayload.taskId, msg);
          updateRecord("failed", msg);
          finish(1);
        }, CLI_PUBLISH_TIMEOUT_MS);

        const transport = {
          reply(channel, payload) {
            if (channel === "puppeteerFile-done") {
              if (
                payload &&
                payload.taskId != null &&
                payload.taskId !== taskPayload.taskId
              )
                return;
              const ok = !!(payload && payload.status === true);
              console.log(
                JSON.stringify({
                  channel,
                  status: ok,
                  resultStatus: ok ? "success" : "failed",
                  id: recordId ?? null,
                  message: payload && payload.message,
                })
              );
              updateRecord(
                ok ? "success" : "failed",
                (payload && payload.message) || (ok ? "图文发布成功" : "图文发布失败")
              );
              finish(ok ? 0 : 3);
            } else if (channel === "puppeteer-noLogin") {
              const msg = (payload && payload.message) || "登录态异常或未登录";
              console.error("登录态异常或未登录:", JSON.stringify(payload));
              updateRecord("login_required", msg);
              finish(5);
            } else {
              console.log(channel, payload);
            }
          },
        };

        runPuppeteerTask(taskPayload, transport, () => {});
      }),
    () => {
      try {
        cancelPuppeteerTaskById(taskPayload.taskId, "进程退出，图文发布已中断");
      } catch (_) {}
    }
  );
}
