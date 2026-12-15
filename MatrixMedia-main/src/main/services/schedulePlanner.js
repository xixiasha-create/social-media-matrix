"use strict";

/**
 * 排期日历的「到点自动发布」桥接层。
 *
 * 排期日历页面只负责读写 schedule/<日期>.json 数据；本模块负责把排期
 * 「注册」成 pushData 里的定时发布记录（scheduledTask=true），完全复用
 * scheduledPublish.js 既有的调度器到点执行，发布结果也自然落进 pushData，
 * 排期页面通过 scheduleId 反查状态即可。
 *
 * IPC：
 *   schedule:register   {id, title, description, tags, phone, pt, filePath, publishAtText}
 *                      -> {ok, recordId}  写入 pushData 定时记录
 *   schedule:unregister {id} -> {ok}      把该排期未执行的定时记录标记 cancelled
 *   schedule:query      {id} -> {ok, record}  查询该排期最近的发布状态
 */
import path from "path";
import { ipcMain } from "electron";
import { changeData } from "../server/utils";
import {
  createScheduledRecord,
  executeScheduledRecordAsync,
} from "./scheduledPublish";
import { buildAccountPartition } from "../../shared/accountPartition.js";
import { canonicalAccountPartition } from "../../shared/accountPartition.js";

function formatPublishAt(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function todayYmd() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function listPushDataRows() {
  const result = changeData({
    fileName: "pushData",
    type: "get",
    item: { page: 1, pageSize: 10000 },
  });
  const data = (result && result.data) || {};
  const rows = [];
  Object.keys(data).forEach((date) => {
    (data[date] || []).forEach((item) => {
      if (item && item.id) rows.push({ ...item, date: item.date || date });
    });
  });
  return rows;
}

function findRecordByScheduleId(scheduleId) {
  const rows = listPushDataRows().filter((r) => r.scheduleId === String(scheduleId));
  // 取最新一条
  rows.sort((a, b) => Number(b.lastPublishAt || 0) - Number(a.lastPublishAt || 0));
  return rows[0] || null;
}

function registerSchedule(event, payload) {
  const scheduleId = String((payload && payload.id) || "");
  const title = String((payload && payload.title) || "").trim();
  const filePath = String((payload && payload.filePath) || "").trim();
  const publishAtText = String((payload && payload.publishAtText) || "").trim();
  if (!scheduleId || !title || !filePath || !publishAtText) {
    return { ok: false, message: "缺少排期 id / 标题 / 视频 / 发布时间" };
  }
  const phone = String((payload && payload.phone) || "").trim();
  const pt = String((payload && payload.pt) || "抖音").trim();
  if (!phone) return { ok: false, message: "缺少发布分组（phone）" };

  // 已存在未执行的定时记录则先取消，避免重复发布
  const existing = findRecordByScheduleId(scheduleId);
  if (existing && existing.publishStatus === "scheduled") {
    changeData({
      fileName: "pushData",
      type: "update",
      item: {
        id: existing.id,
        date: existing.date,
        publishStatus: "cancelled",
        lastPublishMessage: "排期已更新，原定时任务取消",
        lastPublishAt: Date.now(),
      },
    });
  }

  const partition = canonicalAccountPartition(
    buildAccountPartition(phone, pt),
    pt
  );
  const record = createScheduledRecord(
    {
      scheduleId,
      textType: "local",
      textOtherName: title,
      bt: title,
      description: String((payload && payload.description) || ""),
      tags: String((payload && payload.tags) || ""),
      selectedFile: path.basename(filePath),
      filePath,
      partition,
      pt,
      phone,
      date: todayYmd(),
      publishMode: (payload && payload.publishMode) || "publish",
    },
    publishAtText
  );
  const result = changeData({
    fileName: "pushData",
    type: "add",
    item: record,
  });
  if (!result || result.code !== 200) {
    return { ok: false, message: (result && result.message) || "写入定时发布记录失败" };
  }
  // changeData add 后从 pushData 里找刚写入的记录 id
  const created = findRecordByScheduleId(scheduleId);
  return {
    ok: true,
    recordId: created ? created.id : "",
    message: `已注册定时发布：${publishAtText}`,
  };
}

function unregisterSchedule(event, payload) {
  const scheduleId = String((payload && payload.id) || "");
  if (!scheduleId) return { ok: false, message: "缺少排期 id" };
  const existing = findRecordByScheduleId(scheduleId);
  if (existing && existing.publishStatus === "scheduled") {
    changeData({
      fileName: "pushData",
      type: "update",
      item: {
        id: existing.id,
        date: existing.date,
        publishStatus: "cancelled",
        lastPublishMessage: "排期已取消",
        lastPublishAt: Date.now(),
      },
    });
  }
  return { ok: true };
}

function querySchedule(event, payload) {
  const scheduleId = String((payload && payload.id) || "");
  if (!scheduleId) return { ok: false, message: "缺少排期 id" };
  const record = findRecordByScheduleId(scheduleId);
  return {
    ok: true,
    record: record
      ? {
          publishStatus: record.publishStatus,
          lastPublishMessage: record.lastPublishMessage,
          lastPublishAt: record.lastPublishAt,
          scheduledPublishAtText: record.scheduledPublishAtText,
        }
      : null,
  };
}

/**
 * 立即发布：先按常规路径注册一条定时记录（scheduledPublishAt 设为未来 30 分钟，
 * 防止调度器在异步发布期间误判到期重复执行），随后立即手动触发执行。
 */
async function publishNow(event, payload) {
  const scheduleId = String((payload && payload.id) || "");
  if (!scheduleId) return { ok: false, message: "缺少排期 id" };
  let record = findRecordByScheduleId(scheduleId);
  if (!record || record.publishStatus !== "scheduled") {
    const reg = registerSchedule(event, {
      ...payload,
      publishAtText: formatPublishAt(Date.now() + 30 * 60 * 1000),
    });
    if (!reg.ok) return reg;
    record = findRecordByScheduleId(scheduleId);
  }
  if (!record) return { ok: false, message: "未找到可执行的发布记录" };
  // 不阻塞渲染层等待发布完成；结果会写回 pushData，页面轮询刷新可见
  executeScheduledRecordAsync(record).catch((e) => {
    console.error("[schedulePlanner] 立即发布失败:", e && e.message);
  });
  return { ok: true, message: "已触发发布，进度见排期状态" };
}

let registered = false;
export function registerSchedulePlannerIpc() {
  if (registered) return;
  registered = true;
  ipcMain.handle("schedule:register", registerSchedule);
  ipcMain.handle("schedule:unregister", unregisterSchedule);
  ipcMain.handle("schedule:query", querySchedule);
  ipcMain.handle("schedule:publish-now", publishNow);
}
