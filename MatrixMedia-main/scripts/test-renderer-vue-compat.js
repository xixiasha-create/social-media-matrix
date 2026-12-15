"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const webpack = require("webpack");

// 使用真实 webpack 配置构建 Pinia，执行产物验证桥接与 store 初始化。
// 普通 require('vue-demi') 只检查 CJS，无法发现 renderer 的 ESM 入口被打错。
process.env.NODE_ENV = "production";
const rendererConfig = require("../.electron-vue/webpack.renderer.config");
const mainConfig = require("../.electron-vue/webpack.main.config");
const root = path.resolve(__dirname, "..");
const outDir = fs.mkdtempSync(path.join(root, "test/.cache/vue-compat-"));

async function main() {
  try {
    const adapter = rendererConfig.resolve.alias["vue-demi$"];
    assert.ok(adapter.endsWith(path.join("v2.7", "index.mjs")));
    assert.ok(
      mainConfig.plugins.some((plugin) =>
        plugin.definitions?.["process.env.NODE_ENV"] === '"production"'
      ),
      "production 主进程必须固定 NODE_ENV，即使保留 console"
    );
    const entry = path.join(outDir, "entry.cjs");
    fs.writeFileSync(entry, `
      const bridge = require("vue-demi");
      const { createPinia, defineStore, setActivePinia } = require("pinia");
      setActivePinia(createPinia());
      const useStore = defineStore("smoke", {
        state: () => ({ count: 1 }),
        actions: { increment() { this.count += 1; } },
      });
      const store = useStore();
      store.increment();
      module.exports = {
        isVue2: bridge.isVue2,
        isVue3: bridge.isVue3,
        hasInjectionContext: typeof bridge.hasInjectionContext,
        count: store.count,
      };
    `);
    await new Promise((resolve, reject) => {
      const compiler = webpack({
        mode: "production",
        target: "node",
        entry,
        resolve: rendererConfig.resolve,
        output: {
          path: outDir,
          filename: "bundle.cjs",
          library: { type: "commonjs2" },
        },
      });
      compiler.run((error, stats) => {
        compiler.close(() => {
          if (error) reject(error);
          else if (stats.hasErrors()) reject(new Error(stats.toString()));
          else resolve();
        });
      });
    });
    assert.deepStrictEqual(require(path.join(outDir, "bundle.cjs")), {
      isVue2: true,
      isVue3: false,
      hasInjectionContext: "function",
      count: 2,
    });
    console.log("renderer-vue-compat: Vue 2.7 ESM 桥接、Pinia store 与 production 启动模式通过");
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
