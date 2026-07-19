function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForServer(probe, { intervalMs = 200, maxAttempts = 40 } = {}) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (await probe()) return;
    if (attempt < maxAttempts - 1) await delay(intervalMs);
  }
  throw new Error('观澄服务未能启动');
}

module.exports = { waitForServer };
