#!/usr/bin/env bun
/**
 * Fail when an app under apps/ is not a complete deployable workspace.
 *
 * Every app must be a private @ostia package with the build, lint, typecheck
 * and check scripts the CI lanes call. A new app therefore cannot land without
 * joining the build lane.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const apps = readdirSync('apps', { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join('apps', entry.name, 'package.json')))
  .map((entry) => entry.name)
  .sort();
const requiredScripts = ['build', 'lint', 'typecheck', 'check'];
const problems = [];

for (const app of apps) {
  const manifest = JSON.parse(readFileSync(join('apps', app, 'package.json'), 'utf8'));
  if (!manifest.name?.startsWith('@ostia/')) problems.push(app + ' is not an @ostia package');
  if (manifest.private !== true) problems.push(app + ' must stay private');
  for (const script of requiredScripts) {
    if (!manifest.scripts?.[script]) problems.push(app + ' has no "' + script + '" script');
  }
}

if (!existsSync('bun.lock')) problems.push('bun.lock is missing');
if (apps.length === 0) problems.push('apps/ has no deployable');

console.log('Deployables (' + apps.length + '): ' + apps.join(', '));
if (problems.length > 0) {
  console.error(problems.length + ' deployable problem(s):');
  for (const problem of problems) console.error('  ' + problem);
  process.exit(1);
}
