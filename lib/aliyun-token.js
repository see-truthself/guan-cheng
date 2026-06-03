function computeAliyunTokenExpireAt(expireTimeSeconds, nowMs = Date.now()) {
  if (!Number.isFinite(expireTimeSeconds)) {
    return 0;
  }

  const expireMs = expireTimeSeconds * 1000;
  if (expireMs <= nowMs) {
    return nowMs;
  }

  return nowMs + Math.floor((expireMs - nowMs) * 0.9);
}

module.exports = {
  computeAliyunTokenExpireAt,
};
