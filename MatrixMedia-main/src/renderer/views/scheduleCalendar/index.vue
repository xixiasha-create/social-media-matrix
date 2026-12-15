<template>
  <div class="page-shell schedule-calendar-page">
    <div class="page-header schedule-header">
      <h2 class="page-title">排期日历</h2>
      <div class="page-desc">
        内容排期 → 到点自动发布到平台（由本机 yiot 登录态执行）
      </div>
      <div class="header-actions">
        <el-button
          type="primary"
          icon="el-icon-plus"
          @click="openCreate"
        >新增排期</el-button>
      </div>
    </div>

    <el-row :gutter="16">
      <el-col :span="15">
        <el-card shadow="never">
          <el-calendar v-model="selectedDate">
            <template #dateCell="{ date, data }">
              <div class="calendar-cell" :class="{ 'is-today': data.isSelected }">
                <span class="day-num">{{ Number(data.day.split("-")[2]) }}</span>
                <div v-if="byDate[data.day]" class="cell-badges">
                  <span
                    v-for="(s, i) in byDate[data.day].slice(0, 3)"
                    :key="s.id"
                    class="cell-badge"
                    :class="`badge-${s.status}`"
                  >{{ (s.publishTime || "").slice(0, 5) }} {{ s.title }}</span>
                  <span v-if="byDate[data.day].length > 3" class="cell-more">
                    +{{ byDate[data.day].length - 3 }}
                  </span>
                </div>
              </div>
            </template>
          </el-calendar>
        </el-card>
      </el-col>

      <el-col :span="9">
        <el-card
          shadow="never"
          class="day-schedule-card"
        >
          <div slot="header" class="card-header">
            <span>{{ selectedDate }} 排期（{{ dayItems.length }} 条）</span>
          </div>

          <el-empty v-if="!dayItems.length" description="这一天还没有排期" />

          <div v-for="s in dayItems" :key="s.id" class="schedule-item">
            <div class="schedule-item-head">
              <el-tag size="mini" :type="statusTagType(s)" effect="plain">
                {{ statusText(s) }}
              </el-tag>
              <span class="schedule-time">{{ (s.publishTime || "").slice(0, 5) }}</span>
              <span class="schedule-title">{{ s.title }}</span>
            </div>
            <div class="schedule-item-body">
              <el-tag size="mini" type="info" effect="plain">{{ s.phone || "未分组" }}</el-tag>
              <el-tag size="mini" effect="plain">{{ s.pt || "抖音" }}</el-tag>
              <el-tag v-if="s.product" size="mini" type="warning" effect="plain">{{ s.product }}</el-tag>
              <span v-if="s.description" class="schedule-desc">{{ s.description.slice(0, 50) }}{{ s.description.length > 50 ? "…" : "" }}</span>
            </div>
            <div v-if="s.publishMessage" class="schedule-item-msg">
              {{ s.publishMessage }}
            </div>
            <div class="schedule-item-actions">
              <el-button
                type="text"
                size="mini"
                icon="el-icon-video-play"
                :loading="publishingId === s.id"
                @click="publishNow(s)"
              >立即发布</el-button>
              <el-button type="text" size="mini" icon="el-icon-edit" @click="openEdit(s)">编辑</el-button>
              <el-popconfirm title="确认删除该排期？" @confirm="remove(s)">
                <el-button slot="reference" type="text" size="mini" icon="el-icon-delete" class="text-danger">删除</el-button>
              </el-popconfirm>
            </div>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <el-dialog
      :title="form.id ? '编辑排期' : '新增排期'"
      :visible.sync="dialogVisible"
      width="560px"
      append-to-body
      :close-on-click-modal="false"
    >
      <el-form label-width="90px" size="small">
        <el-form-item label="标题" required>
          <el-input v-model="form.title" maxlength="100" placeholder="发布标题（可用 AI 生成）" />
        </el-form-item>
        <el-form-item label="正文/简介">
          <el-input
            v-model="form.description"
            type="textarea"
            :rows="4"
            placeholder="视频简介 / 口播正文（可用 AI 生成）"
          />
        </el-form-item>
        <el-form-item label="标签">
          <el-input v-model="form.tags" placeholder="话题标签，空格或逗号分隔（可用 AI 生成）" />
        </el-form-item>
        <el-form-item label="发布分组" required>
          <el-select v-model="form.phone" filterable allow-create style="width: 100%" placeholder="选择账号分组">
            <el-option v-for="g in groups" :key="g" :label="g" :value="g" />
          </el-select>
        </el-form-item>
        <el-form-item label="平台">
          <el-select v-model="form.pt" style="width: 100%">
            <el-option label="抖音" value="抖音" />
            <el-option label="快手" value="快手" />
            <el-option label="视频号" value="视频号" />
            <el-option label="小红书" value="小红书" />
            <el-option label="哔哩哔哩" value="哔哩哔哩" />
            <el-option label="百家号" value="百家号" />
            <el-option label="头条" value="头条" />
            <el-option label="番茄视频" value="番茄视频" />
          </el-select>
        </el-form-item>
        <el-form-item label="视频文件" required>
          <el-input v-model="form.filePath" placeholder="本地视频绝对路径（如 D:\videos\a.mp4）" />
        </el-form-item>
        <el-form-item label="发布日期" required>
          <el-date-picker
            v-model="form.publishDate"
            type="date"
            value-format="yyyy-MM-dd"
            style="width: 100%"
            placeholder="选择日期"
          />
        </el-form-item>
        <el-form-item label="发布时间" required>
          <el-time-picker
            v-model="form.publishTime"
            format="HH:mm"
            value-format="HH:mm"
            style="width: 100%"
            placeholder="选择时间"
          />
        </el-form-item>
        <el-form-item label="AI 生成">
          <div class="ai-row">
            <el-input
              v-model="aiHint"
              type="textarea"
              :rows="2"
              placeholder="给 AI 的补充要求，如：产品是白番茄烟酰胺饮，面向熬夜党，语气亲切"
            />
          </div>
          <div class="ai-buttons">
            <el-button size="mini" icon="el-icon-magic-stick" :loading="aiLoading === 'title'" @click="aiGenerate('title')">生成标题</el-button>
            <el-button size="mini" icon="el-icon-magic-stick" :loading="aiLoading === 'body'" @click="aiGenerate('body')">生成正文</el-button>
            <el-button size="mini" icon="el-icon-magic-stick" :loading="aiLoading === 'tags'" @click="aiGenerate('tags')">生成标签</el-button>
          </div>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.note" placeholder="选填" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" size="small" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script>
