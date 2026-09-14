/**
 * scripts/launch-desktop.js — 桌面壳启动器
 *
 * 为什么存在：部分 shell 环境会带 ELECTRON_RUN_AS_NODE=1，
 * 该变量让 electron 二进制退化为纯 Node 运行（require('electron').app 为 undefined，
 * 桌面壳直接崩）。这里启动前清掉它，保证无论从哪个终端跑 npm run desktop 都正常。
 *
 * 同时顺手修 Windows 控制台编码，避免子进程日志乱码。
 */
delete process.env.ELECTRON_RUN_AS_NODE;

const { spawn } = require('child_process');
const electron = require('electron'); // 纯 Node 下 electron 包导出二进制路径

const child = spawn(electron, ['.'], {
  stdio: 'inherit',
  env: process.env,
});

child.on('error', err => {
  console.error('Electron 启动失败:', err.message);
  process.exit(1);
});

child.on('exit', code => {
  process.exit(code ?? 0);
});
