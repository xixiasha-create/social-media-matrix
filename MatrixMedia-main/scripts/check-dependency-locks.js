"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function checkDependencyLocks(root, { installed = false } = {}) {
  for (const directory of [".", "mcp"]) {
    const base = path.resolve(root, directory);
    const manifest = JSON.parse(fs.readFileSync(path.join(base, "package.json"), "utf8"));
    const lock = JSON.parse(fs.readFileSync(path.join(base, "package-lock.json"), "utf8"));
    const lockedManifest = lock.packages?.[""];
    assert.ok(lockedManifest, `${directory}: 缺少 npm 锁文件根节点`);
    assert.equal(lock.name, manifest.name, `${directory}: 锁文件包名未同步`);
    assert.equal(lock.version, manifest.version, `${directory}: 锁文件版本未同步`);

    for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
      assert.deepEqual(
        lockedManifest[section] || {},
        manifest[section] || {},
        `${directory}: ${section} 与 package-lock.json 不一致，请同步锁文件`
      );
      for (const name of Object.keys(manifest[section] || {})) {
        const entry = lock.packages[`node_modules/${name}`];
        assert.ok(entry?.version, `${directory}: 锁文件缺少 ${name}`);
        if (installed) {
          const local = JSON.parse(
            fs.readFileSync(path.join(base, "node_modules", name, "package.json"), "utf8")
          );
          assert.equal(
            local.version,
            entry.version,
            `${directory}: ${name} 实际安装版本与锁文件不一致`
          );
        }
      }
    }
  }
}

module.exports = { checkDependencyLocks };

if (require.main === module) {
  try {
    checkDependencyLocks(path.join(__dirname, ".."), {
      installed: process.argv.includes("--installed"),
    });
    console.log("根项目与 MCP 的依赖声明、npm 锁文件一致" +
      (process.argv.includes("--installed") ? "，实际安装版本一致" : ""));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
