// =================================================================
//  模式切换（带淡入动画）
// =================================================================
const callMode  = document.getElementById('callMode');
const chatMode  = document.getElementById('chatMode');
const toChatBtn = document.getElementById('toChatBtn');
const toCallBtn = document.getElementById('toCallBtn');
const sidebarEl = document.getElementById('sidebar');
let currentMode = 'chat';

function switchMode(mode) {
  if (mode === currentMode) return;  // 防止重复切换
  currentMode = mode;
  if (mode === 'chat') {
    callMode.classList.add('hidden');
    chatMode.classList.remove('hidden');
    chatMode.classList.remove('fade-in');
    void chatMode.offsetWidth; // 强制 reflow 触发动画
    chatMode.classList.add('fade-in');
    // 侧栏是 chat 的器官，回工作台要还原
    sidebarEl.classList.remove('hidden');
    if (typeof resizeSidebarForWindow === 'function') resizeSidebarForWindow();
    hangup();
    msgInput.focus();
  } else {
    chatMode.classList.add('hidden');
    callMode.classList.remove('hidden');
    // 通话是全屏独处：侧栏不收会挤压 call 容器（max-width 500px 在剩余空间
    // 居中 → 拉伸越宽偏得越多，实测偏左事故）
    sidebarEl.classList.add('hidden');
    callMode.classList.remove('fade-in');
    void callMode.offsetWidth;
    callMode.classList.add('fade-in');
    if (callState === 'IDLE') startCall();
  }
}
toChatBtn.addEventListener('click', () => switchMode('chat'));
toCallBtn.addEventListener('click', () => switchMode('call'));
