// =================================================================
//  墨迹 Canvas 动画引擎 (InkBlot)
// =================================================================
console.log('🎨 ink-engine.js 已加载');
const inkCanvas = document.getElementById("inkAvatar");
const inkCtx = inkCanvas ? inkCanvas.getContext("2d") : null;
const INK_SIZE = 300;
inkCanvas.width = INK_SIZE;
inkCanvas.height = INK_SIZE;

const STATE_PARAMS = {
  IDLE:       { amplitude: 0.10, speed: 0.85 },
  LISTENING:  { amplitude: 0.14, speed: 2.0 },
  PROCESSING: { amplitude: 0.11, speed: 1.1 },
  SPEAKING:   { amplitude: 0.18, speed: 1.6 },
};

const RIPPLE_DEFS = {
  IDLE: [
    { r: 1.28, baseAlpha: 0.22, lineW: 1.0, phase: 0.0 },
    { r: 1.48, baseAlpha: 0.14, lineW: 0.7, phase: 0.4 },
    { r: 1.70, baseAlpha: 0.08, lineW: 0.5, phase: 0.8 },
  ],
  LISTENING: [
    { r: 1.25, baseAlpha: 0.28, lineW: 1.2, phase: 0.0 },
    { r: 1.45, baseAlpha: 0.18, lineW: 0.9, phase: 0.3 },
    { r: 1.68, baseAlpha: 0.10, lineW: 0.6, phase: 0.6 },
  ],
  PROCESSING: [
    { r: 1.28, baseAlpha: 0.20, lineW: 0.9, phase: 0.0 },
    { r: 1.50, baseAlpha: 0.12, lineW: 0.6, phase: 0.5 },
    { r: 1.74, baseAlpha: 0.07, lineW: 0.4, phase: 1.0 },
  ],
  SPEAKING: [
    { r: 1.22, baseAlpha: 0.32, lineW: 1.4, phase: 0.0 },
    { r: 1.42, baseAlpha: 0.22, lineW: 1.0, phase: 0.25 },
    { r: 1.64, baseAlpha: 0.13, lineW: 0.7, phase: 0.5 },
    { r: 1.88, baseAlpha: 0.07, lineW: 0.5, phase: 0.75 },
  ],
};

let inkState = 'IDLE';
let currentAmp = 0.08;
let currentSpd = 0.4;
let targetAmp = 0.08;
let targetSpd = 0.4;
let inkTime = 0;
let inkMoodScore = 50; // 0-100 连续情绪分数（50=中性）
let inkMoodDriftTimer = null;
function setInkState(state) {
  inkState = state;
  const p = STATE_PARAMS[state];
  if (p) { targetAmp = p.amplitude; targetSpd = p.speed; }
}

// 接受 0-100 的情绪分数，驱动 Canvas 连续变化
function setInkMoodScore(score) {
  inkMoodScore = Math.max(0, Math.min(100, score));
  // 重置回弹计时器
  if (inkMoodDriftTimer) clearTimeout(inkMoodDriftTimer);
  // 30 秒后缓慢回弹到 50（中性）
  inkMoodDriftTimer = setTimeout(() => {
    inkMoodDriftTimer = setInterval(() => {
      if (Math.abs(inkMoodScore - 50) < 2) {
        inkMoodScore = 50;
        clearInterval(inkMoodDriftTimer);
        inkMoodDriftTimer = null;
      } else {
        inkMoodScore += (50 - inkMoodScore) * 0.05;
      }
    }, 200);
  }, 30000);
}

// 兼容旧调用：setInkMood('emotional') → 转为高分
function setInkMood(mood) {
  setInkMoodScore(mood === 'emotional' ? 80 : 50);
}