import { ipcRenderer } from "electron";
import moment from "moment";
import dataRequest from "@/utils/dataRequest";

const STATUS_TEXT = {
  pending: "待发布",
  scheduled: "已定时",
  publishing: "发布中",
  success: "已发布",
  failed: "发布失败",
  abnormal: "异常",
  cancelled: "已取消",
  login_required: "需重新登录",
  expired: "已过期",
};

function flattenData(data) {
  const rows = [];
  Object.keys(data || {}).forEach((date) => {
    (data[date] || []).forEach((item) => {
      if (item && item.id) rows.push({ ...item, date });
    });
  });
  return rows;
}

export default {
  name: "ScheduleCalendar",
  data() {
    return {
      selectedDate: moment().format("YYYY-MM-DD"),
      schedules: [],
      pushMap: {},
      groups: [],
      dialogVisible: false,
      saving: false,
      publishingId: null,
      aiLoading: null,
      aiHint: "",
      form: this.emptyForm(),
    };
  },
  computed: {
    byDate() {
      const map = {};
      this.schedules.forEach((s) => {
        const key = s.publishDate || s.date;
        (map[key] = map[key] || []).push(s);
      });
      Object.keys(map).forEach((k) =>
        map[k].sort((a, b) => String(a.publishTime || "").localeCompare(String(b.publishTime || "")))
      );
      return map;
    },
    dayItems() {
      return this.byDate[this.selectedDate] || [];
    },
  },
  mounted() {
    this.load();
  },
  methods: {
    emptyForm() {
      return {
        id: "",
        title: "",
        description: "",
        tags: "",
        phone: "",
        pt: "抖音",
        filePath: "",
        publishDate: moment().format("YYYY-MM-DD"),
        publishTime: "19:30",
        note: "",
      };
    },
    statusText(s) {
      const st = this.pushMap[s.id] ? this.pushMap[s.id].publishStatus : s.status;
      return STATUS_TEXT[st] || st || "待发布";
    },
    statusTagType(s) {
      const st = this.pushMap[s.id] ? this.pushMap[s.id].publishStatus : s.status;
      if (st === "success") return "success";
      if (st === "failed" || st === "abnormal" || st === "login_required" || st === "expired") return "danger";
      if (st === "scheduled") return "primary";
      if (st === "publishing") return "warning";
      return "info";
    },
    async load() {
      try {
        const [sch, push, acc] = await Promise.all([
          dataRequest({ type: "get", fileName: "schedule" }),
          dataRequest({ type: "get", fileName: "pushData" }),
          dataRequest({ type: "get", fileName: "account" }),
        ]);
        const scheduleRows = flattenData(sch.data || {});
        scheduleRows.sort(
          (a, b) =>
            String(a.publishDate || "").localeCompare(String(b.publishDate || "")) ||
            String(a.publishTime || "").localeCompare(String(b.publishTime || ""))
        );
        this.schedules = scheduleRows;
        const map = {};
        flattenData(push.data || {}).forEach((r) => {
          if (r.scheduleId && (!map[r.scheduleId] || (r.lastPublishAt || 0) >= (map[r.scheduleId].lastPublishAt || 0))) {
            map[r.scheduleId] = r;
          }
        });
        this.pushMap = map;
        const accRows = flattenData(acc.data || {});
        const groupSet = new Set(accRows.map((a) => a.group || a.phone).filter(Boolean));
        this.groups = Array.from(groupSet);
      } catch (e) {
        this.$message.error("加载排期失败：" + (e && e.message ? e.message : e));
      }
    },
    openCreate() {
      this.form = this.emptyForm();
      this.aiHint = "";
      this.dialogVisible = true;
    },
    openEdit(s) {
      this.form = {
        id: s.id,
        title: s.title || "",
        description: s.description || "",
        tags: s.tags || "",
        phone: s.phone || "",
        pt: s.pt || "抖音",
        filePath: s.filePath || "",
        publishDate: s.publishDate || s.date || "",
        publishTime: (s.publishTime || "19:30").slice(0, 5),
        note: s.note || "",
      };
      this.aiHint = "";
      this.dialogVisible = true;
    },
    async save() {
      if (!this.form.title || !this.form.filePath || !this.form.publishDate || !this.form.publishTime || !this.form.phone) {
        this.$message.warning("请填写标题、视频文件、发布分组、日期和时间");
        return;
      }
      this.saving = true;
      try {
        const item = {
          ...this.form,
          publishTime: String(this.form.publishTime || "").length === 5 ? this.form.publishTime + ":00" : this.form.publishTime,
          status: "pending",
          updatedAt: Date.now(),
        };
        if (!item.id) {
          const r = await dataRequest({ type: "add", fileName: "schedule", item: { date: item.publishDate, ...item } });
          if (!r || r.code !== 200) throw new Error((r && r.message) || "写入失败");
          item.id = String(r.id || r.itemId || "");
          if (!item.id) {
            // changeData 未回传 id：重新拉取匹配
            const sch = await dataRequest({ type: "get", fileName: "schedule" });
            const rows = flattenData(sch.data || {});
            const hit = rows.find(
              (x) => x.title === item.title && x.publishDate === item.publishDate && x.publishTime === item.publishTime && !x.id?.toString().startsWith?.("zs-") && x.updatedAt === item.updatedAt
            );
            if (!hit) throw new Error("新增成功但未能取回记录 id，请刷新后确认");
            item.id = hit.id;
          }
        } else {
          const r = await dataRequest({ type: "update", fileName: "schedule", item: { id: item.id, date: item.publishDate, ...item } });
          if (!r || r.code !== 200) throw new Error((r && r.message) || "更新失败");
        }

        // 注册/取消定时发布任务
        if (item.status === "pending") {
          const reg = await ipcRenderer.invoke("schedule:register", {
            id: item.id,
            title: item.title,
            description: item.description,
            tags: item.tags,
            phone: item.phone,
            pt: item.pt,
            filePath: item.filePath,
            publishAtText: `${item.publishDate} ${item.publishTime}`,
          });
          if (!reg.ok) this.$message.warning(reg.message || "定时任务注册失败");
        }
        this.$message.success("排期已保存");
        this.dialogVisible = false;
        await this.load();
      } catch (e) {
        this.$message.error("保存失败：" + (e && e.message ? e.message : e));
      } finally {
        this.saving = false;
      }
    },
    async remove(s) {
      try {
        await ipcRenderer.invoke("schedule:unregister", { id: s.id });
        await dataRequest({ type: "delete", fileName: "schedule", item: { id: s.id, date: s.date } });
        this.$message.success("已删除");
        await this.load();
      } catch (e) {
        this.$message.error("删除失败：" + (e && e.message ? e.message : e));
      }
    },
    async publishNow(s) {
      this.publishingId = s.id;
      try {
        const r = await ipcRenderer.invoke("schedule:publish-now", {
          id: s.id,
          title: s.title,
          description: s.description,
          tags: s.tags,
          phone: s.phone,
          pt: s.pt,
          filePath: s.filePath,
        });
        this.$message.info(r.message || "已触发发布");
        setTimeout(() => this.load(), 2000);
      } catch (e) {
        this.$message.error("触发失败：" + (e && e.message ? e.message : e));
      } finally {
        this.publishingId = null;
      }
    },
    async aiGenerate(kind) {
      const context = {
        title: this.form.title,
        body: this.form.description,
        tags: String(this.form.tags || "")
          .split(/[\s,，]+/)
          .filter(Boolean),
        name: (this.form.filePath || "").split(/[\\/]/).pop() || "",
        hint: this.aiHint,
      };
      this.aiLoading = kind;
      try {
        const r = await ipcRenderer.invoke("ai:generate", {
          kind,
          context,
          requestId: `schedule-${kind}-${Date.now()}`,
        });
        if (!r || !r.value) throw new Error("AI 未返回内容");
        if (kind === "title") this.form.title = r.value;
        else if (kind === "body") this.form.description = r.value;
        else this.form.tags = r.value;
        this.$message.success("AI 生成完成");
      } catch (e) {
        this.$message.error("AI 生成失败：" + (e && e.message ? e.message : e));
      } finally {
        this.aiLoading = null;
      }
    },
  },
};
</script>

