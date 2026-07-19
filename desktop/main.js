const { app, BrowserWindow, dialog, shell } = require('electron');
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const { waitForServer } = require('./server-health');

const port = Number(process.env.PORT || 3000);
let mainWindow = null;
let serverProcess = null;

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
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: String(port) },
    });

    let stderr = '';
    serverProcess.stderr.on('data', data => {
      stderr += data.toString();
      console.error('[Server]', data.toString().trim());
    });

    serverProcess.on('error', err => {
      reject(new Error(`Server 启动失败: ${err.message}`));
    });

    serverProcess.on('exit', code => {
      if (code !== 0 && code !== null) {
        reject(new Error(`Server 异常退出 (code ${code}): ${stderr.slice(-200)}`));
      }
    });

    // 等待 server 启动
    setTimeout(() => resolve(), 500);
  });
}

app.whenReady().then(async () => {
  try {
    startServer(port);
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

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
