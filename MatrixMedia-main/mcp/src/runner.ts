import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CliResult {
  exitCode: number;
  jsonLines: unknown[];
  stderr: string;
  lastJson: unknown | null;
}

const VERSION_NOISE = /^\d+\.\d+\.\d+/;
const DEVTOOLS_NOISE = /^DevTools listening/;
// dev 构建（无 terser drop_console）会把 [startup] 日志打到 stdout，安装版没有——一并过滤
const STARTUP_NOISE = /^\[startup\]/;
const TIMEOUT_MS = 2400000;

function isNoiseLine(line: string): boolean {
  const trimmed = line.trim();
  return VERSION_NOISE.test(trimmed) || DEVTOOLS_NOISE.test(trimmed) || STARTUP_NOISE.test(trimmed);
}

function stripNoiseLines(raw: string): string {
  return raw
    .split('\n')
    .filter(line => !isNoiseLine(line))
    .join('\n')
    .trim();
}

export interface RunCliOptions {
  onProgress?: (elapsed: number) => void;
  progressIntervalMs?: number; // default 30000
}

export const NOT_INSTALLED_MESSAGE =
  '未找到 yiot 桌面端。请先安装 yiot 桌面应用。' +
  '已安装但仍提示此错误时，可设置环境变量 MATRIXMEDIA_BIN 指向 yiot 可执行文件。';

interface ResolvedCommand {
  command: string;
  prefixArgs: string[];
  cwd: string | undefined;
  env: NodeJS.ProcessEnv;
}

function commandForExecutable(executable: string, env: NodeJS.ProcessEnv): ResolvedCommand {
  if (/\.(?:c?js|mjs)$/i.test(executable)) {
    return {
      command: process.execPath,
      prefixArgs: [executable, 'cli'],
      cwd: undefined,
      env,
    };
  }
  return { command: executable, prefixArgs: ['cli'], cwd: undefined, env };
}

function findOnPath(name: string): string | null {
  const pathValue = process.env.PATH ?? '';
  const dirs = pathValue
    .split(path.delimiter)
    .map(entry => entry.trim() ? entry : process.cwd());
  const extensions =
    process.platform === 'win32'
      ? ['', ...(process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD')
          .split(';')
          .map(ext => ext.trim())
          // .cmd/.bat require a shell and cannot forward arbitrary args safely.
          // Current app builds ship .exe; Node JS shims are handled explicitly.
          .filter(ext => ext && !['.BAT', '.CMD'].includes(ext.toUpperCase()))]
      : [''];
  for (const dir of dirs) {
    for (const extension of extensions) {
      const candidate = path.join(dir, name + extension);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        /* keep looking */
      }
    }
  }
  return null;
}

export function defaultInstallLocations(): string[] {
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return [
      '/Applications/yiot.app/Contents/MacOS/yiot',
      path.join(home, 'Applications/yiot.app/Contents/MacOS/yiot'),
      '/Applications/MatrixMedia.app/Contents/MacOS/matrixmedia',
      '/Applications/matrixmedia.app/Contents/MacOS/matrixmedia',
      path.join(home, 'Applications/MatrixMedia.app/Contents/MacOS/matrixmedia'),
      path.join(home, 'Applications/matrixmedia.app/Contents/MacOS/matrixmedia'),
    ];
  }
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
    const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(
      (p): p is string => Boolean(p)
    );
    // 当前 productName / executableName 都是 yiot；matrixmedia 和 matrix-video
    // 是历史安装目录，继续探测以兼容从旧版本升级的用户。
    const dirs = ['yiot', 'matrixmedia', 'matrix-video'];
    const executables = ['yiot.exe', 'matrixmedia.exe'];
    return [...new Set([
      ...dirs.flatMap(d => executables.map(exe =>
        path.join(local, 'Programs', d, exe)
      )),
      ...pf.flatMap(p => dirs.flatMap(d => executables.map(exe =>
        path.join(p, d, exe)
      ))),
    ])];
  }
  return [
    '/opt/yiot/yiot',
    '/opt/yiot/matrixmedia',
    '/opt/matrixmedia/yiot',
    '/opt/matrixmedia/matrixmedia',
    '/usr/bin/yiot',
    '/usr/bin/matrixmedia',
  ];
}

/** When running from a source checkout (mcp/dist/runner.js), the repo root is two levels up. */
function inferRepoRoot(): string | null {
  const candidate = path.resolve(fileURLToPath(import.meta.url), '..', '..', '..');
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(candidate, 'package.json'), 'utf8'));
    return pkg && ['yiot', 'matrix-video', 'matrixmedia'].includes(pkg.name)
      ? candidate
      : null;
  } catch {
    return null;
  }
}

/**
 * Resolution order:
 * 1. MATRIXMEDIA_BIN — explicit path to the installed executable
 * 2. `yiot` / `matrixmedia` on PATH (where / command -v)
 * 3. Default install locations per OS
 * 4. MATRIXMEDIA_DIR — source checkout, run via local electron (developer mode only)
 */
