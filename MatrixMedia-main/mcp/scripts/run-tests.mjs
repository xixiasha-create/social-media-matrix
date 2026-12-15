import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Node 20 的测试入口不展开通配符，Windows 的命令行也不会代为展开。
const testsDir = new URL('../tests/', import.meta.url);
const tests = readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => fileURLToPath(new URL(name, testsDir)));

if (tests.length === 0) {
  throw new Error('没有找到 MCP 测试文件');
}

const result = spawnSync(process.execPath, ['--test', ...tests], {
  stdio: 'inherit',
});
if (result.error) {
  console.error(result.error);
}
process.exitCode = result.status ?? 1;