function drawInkFrame() {
  inkTime += 0.016;
  // 连续情绪驱动：score 0-100 → amp 乘数 0.8-1.8，spd 乘数 0.7-1.5
  const t = inkMoodScore / 100;
  const moodAmp = 0.8 + t * 1.0;
  const moodSpd = 0.7 + t * 0.8;
  currentAmp += (targetAmp * moodAmp - currentAmp) * 0.04;
  currentSpd += (targetSpd * moodSpd - currentSpd) * 0.04;

  const ctx = inkCtx;
  const s = INK_SIZE;
  const cx = s / 2, cy = s / 2;
  const baseR = s * 0.22;

  ctx.clearRect(0, 0, s, s);

  // 水墨晕染圆环（按状态取不同涟漪参数）
  const heartbeat = (t, offset) => {
    const cycle = ((t * 0.65 + offset) % 1 + 1) % 1;
    return Math.exp(-Math.pow((cycle - 0.0) * 9, 2)) * 0.7 +
           Math.exp(-Math.pow((cycle - 0.22) * 9, 2)) * 0.3;
  };

  const ringDefs = RIPPLE_DEFS[inkState] || RIPPLE_DEFS.IDLE;

  for (const rd of ringDefs) {
    let hb;
    if (inkState === 'IDLE') {
      hb = heartbeat(inkTime, rd.phase);
    } else if (inkState === 'SPEAKING') {
      hb = Math.pow(Math.sin(inkTime * 1.8 + rd.phase * Math.PI * 2) * 0.5 + 0.5, 1.5);
    } else if (inkState === 'LISTENING') {
      hb = Math.sin(inkTime * 1.4 + rd.phase * Math.PI * 2) * 0.5 + 0.5;
    } else {
      hb = Math.sin(inkTime * 0.8 + rd.phase * Math.PI * 2) * 0.4 + 0.5;
    }

    const ringR = baseR * rd.r * (1 + hb * 0.055);

    ctx.beginPath();
    const pts = 96;
    for (let i = 0; i <= pts; i++) {
      const theta = (i / pts) * Math.PI * 2;
      const deform = 1 + 0.032 * (
        Math.sin(theta * 5  + inkTime * 0.32 + rd.phase) +
        Math.sin(theta * 11 + inkTime * 0.46 + rd.phase * 2.1) * 0.55 +
        Math.cos(theta * 8  + inkTime * 0.27 + rd.phase * 3.2) * 0.38
      );
      const pr = ringR * deform;
      const x = cx + Math.cos(theta) * pr;
      const y = cy + Math.sin(theta) * pr;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();
    const alpha = rd.baseAlpha * (0.45 + hb * 0.55);
    ctx.strokeStyle = 'rgba(58,53,48,' + alpha.toFixed(3) + ')';
    ctx.lineWidth = rd.lineW * (0.7 + hb * 0.5);
    ctx.stroke();
  }

  // 中央墨迹（三层）
  for (let layer = 2; layer >= 0; layer--) {
    const scale = 1 - layer * 0.08;
    const amp = currentAmp * (1 + layer * 0.3);
    const phaseOff = layer * 2.094;
    const r = baseR * scale;

    ctx.beginPath();
    const pts = 72;
    for (let i = 0; i <= pts; i++) {
      const theta = (i / pts) * Math.PI * 2;
      const deform = 1 + amp * (
        0.50 * Math.sin(theta * 3 + inkTime * currentSpd + phaseOff) +
        0.30 * Math.sin(theta * 7 + inkTime * currentSpd * 1.4 + phaseOff * 2) +
        0.20 * Math.sin(theta * 13 + inkTime * currentSpd * 0.7 + phaseOff * 3)
      );
      const pr = r * deform;
      const x = cx + Math.cos(theta) * pr;
      const y = cy + Math.sin(theta) * pr;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();

    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, baseR * 1.3);
    const alpha = 0.85 - layer * 0.25;
    grad.addColorStop(0, 'rgba(58,53,48,' + alpha + ')');
    grad.addColorStop(0.3, 'rgba(58,53,48,' + (alpha * 0.6) + ')');
    grad.addColorStop(0.6, 'rgba(58,53,48,' + (alpha * 0.2) + ')');
    grad.addColorStop(1, 'rgba(58,53,48,0)');
    ctx.fillStyle = grad;
    ctx.fill();
  }

  // SPEAKING — 4圈向外扩散涟漪
  if (inkState === 'SPEAKING') {
    for (let i = 0; i < 4; i++) {
      const phase = (inkTime * 1.6 + i * 1.0) % (Math.PI * 2);
      const progress = phase / (Math.PI * 2);
      const ripR = baseR * (1.15 + progress * 1.2);
      const ripAlpha = 0.28 * (1 - progress) * (1 - progress);
      if (ripAlpha < 0.008) continue;
      ctx.beginPath();
      ctx.arc(cx, cy, ripR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(58,53,48,' + ripAlpha.toFixed(3) + ')';
      ctx.lineWidth = 1.0 * (1 - progress * 0.6);
      ctx.stroke();
    }
  }
  // PROCESSING — 转动射线
  if (inkState === 'PROCESSING') {
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + inkTime * 0.55;
      const alpha = 0.10 + 0.04 * Math.sin(inkTime * 2 + i);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * baseR * 0.22, cy + Math.sin(angle) * baseR * 0.22);
      ctx.lineTo(cx + Math.cos(angle + 0.38) * baseR * 0.75, cy + Math.sin(angle + 0.38) * baseR * 0.75);
      ctx.strokeStyle = 'rgba(58,53,48,' + alpha.toFixed(3) + ')';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }
  // LISTENING — 轨道环绕实心小点
  if (inkState === 'LISTENING') {
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + inkTime * 0.8;
      const orbitR = baseR * 1.18;
      const dotSz = 3.2 + Math.sin(inkTime * 2.8 + i * 1.1) * 1.0;
      const dotAlpha = 0.18 + Math.sin(inkTime * 2.8 + i * 1.1) * 0.08;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(angle) * orbitR, cy + Math.sin(angle) * orbitR, dotSz, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(58,53,48,' + dotAlpha.toFixed(3) + ')';
      ctx.fill();
    }
  }
}