export function resolveMatrixmediaCommand(): ResolvedCommand | null {
  const env: NodeJS.ProcessEnv = { ...process.env };

  const explicit = process.env.MATRIXMEDIA_BIN;
  if (explicit && fs.existsSync(explicit)) {
    return commandForExecutable(explicit, env);
  }

  for (const candidate of ['yiot', 'matrixmedia']) {
    const onPath = findOnPath(candidate);
    if (onPath) {
      return commandForExecutable(onPath, env);
    }
  }

  const installed = defaultInstallLocations().find(p => fs.existsSync(p));
  if (installed) {
    return commandForExecutable(installed, env);
  }

  const dir = process.env.MATRIXMEDIA_DIR ?? inferRepoRoot();
  if (dir) {
    // Windows 直接调用 exe，避免 cmd 将带空格的发布时间/标题再次拆参。
    const electronBin = process.platform === 'win32'
      ? path.join(dir, 'node_modules', 'electron', 'dist', 'electron.exe')
      : path.join(dir, 'node_modules', '.bin', 'electron');
    if (fs.existsSync(electronBin)) {
      delete env.ELECTRON_RUN_AS_NODE;
      return {
        command: electronBin,
        prefixArgs: ['.', 'cli'],
        cwd: dir,
        env,
      };
    }
  }

  return null;
}

export async function runCli(args: string[], opts?: RunCliOptions): Promise<CliResult> {
  const resolved = resolveMatrixmediaCommand();
  if (!resolved) {
    // Surface a single actionable message to every tool instead of tool-specific exit-code text.
    throw new Error(NOT_INSTALLED_MESSAGE);
  }

  const { command, prefixArgs, cwd, env } = resolved;
  const spawnArgs = [...prefixArgs, ...args];

  return new Promise<CliResult>((resolve) => {
    const child = spawn(command, spawnArgs, {
      cwd,
      shell: false,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const startTime = Date.now();
    const interval = opts?.onProgress
      ? setInterval(() => {
          opts.onProgress!(Date.now() - startTime);
        }, opts.progressIntervalMs ?? 30000)
      : null;

    const jsonLines: unknown[] = [];
    let lastJson: unknown | null = null;
    let stdoutRaw = '';   // full stdout accumulated for multi-line JSON
    let stdoutBuf = '';   // line buffer for single-line JSON (publish progress)
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const timeoutMin = Math.round(TIMEOUT_MS / 60000);
      const timeoutNote = `yiot CLI 超时（${timeoutMin} 分钟），已发送 SIGTERM 终止子进程`;
      stderr = stderr ? `${stderr}\n${timeoutNote}` : timeoutNote;
      try {
        child.kill('SIGTERM');
      } catch {
        /* ignore */
      }
      const killTimer = setTimeout(() => {
        try {
          if (child.exitCode === null && !child.killed) {
            child.kill('SIGKILL');
          }
        } catch {
          /* ignore */
        }
      }, 5000);
      if (typeof killTimer.unref === 'function') killTimer.unref();
      if (interval) clearInterval(interval);
      resolve({ exitCode: 1, jsonLines, stderr: stripNoiseLines(stderr), lastJson });
    }, TIMEOUT_MS);

    const processLine = (line: string): void => {
      const trimmed = line.trim();
      if (trimmed.length === 0) return;
      if (isNoiseLine(trimmed)) return;
      try {
        const parsed: unknown = JSON.parse(trimmed);
        jsonLines.push(parsed);
        lastJson = parsed;
      } catch {
        /* ignore non-JSON lines */
      }
    };

    // Try to parse the entire stdout as a single JSON value (handles multi-line arrays/objects).
    // Falls back to per-line parsing if whole-buffer parse fails.
    const processFullOutput = (raw: string): void => {
      // Strip noise lines before attempting whole-buffer parse
      const cleaned = stripNoiseLines(raw);
      if (cleaned.length === 0) return;
      try {
        const parsed: unknown = JSON.parse(cleaned);
        jsonLines.push(parsed);
        lastJson = parsed;
      } catch {
        // Not valid as a whole -- fall back to per-line
        cleaned.split('\n').forEach(processLine);
      }
    };

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdoutRaw += text;
      // Also do live per-line parsing for publish progress events
      stdoutBuf += text;
      let idx = stdoutBuf.indexOf('\n');
      while (idx !== -1) {
        const line = stdoutBuf.slice(0, idx);
        stdoutBuf = stdoutBuf.slice(idx + 1);
        processLine(line);
        idx = stdoutBuf.indexOf('\n');
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (interval) clearInterval(interval);
      stderr += String(err.message);
      resolve({ exitCode: 1, jsonLines, stderr: stripNoiseLines(stderr), lastJson });
    });

    child.on('close', (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (interval) clearInterval(interval);
      // Re-parse full stdout to catch multi-line JSON arrays (accounts / history)
      // This may add duplicate single-line entries -- reset and reparse cleanly
      jsonLines.length = 0;
      lastJson = null;
      if (stdoutBuf.length > 0) {
        stdoutRaw += stdoutBuf;
        stdoutBuf = '';
      }
      processFullOutput(stdoutRaw);
      resolve({
        exitCode: typeof code === 'number' ? code : 1,
        jsonLines,
        stderr: stripNoiseLines(stderr),
        lastJson,
      });
    });
  });
}
