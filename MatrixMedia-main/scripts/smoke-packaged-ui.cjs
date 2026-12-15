"use strict";

// 由 Electron 运行，直接加载 app.asar 中的真实主进程与渲染进程。
// 隔离用户目录与文档目录，不读取/修改真实账号，也不执行发布。
const { app, session } = require("electron");
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const archive = path.resolve(process.argv[2]);
const output = path.resolve(process.argv[3]);
fs.mkdirSync(output, { recursive: true });
const profile = fs.mkdtempSync(path.join(output, "profile-"));
for (const name of ["userData", "documents", "logs", "sessionData"]) {
  const directory = path.join(profile, name);
  fs.mkdirSync(directory);
  app.setPath(name, directory);
}
app.setAppPath(archive);

const errors = [];
const loaded = [];
let mainWindow;
let finished = false;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reportPath = path.join(output, "report.json");
function finish(error) {
  if (finished) return;
  finished = true;
  const result = {
    ok: !error,
    archive,
    profile,
    electron: process.versions.electron,
    pages: loaded,
    rendererErrors: errors,
    ...(error ? { error: error.stack || String(error) } : {}),
  };
  fs.writeFileSync(reportPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  app.exit(error ? 1 : 0);
}

process.on("uncaughtException", finish);
process.on("unhandledRejection", finish);
app.on("ready", () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url);
    callback({
      cancel: /^https?:$/.test(url.protocol) &&
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname),
    });
  });
});
app.on("browser-window-created", (_event, win) => {
  win.webContents.on("console-message", (_event, level, message) => {
    if (level === 3 && /Uncaught|TypeError|ReferenceError|SyntaxError|Error in/.test(message)) {
      errors.push(message);
    }
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    finish(new Error(`渲染进程退出：${JSON.stringify(details)}`));
  });
  win.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (isMainFrame && code !== -3) finish(new Error(`页面加载失败：${code} ${description} ${url}`));
  });
  win.webContents.on("did-finish-load", async () => {
    if (mainWindow || !win.webContents.getURL().includes("index.html")) return;
    mainWindow = win;
    try {
      for (const [route, label] of [
        ["/data-stats", "所有账号"],
        ["/schedule-calendar", "排期日历"],
        ["/video-manager", "视频管理"],
        ["/project-detail", "项目详情"],
      ]) {
        if (loaded.length) {
          await win.webContents.executeJavaScript(`location.hash = ${JSON.stringify("#" + route)}`);
        }
        let state;
        for (let attempt = 0; attempt < 100; attempt++) {
          state = await win.webContents.executeJavaScript(`({
            url: location.href,
            text: document.body.innerText,
            menuCount: document.querySelectorAll(".el-menu-item").length,
            visible: !!document.querySelector("#app") &&
              document.querySelector("#app").getBoundingClientRect().height > 100
          })`);
          if (state.url.includes("#" + route) && state.text.includes(label) && state.visible) break;
          await delay(150);
        }
        assert.ok(state.url.startsWith(pathToFileURL(archive).href), "必须加载安装包文件");
        assert.ok(state.url.includes("#" + route), `路由未进入 ${route}`);
        assert.ok(state.visible && state.text.includes(label), `页面未显示：${label}`);
        assert.ok(state.menuCount > 0, "侧栏菜单必须可见");
        // 自动更新提示与本次启动测试无关，仅关闭隔离测试配置中的提示。
        await win.webContents.executeJavaScript(`(() => {
          for (const dialog of document.querySelectorAll(".el-dialog__wrapper")) {
            if (!dialog.innerText.includes("发现新版本")) continue;
            const dismiss = Array.from(dialog.querySelectorAll("button"))
              .find(button => button.innerText.trim() === "暂不更新");
            if (dismiss) dismiss.click();
          }
        })()`);
        await delay(400);
        const screenshot = path.join(output, route.slice(1) + ".png");
        fs.writeFileSync(screenshot, (await win.webContents.capturePage()).toPNG());
        loaded.push({ route, label, menuCount: state.menuCount, screenshot });
        await delay(300);
      }
      assert.deepStrictEqual(errors, [], "启动与切换页面不能产生渲染异常");
      finish();
    } catch (error) {
      finish(error);
    }
  });
});
setTimeout(() => finish(new Error("界面验收超时")), 45000);

require(path.join(archive, "dist/electron/main.js"));
