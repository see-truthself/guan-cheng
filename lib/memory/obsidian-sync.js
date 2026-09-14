/**
 * A safe, explicit adapter from an Obsidian vault into Guancheng's memory.
 *
 * The vault remains an external, user-managed knowledge source. This module
 * imports only curated L1/L2 candidates when explicitly applied; it never
 * imports into L3, which belongs exclusively to Guancheng's runtime events.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { localDateStr } = require('../utils.js');

const L1_FILE = 'l1-profile.json';
const L2_FILE = 'l2-wisdom.jsonl';
const EVENTS_FILE = 'events.jsonl';
const MIGRATIONS_DIR = path.join('memory', 'migrations');
const PROFILE_SOURCE = path.join('00.系统', 'agent', 'user.md');
const WISDOM_SOURCE = path.join('00.系统', 'memory', 'L2-经验');
const CONVERSATION_LOG_DIR = path.join('50.个人', '对话日志');
const WRITEBACK_STATE = path.join('_derived', 'writeback-state.json');

function defaultVault() {
  return process.env.OBSIDIAN_VAULT || path.join(
    process.env.USERPROFILE || 'C:\\Users\\ZhuanZ',
    'Documents',
    'Obsidian Vault',
  );
}

function readText(filePath) {
  try { return fs.readFileSync(filePath, 'utf8'); }
  catch { return null; }
}

function readJson(filePath) {
  const text = readText(filePath);
  if (!text) return null;
  try { return JSON.parse(text); }
  catch { return null; }
}

function readJsonLines(filePath) {
  const text = readText(filePath);
  if (!text) return [];
  return text.split(/\r?\n/).filter(Boolean).map(line => {
    try { return JSON.parse(line); }
    catch { return null; }
  }).filter(Boolean);
}

function stripFrontmatter(text) {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
}

function frontmatterValue(text, key) {
  const match = text.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
  return match ? match[1].trim().replace(/^['"]|['"]$/g, '') : '';
}

function normalize(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function fingerprint(sourceRef, content) {
  return crypto.createHash('sha256')
    .update(`obsidian-memory-v1\0${sourceRef}\0${normalize(content)}`)
    .digest('hex');
}

function createProfileCandidate(vault) {
  const sourcePath = path.join(vault, PROFILE_SOURCE);
  const text = readText(sourcePath);
  if (!text) return null;

  const body = stripFrontmatter(text).slice(0, 2000);
  if (!body) return null;
  return {
    sourceRef: PROFILE_SOURCE.replace(/\\/g, '/'),
    source: 'obsidian',
    name: frontmatterValue(text, 'name') || '观澄',
    basics: body,
    preferences: [],
    goals: [],
  };
}

function createWisdomCandidates(vault) {
  const sourceDir = path.join(vault, WISDOM_SOURCE);
  if (!fs.existsSync(sourceDir)) return [];

  return fs.readdirSync(sourceDir)
    .filter(name => name.endsWith('.md'))
    .sort()
    .map(name => {
      const filePath = path.join(sourceDir, name);
      const text = readText(filePath);
      if (!text) return null;

      const body = stripFrontmatter(text);
      const content = frontmatterValue(text, 'summary') || body.split(/\r?\n\s*\r?\n/)[0].slice(0, 500);
      if (!normalize(content)) return null;

      const sourceRef = path.relative(vault, filePath).replace(/\\/g, '/');
      return {
        id: `obsidian-${fingerprint(sourceRef, content).slice(0, 16)}`,
        createdAt: Date.now(),
        source: 'obsidian',
        sourceRef,
        fingerprint: fingerprint(sourceRef, content),
        // 写回的文件带 category frontmatter，优先读它；否则从文件名猜
        category: frontmatterValue(text, 'category') || path.basename(name, '.md').replace(/^(feedback_|project_)/, ''),
        content: content.slice(0, 500),
        tags: [path.basename(name, '.md')],
        status: 'active',
      };
    })
    .filter(Boolean);
}

function planProfile(local, candidate, { applyProfile, forceProfile }) {
  if (!candidate) return { action: 'absent', candidate: null };
  if (!local) return { action: applyProfile ? 'create' : 'candidate', candidate };
  if (normalize(local.basics) === normalize(candidate.basics)) {
    return { action: 'unchanged', candidate };
  }
  if (!applyProfile) return { action: 'candidate', candidate };
  if (local.source && local.source !== 'obsidian' && !forceProfile) {
    return { action: 'conflict', candidate, reason: 'local profile is not managed by Obsidian' };
  }
  return { action: 'update', candidate };
}

function planWisdom(existing, candidates) {
  const bySourceRef = new Map(existing.filter(item => item.sourceRef).map(item => [item.sourceRef, item]));
  const contentIndex = new Set(existing.map(item => normalize(item.content)).filter(Boolean));

  return candidates.map(candidate => {
    const previous = bySourceRef.get(candidate.sourceRef);
    if (previous?.fingerprint === candidate.fingerprint) return { action: 'unchanged', candidate, previous };
    if (previous) return { action: 'update', candidate, previous };
    if (contentIndex.has(normalize(candidate.content))) return { action: 'unchanged', candidate, previous: null };
    return { action: 'create', candidate, previous: null };
  });
}

function previewObsidianMemorySync(options = {}) {
  const dataDir = options.dataDir || path.join(__dirname, '..', '..', 'data');
  const vault = options.vault || defaultVault();
  const localProfile = readJson(path.join(dataDir, L1_FILE));
  const existingWisdom = readJsonLines(path.join(dataDir, L2_FILE));
  const profile = planProfile(localProfile, createProfileCandidate(vault), options);
  const wisdom = planWisdom(existingWisdom, createWisdomCandidates(vault));
  const changes = wisdom.filter(item => item.action === 'create' || item.action === 'update').length
    + Number(profile.action === 'create' || profile.action === 'update');

  return {
    dataDir,
    vault,
    profile,
    wisdom,
    changes,
    ignored: [{ layer: 'L3', reason: 'runtime conversation events are never overwritten by vault sync' }],
  };
}

function writeAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporaryPath, content, 'utf8');
  fs.renameSync(temporaryPath, filePath);
}

function snapshot(dataDir, files) {
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-obsidian-sync`;
  const snapshotDir = path.join(dataDir, MIGRATIONS_DIR, id);
  fs.mkdirSync(snapshotDir, { recursive: true });
  const manifest = { id, createdAt: new Date().toISOString(), files: [] };

  for (const name of files) {
    const sourcePath = path.join(dataDir, name);
    const destinationPath = path.join(snapshotDir, name);
    const exists = fs.existsSync(sourcePath);
    manifest.files.push({ name, existed: exists });
    if (exists) fs.copyFileSync(sourcePath, destinationPath);
  }
  fs.writeFileSync(path.join(snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return snapshotDir;
}

function applyObsidianMemorySync(preview, options = {}) {
  const profileChange = preview.profile.action === 'create' || preview.profile.action === 'update';
  const wisdomChanges = preview.wisdom.filter(item => item.action === 'create' || item.action === 'update');
  if (!profileChange && wisdomChanges.length === 0) return { ...preview, applied: false, snapshotDir: null };

  const files = [L2_FILE];
  if (profileChange) files.push(L1_FILE);
  const snapshotDir = snapshot(preview.dataDir, files);

  if (profileChange) {
    const profile = { ...preview.profile.candidate, updatedAt: Date.now() };
    writeAtomic(path.join(preview.dataDir, L1_FILE), `${JSON.stringify(profile, null, 2)}\n`);
  }

  const existing = readJsonLines(path.join(preview.dataDir, L2_FILE));
  const replacements = new Map();
  for (const change of wisdomChanges) {
    if (change.action === 'update' && change.previous) replacements.set(change.previous.id, change.candidate.id);
  }
  const next = existing.map(item => replacements.has(item.id)
    ? { ...item, status: 'superseded', supersededBy: replacements.get(item.id), supersededAt: Date.now() }
    : item,
  );
  next.push(...wisdomChanges.map(change => change.candidate));
  writeAtomic(path.join(preview.dataDir, L2_FILE), next.map(item => JSON.stringify(item)).join('\n') + '\n');

  return { ...preview, applied: true, snapshotDir };
}

function syncObsidianMemory(options = {}) {
  const preview = previewObsidianMemorySync(options);
  return options.apply ? applyObsidianMemorySync(preview, options) : { ...preview, applied: false, snapshotDir: null };
}

function rollbackObsidianMemorySync({ dataDir, snapshotDir }) {
  const manifest = readJson(path.join(snapshotDir, 'manifest.json'));
  if (!manifest?.files) throw new Error('invalid Obsidian memory snapshot');

  for (const file of manifest.files) {
    const target = path.join(dataDir, file.name);
    const source = path.join(snapshotDir, file.name);
    if (file.existed) {
      writeAtomic(target, fs.readFileSync(source, 'utf8'));
    } else if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  }
  return { restored: manifest.files.map(file => file.name), snapshotDir };
}

// ===== 写回管线（代码 → vault）：vault 单一真相源，data/ 是运行时缓存 =====

function readWriteBackState(dataDir) {
  const fp = path.join(dataDir, WRITEBACK_STATE);
  try {
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf-8'));
  } catch {}
  return { lastL2Ts: 0, conversationLogDates: [] };
}

function saveWriteBackState(dataDir, state) {
  const fp = path.join(dataDir, WRITEBACK_STATE);
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(state, null, 2), 'utf-8');
  } catch (e) {
    console.error('[写回] 状态保存失败:', e.message);
  }
}

function writeBackConfig() {
  try {
    return require('../obsidian-retrieval.js').loadConfig().writeBack || null;
  } catch {
    return null;
  }
}

/**
 * 代码 → vault 写回：观澄每天落笔进 Obsidian。
 *
 * - L2：上次写回后新增的经验（dreaming/auto-detect 沉淀；排除 vault 自己导入的 sourceRef 条目）
 *       → 00.系统/memory/L2-经验/ 一经验一 md，带 summary/category frontmatter 可回导
 * - 对话日志：今日对话 → 50.个人/对话日志/YYYY-MM-DD.md
 *       （默认关：50.个人 是 private 目录，需用户确认后开）
 *
 * 开关在 data/obsidian-config.json 的 writeBack 段：{ enabled, l2, conversationLog }
 *
 * @param {object} [options] - { dataDir, vault }
 * @returns {{ enabled: boolean, l2Written: Array, conversationLog: string|null }}
 */
