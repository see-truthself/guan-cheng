/**
 * lib/harness/tools/shell.js — Shell 命令执行工具
 *
 * 逻辑从 cli/tools/shell.js 原样迁移
 */
const { exec } = require('child_process');
const { promisify } = require('util');
const Tool = require('./_base.js');

const execAsync = promisify(exec);

class ShellTool extends Tool {
  get name() { return 'shell'; }
  get description() { return '执行系统命令，返回 stdout/stderr 和退出码'; }

  async run(input) {
    const timeout = 15000;
    try {
      const { stdout, stderr } = await execAsync(input, {
        timeout,
        encoding: 'utf-8',
        maxBuffer: 1024 * 1024,
      });
      return [
        '[执行结果]',
        `stdout: ${stdout.trim() || '(空)'}`,
        `stderr: ${stderr.trim() || '(空)'}`,
        `code: 0`,
      ].join('\n');
    } catch (e) {
      return [
        '[执行结果]',
        `stdout: ${e.stdout?.trim() || '(空)'}`,
        `stderr: ${e.stderr?.trim() || e.message}`,
        `code: ${e.code || 1}`,
      ].join('\n');
    }
  }
}

module.exports = new ShellTool();
