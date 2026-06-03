const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
}

function testPackageMetadata() {
  const pkg = readJson('package.json');
  assert.strictEqual(pkg.name, 'guancheng-agent');
  assert.ok(pkg.description.includes('观澄'));
  assert.ok(pkg.scripts.smoke);
}

function testConfidantShape() {
  const confidant = readJson('data/confidant.json');
  assert.ok(confidant.layers?.l1_persona?.content);
  assert.ok(Array.isArray(confidant.layers?.l2_experiences?.chunks));
  assert.ok(confidant.layers.l2_experiences.chunks.length > 0);
  assert.ok(confidant.layers?.l3_essence?.content);
}

function testServerSyntax() {
  execFileSync(process.execPath, ['--check', path.join(root, 'server.js')], {
    stdio: 'pipe',
  });
}

function testAliyunTokenExpiryMath() {
  const { computeAliyunTokenExpireAt } = require('../lib/aliyun-token');
  const nowMs = Date.UTC(2026, 5, 3, 9, 0, 0);
  const expireTimeSeconds = Math.floor((nowMs + 3600_000) / 1000);

  const expireAt = computeAliyunTokenExpireAt(expireTimeSeconds, nowMs);

  assert.strictEqual(expireAt, nowMs + 3240_000);
}

const tests = [
  testPackageMetadata,
  testConfidantShape,
  testServerSyntax,
  testAliyunTokenExpiryMath,
];

for (const test of tests) {
  test();
  console.log(`ok - ${test.name}`);
}