function inkLoop() {
  drawInkFrame();
  requestAnimationFrame(inkLoop);
}
requestAnimationFrame(inkLoop);

// Canvas 点击
inkCanvas.addEventListener('click', () => {
  switch (callState) {
    case 'IDLE': startCall(); break;
    case 'SPEAKING':
      stopSpeaking(); ttsQueue = [];
      if (currentAudio) { currentAudio.pause(); currentAudio = null; }
      startListening(); break;
    case 'LISTENING':  hangup(); break;
    case 'PROCESSING': hangup(); break;
  }
});

// =================================================================
//  纸张背景 — 鼠标跟随微偏移
// =================================================================
(function initPaperTracking() {
  const paperLayer = document.querySelector('.paper-layer');
  if (!paperLayer) return;
  let targetX = 0, targetY = 0, currentX = 0, currentY = 0;
  document.addEventListener('mousemove', (e) => {
    targetX = (e.clientX / window.innerWidth - 0.5) * 2 * 4;
    targetY = (e.clientY / window.innerHeight - 0.5) * 2 * 4;
  });
  document.addEventListener('mouseleave', () => { targetX = 0; targetY = 0; });
  function update() {
    currentX += (targetX - currentX) * 0.05;
    currentY += (targetY - currentY) * 0.05;
    if (Math.abs(currentX) > 0.01 || Math.abs(currentY) > 0.01) {
      paperLayer.style.transform = 'translate(' + currentX.toFixed(2) + 'px, ' + currentY.toFixed(2) + 'px)';
    }
    requestAnimationFrame(update);
  }
  requestAnimationFrame(update);
})();

// =================================================================
//  通用墨迹渲染（Mini 头像 & 发送按钮）
// =================================================================
function drawMiniInk(canvas, seed, isAnimated, mini_state) {
  const ctx = canvas.getContext('2d');
  const s = canvas.width;
  const cx = s / 2, cy = s / 2;
  const baseR = s * 0.36;
  let t = seed;
  let amp = mini_state === 'PROCESSING' ? 0.12 : 0.06;
  let speed = mini_state === 'PROCESSING' ? 1.0 : 0.3;

  function render() {
    ctx.clearRect(0, 0, s, s);
    for (let layer = 1; layer >= 0; layer--) {
      const scale = 1 - layer * 0.06;
      const a = amp * (1 + layer * 0.3);
      const phaseOff = layer * 2.094;
      const r = baseR * scale;

      ctx.beginPath();
      const pts = 48;
      for (let i = 0; i <= pts; i++) {
        const theta = (i / pts) * Math.PI * 2;
        const deform = 1 + a * (
          0.50 * Math.sin(theta * 3 + t * speed + phaseOff) +
          0.30 * Math.sin(theta * 7 + t * speed * 1.4 + phaseOff * 2) +
          0.20 * Math.sin(theta * 13 + t * speed * 0.7 + phaseOff * 3)
        );
        const pr = r * deform;
        const x = cx + Math.cos(theta) * pr;
        const y = cy + Math.sin(theta) * pr;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath();

      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, baseR * 1.2);
      const alpha = 0.75 - layer * 0.2;
      grad.addColorStop(0, 'rgba(58,53,48,' + alpha + ')');
      grad.addColorStop(0.4, 'rgba(58,53,48,' + (alpha * 0.5) + ')');
      grad.addColorStop(0.7, 'rgba(58,53,48,' + (alpha * 0.15) + ')');
      grad.addColorStop(1, 'rgba(58,53,48,0)');
      ctx.fillStyle = grad;
      ctx.fill();
    }
    if (isAnimated) {
      t += 0.016;
      requestAnimationFrame(() => render());
    }
  }
  render();
}

// 头部 Mini 墨迹（始终动画）
let miniInkState = 'IDLE';
(function initMiniInks() {
  const headerCanvas = document.getElementById('chatInkMini');
  if (headerCanvas) drawMiniInk(headerCanvas, Math.random() * 100, true, miniInkState);
})();

// 发送按钮墨迹（静态）
(function initSendInk() {
  const canvas = document.getElementById('sendInkCanvas');
  if (canvas) drawMiniInk(canvas, Math.random() * 100, false, 'IDLE');
})();
