#!/usr/bin/env bun
/**
 * Machine-check a workflow's success gate against its lane manifest.
 *
 * The success job passes in the needs context as JSON. Every lane the manifest
 * requires must be present and successful. A skipped lane passes only when the
 * manifest documents it as optional; a lane wired into needs but absent from
 * the manifest fails, so the gate cannot silently drift from the workflow.
 *
 * Usage: NEEDS='{...}' bun scripts/ci/check-lanes.mjs --manifest .github/ci-lanes.json
 */
import { readFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const index = argv.indexOf(name);
  return index === -1 ? fallback : argv[index + 1];
};

const manifestPath = option('--manifest', '.github/ci-lanes.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const needs = JSON.parse(process.env.NEEDS ?? '{}');
const required = manifest.required ?? [];
const optional = manifest.optional ?? {};
const stubs = manifest.stubs ?? {};

const problems = [];
for (const lane of required) {
  const result = needs[lane]?.result;
  if (!result) {
    problems.push('required lane ' + lane + ' is missing from needs');
    continue;
  }
  if (result === 'success') continue;
  if (result === 'skipped' && optional[lane]) continue;
  problems.push(
    'required lane ' +
      lane +
      ' finished ' +
      result +
      (result === 'skipped' ? ' without a documented reason' : ''),
  );
}
for (const lane of Object.keys(needs)) {
  if (!required.includes(lane))
    problems.push('lane ' + lane + ' is wired but not declared in ' + manifestPath);
}

const width = Math.max(4, ...required.map((lane) => lane.length));
console.log('Lane plan: ' + manifestPath);
for (const lane of required) {
  const result = needs[lane]?.result ?? 'MISSING';
  const notes = [];
  if (stubs[lane]) notes.push('partial: ' + stubs[lane]);
  if (optional[lane]) notes.push('optional: ' + optional[lane]);
  console.log(
    '  ' +
      lane.padEnd(width) +
      '  ' +
      result +
      (notes.length ? '  (' + notes.join('; ') + ')' : ''),
  );
}

if (problems.length > 0) {
  console.error(problems.length + ' lane problem(s):');
  for (const problem of problems) console.error('  ' + problem);
  process.exit(1);
}
console.log('Every required lane is present and successful.');
