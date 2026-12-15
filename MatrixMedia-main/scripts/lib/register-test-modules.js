"use strict";

// 业务源码交给 webpack 编译；直接运行的测试在 Node 20 下也需显式转换 ESM。
// 仅处理 src，避免改动测试桩、第三方依赖和 Electron 的模块加载行为。
const path = require("path");
const sourceRoot = path.resolve(__dirname, "../../src") + path.sep;

require("@babel/register")({
  babelrc: false,
  configFile: false,
  extensions: [".js"],
  only: [(filename) => path.resolve(filename).startsWith(sourceRoot)],
  presets: [
    ["@babel/preset-env", { targets: { node: "20" }, modules: "commonjs" }],
  ],
});