<style scoped>
.page-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}
.header-actions {
  margin-left: auto;
}
.calendar-cell {
  min-height: 56px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.day-num {
  font-size: 12px;
  color: #606266;
}
.cell-badges {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cell-badge {
  font-size: 11px;
  line-height: 16px;
  padding: 0 4px;
  border-radius: 3px;
  background: #ecf5ff;
  color: #409eff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.badge-success {
  background: #f0f9eb;
  color: #67c23a;
}
.badge-failed {
  background: #fef0f0;
  color: #f56c6c;
}
.cell-more {
  font-size: 11px;
  color: #909399;
}
.day-schedule-card {
  min-height: 480px;
}
.schedule-item {
  border-bottom: 1px dashed #ebeef5;
  padding: 8px 0;
}
.schedule-item:last-child {
  border-bottom: none;
}
.schedule-item-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.schedule-time {
  color: #909399;
  font-size: 12px;
}
.schedule-title {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.schedule-item-body {
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.schedule-desc {
  font-size: 12px;
  color: #909399;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.schedule-item-msg {
  margin-top: 4px;
  font-size: 12px;
  color: #e6a23c;
}
.schedule-item-actions {
  margin-top: 4px;
}
.text-danger {
  color: #f56c6c;
}
.ai-row {
  width: 100%;
  margin-bottom: 8px;
}
.ai-buttons {
  display: flex;
  gap: 8px;
}
</style>
