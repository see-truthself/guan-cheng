/**
 * tools/shell.js — 执行命令
 * 观澄的"手脚"，能帮观澄跑命令
 */
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

/**
 * 执行一个 shell 命令，返回结果
 * @param {string} cmd - 命令
 * @param {{ timeout?: number }} opts
 * @returns {{ stdout: string, stderr: string, code: number }}
 */
export async function runShell(cmd, opts = {}) {
  const timeout = opts.timeout || 15000;
  try {
    const { stdout, stderr } = await execAsync(cmd, { timeout, encoding: 'utf-8', maxBuffer: 1024 * 1024 });
    return { stdout: stdout.trim(), stderr: stderr.trim(), code: 0 };
  } catch (e) {
    return { stdout: e.stdout?.trim() || '', stderr: e.stderr?.trim() || e.message, code: e.code || 1 };
  }
}