function writeBackToVault(options = {}) {
  const dataDir = options.dataDir || path.join(__dirname, '..', '..', 'data');
  const vault = options.vault || defaultVault();
  const cfg = writeBackConfig();
  if (!cfg || cfg.enabled === false) return { enabled: false, l2Written: [], conversationLog: null };

  let state = readWriteBackState(dataDir);
  // 首次运行：以现有 L2（不含 dreaming 产物）为基线，只导出之后新增的条目
  // （避免一次性往 vault 灌历史条目；dreaming 产物是管线自己的输出，不参与基线）
  if (state.lastL2Ts === 0) {
    const existing = readJsonLines(path.join(dataDir, L2_FILE))
      .filter(i => i.proposedBy !== 'dreaming');
    state = { ...state, lastL2Ts: Math.max(0, ...existing.map(i => i.createdAt || 0)) };
  }

  const result = { enabled: true, l2Written: [], conversationLog: null };

  // 1) L2 写回
  if (cfg.l2 !== false) {
    const wisdomDir = path.join(vault, WISDOM_SOURCE);
    const newItems = readJsonLines(path.join(dataDir, L2_FILE))
      .filter(i => !i.sourceRef && (i.createdAt || 0) > (state.lastL2Ts || 0));
    let maxTs = state.lastL2Ts || 0;

    for (const item of newItems) {
      const dateStr = localDateStr(item.createdAt);
      const name = `${item.category || 'agent'}-${dateStr}-${String(item.id || '').slice(-8)}.md`;
      const body = [
        '---',
        `summary: ${item.content}`,
        `category: ${item.category || 'agent'}`,
        'tags: [L2, 观澄沉淀]',
        '---',
        '',
        item.content,
        '',
      ].join('\n');
      try {
        fs.mkdirSync(wisdomDir, { recursive: true });
        fs.writeFileSync(path.join(wisdomDir, name), body, 'utf-8');
        result.l2Written.push({ name, content: item.content });
        maxTs = Math.max(maxTs, item.createdAt || 0);
      } catch (e) {
        console.error('[写回] L2 写入失败:', name, e.message);
      }
    }
    state.lastL2Ts = maxTs;
  }

  // 2) 对话日志写回（默认关，等用户确认）
  if (cfg.conversationLog === true) {
    const dateStr = localDateStr();
    if (!state.conversationLogDates.includes(dateStr)) {
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const todayEvents = readJsonLines(path.join(dataDir, EVENTS_FILE))
        .filter(e => e.type === 'conversation' && (e.timestamp || 0) >= dayStart.getTime());

      if (todayEvents.length > 0) {
        const lines = todayEvents.map(e => {
          const t = new Date(e.timestamp || Date.now());
          const hh = String(t.getHours()).padStart(2, '0');
          const mm = String(t.getMinutes()).padStart(2, '0');
          const speaker = e.role === 'user' ? '我' : '观澄';
          return `${hh}:${mm} ${speaker}: ${e.content}`;
        });
        const body = [
          '---',
          `date: ${dateStr}`,
          'tags: [L3, 对话日志]',
          '---',
          '',
          `# ${dateStr} 对话日志`,
          '',
          lines.join('\n\n'),
          '',
        ].join('\n');
        try {
          const fp = path.join(vault, CONVERSATION_LOG_DIR, `${dateStr}.md`);
          fs.mkdirSync(path.dirname(fp), { recursive: true });
          fs.writeFileSync(fp, body, 'utf-8');
          result.conversationLog = dateStr;
        } catch (e) {
          console.error('[写回] 对话日志失败:', e.message);
        }
      }
      state.conversationLogDates = [...state.conversationLogDates, dateStr].slice(-90);
    }
  }

  saveWriteBackState(dataDir, state);
  return result;
}

module.exports = {
  previewObsidianMemorySync,
  syncObsidianMemory,
  rollbackObsidianMemorySync,
  writeBackToVault,
};
