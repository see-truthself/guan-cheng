#!/usr/bin/env node
/**
 * Explicit Obsidian memory migration.
 *
 * Preview is the default. Use --apply to write L2 changes, and add
 * --apply-profile only when the displayed L1 candidate is intended to win.
 */
const path = require('path');
const {
  previewObsidianMemorySync,
  syncObsidianMemory,
  rollbackObsidianMemorySync,
} = require('../lib/memory/obsidian-sync.js');

const args = process.argv.slice(2);
const valueAfter = flag => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};

function optionsFromArgs() {
  return {
    vault: valueAfter('--vault'),
    dataDir: valueAfter('--data-dir'),
    apply: args.includes('--apply'),
    applyProfile: args.includes('--apply-profile'),
    forceProfile: args.includes('--force-profile'),
  };
}

function printPreview(result) {
  console.log(`Vault: ${result.vault}`);
  console.log(`Data:  ${result.dataDir}`);
  console.log(`L1:    ${result.profile.action}`);
  for (const item of result.wisdom) {
    console.log(`L2:    ${item.action.padEnd(9)} ${item.candidate.sourceRef}`);
  }
  console.log('L3:    skipped (runtime conversation events remain untouched)');
  console.log(`Changes: ${result.changes}`);
}

function importFromObsidian(options = {}) {
  return syncObsidianMemory({ ...options, apply: options.apply === true });
}

if (require.main === module) {
  const rollback = valueAfter('--rollback');
  if (rollback) {
    const dataDir = valueAfter('--data-dir') || path.join(__dirname, '..', 'data');
    const result = rollbackObsidianMemorySync({ dataDir, snapshotDir: path.resolve(rollback) });
    console.log(`Restored: ${result.restored.join(', ')}`);
  } else {
    const options = optionsFromArgs();
    const result = options.apply ? syncObsidianMemory(options) : previewObsidianMemorySync(options);
    printPreview(result);
    if (result.applied) console.log(`Snapshot: ${result.snapshotDir}`);
    if (!options.apply) console.log('Preview only. Re-run with --apply to write L2 changes.');
  }
}

module.exports = {
  importFromObsidian,
  previewObsidianMemorySync,
  syncObsidianMemory,
  rollbackObsidianMemorySync,
};
