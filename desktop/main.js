const { app, BrowserWindow, dialog, shell, session } = require('electron');
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const { waitForServer } = require('./server-health');

const port = Number(process.env.PORT || 3000);
let mainWindow = null;
let serverProcess = null;
let shuttingDown = false; // 桌面壳主动退出时置位，避免误报子进程退出

function healthProbe() {
  return new Promise(resolve => {
    const request = http.get(`http://127.0.0.1:${port}/api/health`, response => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.setTimeout(1000, () => {
      request.destroy();
      resolve(false);
    });
    request.on('error', () => resolve(false));
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: '#f2ede2',
    title: '观澄',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.loadURL(`http://127.0.0.1:${port}`);
}

function startServer(port) {
  return new Promise((resolve, reject) => {
    const serverPath = path.join(__dirname, '..', 'server.js');
    serverProcess = spawn('node', [serverPath], {
      stdio: 'inherit', // 日志直接透传到桌面壳终端；pipe 不消费会撑爆 64KB 缓冲挂起子进程
      env: { ...process.env, PORT: String(port) },
    });

    serverProcess.on('error', err => {
      reject(new Error(`Server 启动失败: ${err.message}`));
    });

    serverProcess.on('exit', code => {
      serverProcess = null;
      // 桌面壳主动退出（before-quit kill）时静默；异常退出才报错
      if (!shuttingDown && code !== 0 && code !== null) {
        dialog.showErrorBox('观澄服务异常退出', `(code ${code})`);
      }
    });

    // 只保证进程已 spawn；真正的可用性由 waitForServer 轮询 /api/health 判定
    resolve();
  });
}

app.whenReady().then(async () => {
  try {
    // 桌面壳的麦克风放行：本地单机应用，仅放行 media 权限，其余一律拒绝
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(permission === 'media');
    });

    // 已有健康服务（如浏览器版在跑）则直接复用，不重复 spawn 抢端口
    if (!(await healthProbe())) await startServer(port);
    await waitForServer(healthProbe);
    createWindow();
  } catch (error) {
    dialog.showErrorBox('观澄未能启动', error.message);
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  shuttingDown = true;
  // 只清理自己 spawn 的子进程；复用的外部 server 不动
  if (serverProcess) {
    try { serverProcess.kill(); } catch (e) {}
    serverProcess = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
