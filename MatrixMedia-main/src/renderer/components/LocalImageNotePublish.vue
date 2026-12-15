<template>
  <div>
    <el-dialog
      title="发布图文笔记（小红书）"
      :close-on-click-modal="false"
      :visible.sync="metaVisible"
      :close-on-press-escape="false"
      width="760px"
      @close="handleMetaClose"
    >
      <el-form label-width="96px" class="meta-form">
        <el-form-item label="图片">
          <el-button size="mini" @click="selectImages">选择图片（可多选）</el-button>
          <span class="tip">已选 {{ imagePaths.length }} 张，最多 18 张</span>
          <div class="image-list">
            <el-tag
              v-for="(p, i) in imagePaths"
              :key="p"
              size="mini"
              closable
              @close="removeImage(i)"
              >{{ baseName(p) }}</el-tag
            >
          </div>
        </el-form-item>
        <el-form-item label="标题">
          <el-input
            v-model="form.title"
            maxlength="20"
            show-word-limit
            placeholder="小红书标题最多 20 字"
          />
        </el-form-item>
        <el-form-item label="正文">
          <el-input
            v-model="form.body"
            type="textarea"
            :rows="8"
            placeholder="输入图文笔记正文"
          />
        </el-form-item>
        <el-form-item label="标签">
          <el-select
            v-model="tags"
            multiple
            filterable
            allow-create
            default-first-option
            no-data-text="输入标签后回车"
            placeholder="输入标签，回车添加"
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <div slot="footer" class="dialog-footer">
        <el-button @click="metaVisible = false">取消</el-button>
        <el-button type="primary" @click="onMetaNext">下一步</el-button>
      </div>
    </el-dialog>

    <el-dialog
      title="选择小红书账号并发布"
      :close-on-click-modal="false"
      :visible.sync="platformVisible"
      :close-on-press-escape="false"
      width="760px"
      @close="handlePlatformClose"
    >
      <el-form class="article-form">
        <el-form-item label="显示发布过程">
          <el-switch
            v-model="thisShow"
            active-text="显示"
            inactive-text="不显示"
          />
        </el-form-item>
        <el-form-item v-if="thisShow" label="发布后关窗">
          <el-switch v-model="closeWindow" active-text="关闭" inactive-text="不关闭" />
        </el-form-item>
      </el-form>

      <el-divider content-position="left">小红书账号选择</el-divider>
      <el-tree
        v-if="treeData.length > 0"
        ref="tree"
        :data="treeData"
        node-key="id"
        show-checkbox
        default-expand-all
        :props="defaultProps"
      >
        <span class="custom-tree-node" slot-scope="{ data }">
          <template v-if="!data.url">
            <span>{{ data.title }}</span>
            <el-button size="mini" type="text" @click.stop="verifyLogin(data)"
              >验证登录</el-button
            >
          </template>
          <template v-else>
            <span>{{ data.phone }}</span>
            <span :style="{ color: data.loggedIn ? 'green' : 'red' }">
              <span v-if="data.loggedIn" @click="reLogin(data)">登录√</span>
              <span v-else @click="reLogin(data)">❌重新登录</span>
            </span>
          </template>
        </span>
      </el-tree>
      <el-empty v-else description="请先添加小红书平台账号" />

      <div slot="footer" class="dialog-footer">
        <el-button @click="platformVisible = false">取消</el-button>
        <el-button type="primary" @click="handleBatchPublish">发布</el-button>
      </div>
    </el-dialog>
  </div>
</template>

<script>
import { ipcRenderer } from "electron";
import moment from "moment";
import dataRequest from "@/utils/dataRequest";
import openLoginWindow from "@/utils/openLoginWindow";
import imageNoteConfig from "@/utils/imageNoteConfig";
import {
  accountLoginFlagNameOf,
  buildAccountPartitionOf,
  recordAccountKeyOf,
  recordGroupOf,
  recordAccountNameOf,
} from "../../shared/accountIdentity.js";
import {
  setAccountLoginFlag,
  clearAccountLoginFlag,
  isAccountLoginFlagSet,
} from "@/utils/accountLoginFlag";
import {
  IMAGE_NOTE_PT,
  IMAGE_NOTE_CONTENT_TYPE,
  imageNoteSelectedFile,
  normalizeImagePaths,
  normalizeImageNoteTags,
} from "../../shared/imageNote.js";

