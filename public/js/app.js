// =================================================================
//  模式切换（带淡入动画）
// =================================================================
const callMode  = document.getElementById('callMode');
const chatMode  = document.getElementById('chatMode');
const toChatBtn = document.getElementById('toChatBtn');
const toCallBtn = document.getElementById('toCallBtn');
let currentMode = 'call';

function switchMode(mode) {
  if (mode === currentMode) return;  // 防止重复切换
  currentMode = mode;
  if (mode === 'chat') {
    callMode.classList.add('hidden');
    chatMode.classList.remove('hidden');
    chatMode.classList.remove('fade-in');
    void chatMode.offsetWidth; // 强制 reflow 触发动画
    chatMode.classList.add('fade-in');
    hangup();
    msgInput.focus();
  } else {
    chatMode.classList.add('hidden');
    callMode.classList.remove('hidden');
    callMode.classList.remove('fade-in');
    void callMode.offsetWidth;
    callMode.classList.add('fade-in');
    if (callState === 'IDLE') startCall();
  }
}
toChatBtn.addEventListener('click', () => switchMode('chat'));
toCallBtn.addEventListener('click', () => switchMode('call'));
