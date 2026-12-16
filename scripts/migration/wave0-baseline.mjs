#!/usr/bin/env node
// Wave 0.1 baseline tooling for the Control extraction from Hub to Ostia.
//
//   node scripts/migration/wave0-baseline.mjs --paths   print the tracked path list at the pinned SHA
//   node scripts/migration/wave0-baseline.mjs --drift   diff the pinned list against the plan baseline (651)
//   node scripts/migration/wave0-baseline.mjs --check   verify the manifest (coverage, counts, drift) against the pinned SHA
//
// The Hub checkout is read from HUB_DIR and defaults to /home/xiro/workspace/hub.
// The tool never writes to the Hub checkout.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PINNED_SHA = 'c73fb6313f0037290c0f4356d7d383545aa036d6';
const HUB_DIR = process.env.HUB_DIR ?? '/home/xiro/workspace/hub';
const HERE = dirname(fileURLToPath(import.meta.url));
const MANIFEST = join(HERE, '..', '..', 'docs', 'migration', 'wave0', '01-baseline-manifest.md');
const PLAN_BASELINE = join(HERE, 'wave0-plan-baseline.txt');

const DISPOSITIONS = new Set(['port', 'replace', 'retire', 'archive']);
const OWNERS = new Set(['API/data', 'Frontend', 'Platform', 'Docs', 'QA', 'Product']);
const KINDS = new Set([
  'code',
  'fixture',
  'policy-runtime',
  'docs',
  'qa',
  'license',
  'generated',
  'config',
  'asset',
]);
const ENTRIES = new Set([
  '-',
  'http',
  'function',
  'worker',
  'cli',
  'route',
  'module',
  'barrel',
  'script',
]);

const args = new Set(process.argv.slice(2));

function usage() {
  console.log(
    readFileSync(fileURLToPath(import.meta.url), 'utf8')
      .split('\n')
      .slice(1, 8)
      .join('\n')
      .replaceAll('// ', '')
      .replaceAll('//', ''),
  );
}

function pinnedPaths() {
  try {
    const out = execFileSync(
      'git',
      ['-C', HUB_DIR, 'ls-tree', '-r', '--name-only', PINNED_SHA, 'control/'],
      {
        encoding: 'utf8',
      },
    );
    return out.trim().split('\n').filter(Boolean).sort();
  } catch {
    console.error('Cannot read ' + PINNED_SHA + ' from the Hub checkout at ' + HUB_DIR + '.');
    console.error('Set HUB_DIR to a Hub clone that has the pinned commit.');
    process.exit(2);
  }
}

function planPaths() {
  return readFileSync(PLAN_BASELINE, 'utf8').trim().split('\n').filter(Boolean).sort();
}

function drift() {
  const current = pinnedPaths();
  const plan = planPaths();
  const planSet = new Set(plan);
  const currentSet = new Set(current);
  const added = current.filter((p) => !planSet.has(p));
  const removed = plan.filter((p) => !currentSet.has(p));
  console.log('pinned ' + current.length + ' paths, plan baseline ' + plan.length + ' paths');
  console.log('added ' + added.length + ', removed ' + removed.length);
  for (const p of added) console.log('added   ' + p);
  for (const p of removed) console.log('removed ' + p);
  return added.length + removed.length;
}

function countBy(rows, index) {
  const counts = new Map();
  for (const { cells } of rows) counts.set(cells[index], (counts.get(cells[index]) ?? 0) + 1);
  return counts;
}

function docTable(lines, heading) {
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) return null;
  const entries = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    const match = line.match(/^\| (.+?) \| (\d+) \|$/);
    if (match) {
      entries.push([match[1], Number(match[2])]);
    } else if (line && !line.startsWith('|')) {
      break;
    }
  }
  return entries;
}

function compareCounts(label, expected, documented, errors) {
  if (!documented) {
    errors.push('missing count table: ' + label);
    return;
  }
  const doc = new Map(documented);
  for (const [key, value] of expected) {
    if (doc.get(key) !== value)
      errors.push(
        label +
          ' count for ' +
          key +
          ': documented ' +
          (doc.get(key) ?? 'missing') +
          ', counted ' +
          value,
      );
  }
  for (const key of doc.keys()) {
    if (!expected.has(key)) errors.push(label + ' count table lists unknown entry: ' + key);
  }
}