function baseName(p) {
  const s = String(p || "").replace(/\\/g, "/");
  return s.split("/").pop() || s;
}

export default {
  name: "LocalImageNotePublish",
  data() {
    return {
      metaVisible: false,
      platformVisible: false,
      imagePaths: [],
      form: { title: "", body: "" },
      tags: [],
      thisShow: false,
      closeWindow: true,
      treeData: [],
      taskHandlers: new Map(),
      defaultProps: { children: "children", label: "title" },
    };
  },
  mounted() {
    this._onGetCookieDone = (event, data) => {
      const handler = this.taskHandlers.get(data.taskId);
      if (handler) {
        handler(data);
        this.taskHandlers.delete(data.taskId);
      }
    };
    ipcRenderer.on("getCookie-done", this._onGetCookieDone);
    this._onPublishDone = (event, data) => {
      const handler = this.taskHandlers.get(data.taskId);
      if (handler) {
        handler(data);
        this.taskHandlers.delete(data.taskId);
      }
    };
    ipcRenderer.on("puppeteerFile-done", this._onPublishDone);
  },
  beforeDestroy() {
    if (this._onGetCookieDone) {
      ipcRenderer.removeListener("getCookie-done", this._onGetCookieDone);
    }
    if (this._onPublishDone) {
      ipcRenderer.removeListener("puppeteerFile-done", this._onPublishDone);
    }
  },
  methods: {
    baseName,
    open() {
      this.imagePaths = [];
      this.form = { title: "", body: "" };
      this.tags = [];
      this.thisShow = false;
      this.closeWindow = true;
      this.metaVisible = true;
    },
    async selectImages() {
      const paths = await ipcRenderer.invoke("dialog:openImageFiles");
      const list = normalizeImagePaths(paths);
      if (!list.length) return;
      if (this.imagePaths.length + list.length > 18) {
        this.$message.warning("小红书图文笔记最多 18 张图片");
        return;
      }
      this.imagePaths = [...new Set([...this.imagePaths, ...list])];
      if (!this.form.title) this.form.title = baseName(this.imagePaths[0]).replace(/\.[^.]+$/, "");
    },
    removeImage(index) {
      this.imagePaths.splice(index, 1);
    },
    onMetaNext() {
      if (!this.imagePaths.length) {
        this.$message.warning("请选择至少 1 张图片");
        return;
      }
      if (!this.form.title || !this.form.title.trim()) {
        this.$message.warning("请填写标题");
        return;
      }
      if (!this.form.body || !this.form.body.trim()) {
        this.$message.warning("请填写正文");
        return;
      }
      this.loadAccounts();
      this.metaVisible = false;
      this.platformVisible = true;
      this.$nextTick(() => {
        if (this.$refs.tree) this.$refs.tree.setCheckedKeys([]);
      });
    },
    handleMetaClose() {
      if (!this.platformVisible) this.metaVisible = false;
    },
    handlePlatformClose() {
      if (!this.metaVisible) this.platformVisible = false;
    },
    loadAccounts() {
      try {
        const raw = localStorage.getItem("accountTree");
        const parsed = raw ? JSON.parse(raw) : {};
        this.treeData = this.formatAccountTree(parsed);
      } catch (e) {
        this.treeData = [];
        console.error("图文笔记账号树加载失败", e);
      }
    },
    formatAccountTree(rawTree) {
      return Object.keys(rawTree || {})
        .map((phone) => {
          const children = ((rawTree[phone] || {}).children || [])
            .filter(
              (child) =>
                child &&
                child.meta &&
                String(child.meta.pt || "").trim() === "小红书"
            )
            .map((child) => {
              const flag = accountLoginFlagNameOf(child.meta, child.meta.pt);
              let loggedIn = isAccountLoginFlagSet(flag);
              if (!loggedIn) {
                const cookies = document.cookie.split(";");
                loggedIn = cookies.some((c) => {
                  const [k, v] = c.trim().split("=");
                  return k === flag && v === "true";
                });
              }
              return {
                id: child.meta.id,
                pt: child.meta.pt,
                phone: child.meta.phone,
                group: recordGroupOf(child.meta),
                accountName: recordAccountNameOf(child.meta),
                accountKey: recordAccountKeyOf(child.meta),
                date: child.meta.date,
                url: child.meta.url,
                loggedIn,
              };
            });
          return { id: phone, title: phone, children };
        })
        .filter((group) => group.children.length > 0);
    },
    verifyLogin(parent) {
      (parent.children || []).forEach((child) => this.checkLoginStatus(child));
    },
    checkLoginStatus(item) {
      const taskId = Date.now() + Math.random();
      const partition = buildAccountPartitionOf(item, item.pt);
      ipcRenderer.send("getCookie", {
        taskId,
        partition,
        url: item.url,
        pt: item.pt,
        name: accountLoginFlagNameOf(item, item.pt),
      });
      this.taskHandlers.set(taskId, (data) => {
        const flag = data.flagName || accountLoginFlagNameOf(item, item.pt);
        if (data.success) {
          if (data.result) setAccountLoginFlag(flag, data.loginExpiresAtMs);
          else clearAccountLoginFlag(flag);
        } else {
          clearAccountLoginFlag(flag);
        }
      });
      setTimeout(() => this.loadAccounts(), 1000);
    },
    async reLogin(item) {
      const partition = buildAccountPartitionOf(item, item.pt);
      try {
        await openLoginWindow({ ...item, partition });
      } catch (e) {
        this.$message.error("打开发布窗口失败：" + (e?.message || e));
      }
      setTimeout(() => this.loadAccounts(), 2000);
    },
    buildImageNotePayload() {
      const title = this.form.title.trim();
      return {
        bookName: title,
        textType: "article", // 复用现有发布记录/回执同步逻辑
        contentType: IMAGE_NOTE_CONTENT_TYPE,
        data: {
          title,
          body: this.form.body.trim(),
          tags: normalizeImageNoteTags(this.tags).join(" "),
          imagePaths: [...this.imagePaths],
        },
        textOtherName: title,
        selectedFile: imageNoteSelectedFile(this.imagePaths),
      };
    },
    buildPushRecord(note, p, partition, currentDate) {
      const cfg = imageNoteConfig[IMAGE_NOTE_PT];
      return {
        bookName: note.bookName,
        textOtherName: note.textOtherName,
        textType: "article",
        contentType: IMAGE_NOTE_CONTENT_TYPE,
        pt: IMAGE_NOTE_PT,
        selectedFile: note.selectedFile,
        bt: note.data.title,
        bq: note.data.tags,
        content: note.data.body,
        imagePaths: note.data.imagePaths,
        useragent: cfg.useragent,
        phone: p.phone,
        group: p.group,
        accountName: p.accountName,
        accountKey: p.accountKey,
        partition,
        url: cfg.listIndex,
        uploadUrl: cfg.upload,
        date: currentDate,
        publishMode: "publish",
        publishAttemptCount: 1,
        republishCount: 0,
        publishSuccessCount: 0,
        publishFailCount: 0,
        publishStatus: "publishing",
        lastPublishMessage: "等待发布结果",
        lastPublishAt: Date.now(),
      };
    },
    async handleBatchPublish() {
      const checked = this.$refs.tree ? this.$refs.tree.getCheckedNodes(true) : [];
      const accounts = checked.filter(
        (item) => item.url && String(item.pt || "").trim() === "小红书"
      );
      if (!accounts.length) {
        this.$message.warning("请选择小红书账号");
        return;
      }
      const note = this.buildImageNotePayload();
      const currentDate = moment().format("YYYY-MM-DD");
      const cfg = imageNoteConfig[IMAGE_NOTE_PT];

      for (const p of accounts) {
        const partition = buildAccountPartitionOf(p, p.pt);
        const taskId = Date.now() + Math.random();
        const task = {
          ...p,
          taskId,
          ...note,
          pt: IMAGE_NOTE_PT,
          url: cfg.upload,
          useragent: cfg.useragent,
          show: this.thisShow,
          closeWindowAfterPublish: this.thisShow ? this.closeWindow : true,
          useRealBrowser: false, // 图文不走视频的真实 Chrome 回退链路
          partition,
          date: currentDate,
        };
        this.taskHandlers.set(taskId, () => this.$emit("published"));

        await dataRequest({
          type: "add",
          fileName: "pushData",
          item: this.buildPushRecord(note, p, partition, currentDate),
        });
        ipcRenderer.send("puppeteerFile", JSON.parse(JSON.stringify(task)));
      }
      this.platformVisible = false;
      this.$message.success(`已提交 ${accounts.length} 个图文发布任务`);
    },
  },
};
</script>

<style scoped>
.tip {
  margin-left: 10px;
  color: #909399;
  font-size: 12px;
}
.image-list {
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
