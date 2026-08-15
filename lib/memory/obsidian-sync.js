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

const L1_FILE = 'l1-profile.json';
const L2_FILE = 'l2-wisdom.jsonl';
const MIGRATIONS_DIR = path.join('memory', 'migrations');
const PROFILE_SOURCE = path.join('00.系统', 'agent', 'user.md');
const WISDOM_SOURCE = path.join('00.系统', 'memory', 'L2-经验');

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
        category: path.basename(name, '.md').replace(/^(feedback_|project_)/, ''),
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

module.exports = {
  previewObsidianMemorySync,
  syncObsidianMemory,
  rollbackObsidianMemorySync,
};