function check() {
  const pinned = pinnedPaths();
  const pinnedSet = new Set(pinned);
  const errors = [];
  const rows = [];
  const seen = new Map();
  const lines = readFileSync(MANIFEST, 'utf8').split('\n');
  for (const [index, line] of lines.entries()) {
    if (!line.startsWith('| control/')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length !== 7) continue;
    rows.push({ line: index + 1, cells });
  }
  for (const { line, cells } of rows) {
    const path = cells[0].replaceAll('`', '');
    const [kind, entry, ws, consumer, disp, owner] = cells.slice(1);
    if (seen.has(path))
      errors.push('duplicate path: ' + path + ' (lines ' + seen.get(path) + ' and ' + line + ')');
    seen.set(path, line);
    if (!pinnedSet.has(path)) errors.push('unknown path: ' + path);
    if (!KINDS.has(kind)) errors.push('bad kind at line ' + line + ': ' + kind);
    if (!ENTRIES.has(entry)) errors.push('bad entry point at line ' + line + ': ' + entry);
    if (!ws) errors.push('empty workspace dependency at line ' + line);
    if (!consumer) errors.push('empty consumer at line ' + line);
    if (!DISPOSITIONS.has(disp)) errors.push('bad disposition at line ' + line + ': ' + disp);
    if (!OWNERS.has(owner)) errors.push('bad owner at line ' + line + ': ' + owner);
  }
  const missing = pinned.filter((p) => !seen.has(p));
  for (const p of missing) errors.push('missing path: ' + p);

  // The summary count tables and section headers must match the rows.
  compareCounts('disposition', countBy(rows, 5), docTable(lines, '### By disposition'), errors);
  compareCounts('kind', countBy(rows, 1), docTable(lines, '### By kind'), errors);
  compareCounts('owner', countBy(rows, 6), docTable(lines, '### By owner'), errors);
  const areas = new Map();
  const sections = [];
  let section = null;
  for (const line of lines) {
    if (line.startsWith('#')) {
      const heading = line.match(/^### (.+?) \((\d+) paths?\)$/);
      section = heading ? { name: heading[1], declared: Number(heading[2]), rows: 0 } : null;
      if (section) sections.push(section);
      continue;
    }
    if (!section || !line.startsWith('| control/')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length !== 7) continue;
    section.rows++;
    const area = section.name.split(' · ')[0];
    areas.set(area, (areas.get(area) ?? 0) + 1);
  }
  for (const s of sections) {
    if (s.declared !== s.rows)
      errors.push(
        'section ' + s.name + ': declares ' + s.declared + ' paths, has ' + s.rows + ' rows',
      );
  }
  compareCounts('area', areas, docTable(lines, '### By area'), errors);

  // The baseline pin and the drift table must match the pinned SHA and the plan baseline.
  const field = (name) => {
    const line = lines.find((l) => l.startsWith('| ' + name + ' |'));
    return line ? line.split('|')[2].trim() : null;
  };
  const recordedSha = field('Baseline SHA');
  if (recordedSha !== PINNED_SHA)
    errors.push('Baseline SHA is ' + (recordedSha ?? 'missing') + ', expected ' + PINNED_SHA);
  const rawPaths = field('Manifest paths');
  const recordedPaths = rawPaths === null ? null : Number(rawPaths);
  if (recordedPaths !== pinned.length)
    errors.push(
      'Manifest paths is ' + (recordedPaths ?? 'missing') + ', expected ' + pinned.length,
    );
  const plan = planPaths();
  const planSet = new Set(plan);
  const added = pinned.filter((p) => !planSet.has(p));
  const removed = plan.filter((p) => !pinnedSet.has(p));
  const driftRef = field('Drift reference');
  const driftRefCount = driftRef === null ? null : driftRef.match(/^(\d+) paths/);
  if (!driftRefCount || Number(driftRefCount[1]) !== plan.length)
    errors.push('Drift reference does not record ' + plan.length + ' plan paths');
  const driftResult = field('Drift result');
  const expectedResult = added.length + ' added, ' + removed.length + ' removed';
  if (driftResult !== expectedResult)
    errors.push('Drift result is ' + (driftResult ?? 'missing') + ', expected ' + expectedResult);
  const driftRows = [];
  for (const line of lines) {
    if (!line.startsWith('| control/')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length === 3) driftRows.push({ path: cells[0], direction: cells[1] });
  }
  for (const p of added) {
    if (!driftRows.some((r) => r.path === p && r.direction === 'added'))
      errors.push('drift table missing added path: ' + p);
  }
  for (const p of removed) {
    if (!driftRows.some((r) => r.path === p && r.direction === 'removed'))
      errors.push('drift table missing removed path: ' + p);
  }
  for (const r of driftRows) {
    if (!added.includes(r.path) && !removed.includes(r.path))
      errors.push('drift table lists unknown path: ' + r.path);
  }

  console.log(
    'manifest rows: ' +
      rows.length +
      ', unique paths: ' +
      seen.size +
      ', pinned paths: ' +
      pinned.length,
  );
  console.log(
    'drift: ' +
      added.length +
      ' added, ' +
      removed.length +
      ' removed against ' +
      plan.length +
      ' plan paths',
  );
  if (errors.length) {
    for (const e of errors) console.error('FAIL ' + e);
    console.error(errors.length + ' error(s)');
    return 1;
  }
  console.log(
    'OK: every pinned path appears exactly once with a valid kind, entry point, workspace dependency, consumer, disposition and owner; count tables, section headers and drift match.',
  );
  return 0;
}

if (args.has('--paths')) {
  for (const p of pinnedPaths()) console.log(p);
  process.exit(0);
} else if (args.has('--drift')) {
  drift();
  process.exit(0);
} else if (args.has('--check') || args.size === 0) {
  process.exit(check());
} else {
  usage();
  process.exit(args.has('--help') || args.has('-h') ? 0 : 1);
}
