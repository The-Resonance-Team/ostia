#!/usr/bin/env bun
/**
 * Keep docs/security/threat-model.md complete.
 *
 * The threat model is a release document: it must name every actor with its
 * host, Workspace scope and permissions, and every required threat must keep a
 * mitigation (or a linked ticket) plus a residual entry. A missing row or an
 * emptied cell fails the lane instead of silently shrinking the model.
 */
import { readFileSync } from 'node:fs';

export const THREAT_MODEL = 'docs/security/threat-model.md';
export const ACTOR_COLUMNS = ['Actor', 'Host', 'Workspace scope', 'Permissions'];
export const THREAT_COLUMNS = [
  'ID',
  'Threat',
  'Scenario',
  'Impact',
  'Mitigation',
  'Residual risk or ticket',
];
export const REQUIRED_ACTORS = [
  'anonymous visitor',
  'operator user',
  'gateway key',
  'mcp oauth',
  'background job',
  'tcp proxy client',
  'provider upstream',
  'release operator',
];
export const REQUIRED_THREATS = [
  'credential exposure',
  'wrong tenant',
  'replay',
  'ssrf',
  'upstream timeout',
  'release supply chain',
];

/** Every Markdown pipe table as headers plus row objects. */
export function parseTables(markdown) {
  const tables = [];
  let current;
  for (const line of markdown.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) {
      current = undefined;
      continue;
    }
    const cells = trimmed
      .replace(/^\|/u, '')
      .replace(/\|$/u, '')
      .split('|')
      .map((cell) => cell.trim());
    if (!current) {
      current = { headers: cells, rows: [] };
      tables.push(current);
      continue;
    }
    if (cells.every((cell) => /^:?-{3,}:?$/u.test(cell))) continue;
    current.rows.push(
      Object.fromEntries(current.headers.map((header, index) => [header, cells[index] ?? ''])),
    );
  }
  return tables;
}

export function checkThreatModel(markdown) {
  const problems = [];
  const tables = parseTables(markdown);

  const actorTable = tables.find((table) =>
    ACTOR_COLUMNS.every((column) => table.headers.includes(column)),
  );
  if (!actorTable) {
    problems.push('missing the actor table with columns ' + ACTOR_COLUMNS.join(', '));
  } else {
    for (const actor of REQUIRED_ACTORS) {
      const row = actorTable.rows.find((entry) =>
        (entry.Actor ?? '').toLowerCase().includes(actor),
      );
      if (!row) {
        problems.push('actor table is missing ' + actor);
        continue;
      }
      for (const column of ['Host', 'Workspace scope', 'Permissions']) {
        if ((row[column] ?? '').trim().length < 3) {
          problems.push('actor ' + actor + ' has an empty ' + column);
        }
      }
    }
  }

  const threatTable = tables.find((table) =>
    THREAT_COLUMNS.every((column) => table.headers.includes(column)),
  );
  if (!threatTable) {
    problems.push('missing the threat table with columns ' + THREAT_COLUMNS.join(', '));
    return problems;
  }
  for (const threat of REQUIRED_THREATS) {
    const row = threatTable.rows.find((entry) =>
      (entry.Threat ?? '').toLowerCase().includes(threat),
    );
    if (!row) {
      problems.push('threat table is missing ' + threat);
      continue;
    }
    const mitigation = (row.Mitigation ?? '').trim();
    if (mitigation.length < 20 && !/#\d+/u.test(mitigation)) {
      problems.push('threat ' + threat + ' needs a mitigation or a linked ticket');
    }
    if (/ticket/iu.test(mitigation) && !/#\d+/u.test(mitigation)) {
      problems.push('threat ' + threat + ' mentions a ticket without a link');
    }
    if (!(row['Residual risk or ticket'] ?? '').trim()) {
      problems.push('threat ' + threat + ' has no residual risk or ticket');
    }
  }
  return problems;
}

if (import.meta.main) {
  try {
    const problems = checkThreatModel(readFileSync(THREAT_MODEL, 'utf8'));
    if (problems.length > 0) {
      console.error('Threat model check failed:');
      for (const problem of problems) console.error('  ' + problem);
      process.exit(1);
    }
    console.log('Threat model names every actor and keeps a mitigation for every threat.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
