import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Create a Node-based fake CLI executable.
 * Windows cannot spawn an extensionless Node script or a shebang file directly,
 * so tests use a .js shim there and the runner invokes it through process.execPath.
 * POSIX keeps the executable script form.
 */
export async function createFakeBin(dir, baseName, source) {
  if (process.platform !== 'win32') {
    const bin = path.join(dir, baseName);
    await writeFile(bin, source, 'utf8');
    await chmod(bin, 0o755);
    return bin;
  }

  const script = path.join(dir, `${baseName}.js`);
  await writeFile(script, source, 'utf8');
  return script;
}
