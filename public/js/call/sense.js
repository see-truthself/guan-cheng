/**
 * call/sense.js — 眼（摄像头帧差）+ 重逢 + 活动感知
 *
 * 负责感知用户存在/离开/活动，更新在线状态，
 * 触发摄像头问候（通过 greet.js 的 playCameraGreeting）。
 */

// ===== 用户活动感知 =====
let userActive = true;
let lastActiveTime = Date.now();
const OFFLINE_TIMEOUT = 180000; // 3分钟没活动算离线
const onlineStatusEl = document.getElementById('onlineStatus');

// ===== 摄像头感知（轻量帧差）=====
let cameraStream = null;
let cameraCanvas = null;
let cameraCtx = null;
let cameraTimer = null;
const CAMERA_CHECK_INTERVAL = 2000;    // 2秒检测一次
const CAMERA_OFFLINE_THRESHOLD = 30000; // 30秒无变化 → 离线

// 眼：帧差判定 + 人在不在的决策（纯逻辑来自 senses/eye.js）
const cameraEye = (typeof GuanchengEye !== 'undefined')
  ? GuanchengEye.createEye({ motionThreshold: 5000 })
  : null;

function updateActive() {
  const now = Date.now();
  if (now - lastActiveTime > OFFLINE_TIMEOUT) {
    // 用户回来了（离线 ≥3 分钟）
    updateOnlineStatus('online');
    if (callState === 'LISTENING' && now - greetingCooldown > GREETING_COOLDOWN) {
      greetingCooldown = now;
      playCameraGreeting(); // 调用 greet.js
    }
  }
  lastActiveTime = now;
  updateLastActive();
}

function updateOnlineStatus(status) {
  userActive = status === 'online';
  if (!onlineStatusEl) return;

  if (status === 'online') {
    onlineStatusEl.style.display = 'flex';
    onlineStatusEl.classList.add('visible');
    onlineStatusEl.classList.remove('offline');
    onlineStatusEl.querySelector('.status-text').textContent = '在线';
  } else {
    onlineStatusEl.classList.add('offline');
    onlineStatusEl.querySelector('.status-text').textContent = '离线';
    setTimeout(() => {
      if (!userActive) onlineStatusEl.classList.remove('visible');
    }, 2000);
  }
}

// ===== 重逢计算 =====
function computeReunionGap() {
  const stored = localStorage.getItem('guancheng-last-active');
  if (!stored) return Infinity;
  return (Date.now() - new Date(stored).getTime()) / 60000;
}

function updateLastActive() {
  localStorage.setItem('guancheng-last-active', new Date().toISOString());
}

// ===== 摄像头感知逻辑 =====
async function startCameraSense() {
  if (cameraStream) return;
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { width: 160, height: 120, facingMode: 'user' }
    });
    const video = document.createElement('video');
    video.srcObject = cameraStream;
    video.play();

    await new Promise(resolve => {
      video.onloadedmetadata = () => {
        video.width = video.videoWidth;
        video.height = video.videoHeight;
        resolve();
      };
    });

    cameraCanvas = document.createElement('canvas');
    cameraCanvas.width = 160;
    cameraCanvas.height = 120;
    cameraCtx = cameraCanvas.getContext('2d', { willReadFrequently: true });

    console.log('📷 摄像头感知已启动（纯本地帧差，不上传）');
    cameraTimer = setInterval(checkMotion, CAMERA_CHECK_INTERVAL);
  } catch (err) {
    console.log('📷 摄像头权限被拒或不可用:', err.message);
    cameraStream = null;
  }
}

function stopCameraSense() {
  if (cameraTimer) { clearInterval(cameraTimer); cameraTimer = null; }
  if (cameraStream) { cameraStream.getTracks().forEach(t => t.stop()); cameraStream = null; }
  cameraCanvas = null;
  cameraCtx = null;
  if (cameraEye) cameraEye.reset();
}

function checkMotion() {
  if (!cameraStream || !cameraCtx || !cameraCanvas) return;
  if (!cameraEye) return;

  try {
    cameraCtx.drawImage(cameraStream, 0, 0, 160, 120);
  } catch (e) { return; }
  const frameData = cameraCtx.getImageData(0, 0, 160, 120);
  const { event } = cameraEye.observe(frameData.data);

  if (event === GuanchengEye.EVENTS.APPEARED) {
    console.log('📷 检测到有人出现（运动触发）');
    updateOnlineStatus('online');
    if (Date.now() - greetingCooldown > GREETING_COOLDOWN) {
      greetingCooldown = Date.now();
      playCameraGreeting();
    }
  } else if (event === GuanchengEye.EVENTS.LEFT) {
    console.log('📷 检测到可能离开');
  } else if (event === GuanchengEye.EVENTS.MOVING) {
    updateActive();
  } else if (event === GuanchengEye.EVENTS.STILL_PRESENT) {
    console.log('📷 检测到人在画面（静态存在）');
    updateOnlineStatus('online');
    if (Date.now() - greetingCooldown > GREETING_COOLDOWN) {
      greetingCooldown = Date.now();
      playCameraGreeting();
    }
  }
}

// ===== 监听用户活动 =====
document.addEventListener('mousemove', updateActive);
document.addEventListener('keydown', updateActive);
document.addEventListener('click', updateActive);
document.addEventListener('visibilitychange', () => { if (!document.hidden) updateActive(); });

// 定时检测离线状态
setInterval(() => {
  const inactive = Date.now() - lastActiveTime;
  if (inactive > OFFLINE_TIMEOUT && userActive) {
    userActive = false;
    updateOnlineStatus('offline');
  }
}, 30000); // 30秒检测一次

console.log('👁️ call/sense.js 已加载');
