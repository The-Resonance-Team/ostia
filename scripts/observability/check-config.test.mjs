import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkHostnames,
  checkRepository,
  validateAlertmanager,
  validateAlertRules,
  validateDashboards,
} from './check-config.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dashboard = (file) =>
  JSON.parse(readFileSync(join(ROOT, 'infra/observability/dashboards', file), 'utf8'));
const rules = () =>
  Bun.YAML.parse(readFileSync(join(ROOT, 'infra/observability/alerts/rules.yml'), 'utf8'));
const routes = () =>
  Bun.YAML.parse(readFileSync(join(ROOT, 'infra/observability/alerts/alertmanager.yml'), 'utf8'));

describe('observability config', () => {
  test('the committed config is consistent', () => {
    expect(checkRepository(ROOT)).toEqual([]);
  });

  test('a dashboard without an environment selector is refused', () => {
    const copy = structuredClone(dashboard('api-overview.json'));
    copy.templating.list = copy.templating.list.filter((entry) => entry.name !== 'environment');
    const problems = validateDashboards([{ file: 'api-overview.json', dashboard: copy }]);
    expect(problems.join('\n')).toContain('no environment selector');
  });

  test('losing the request-ID lookup is refused', () => {
    const copy = structuredClone(dashboard('api-overview.json'));
    copy.templating.list = copy.templating.list.filter((entry) => entry.name !== 'requestId');
    const problems = validateDashboards([{ file: 'api-overview.json', dashboard: copy }]);
    expect(problems.join('\n')).toContain('no dashboard offers a request-ID lookup');
  });

  test('a rule without an owner is refused', () => {
    const copy = structuredClone(rules());
    delete copy.groups[0].rules[0].labels.owner;
    const { problems } = validateAlertRules(copy);
    expect(problems.join('\n')).toContain('missing owner label');
  });

  test('a rule without a runbook is refused', () => {
    const copy = structuredClone(rules());
    delete copy.groups[0].rules[0].annotations.runbook;
    const { problems } = validateAlertRules(copy);
    expect(problems.join('\n')).toContain('missing runbook annotation');
  });

  test('an owner without a route is refused', () => {
    const problems = validateAlertmanager(routes(), new Set(['ghost-owner']));
    expect(problems.join('\n')).toContain('owner ghost-owner has no route');
  });

  test('a route to an undefined receiver is refused', () => {
    const copy = structuredClone(routes());
    copy.route.routes.push({ matchers: [], receiver: 'nobody' });
    const problems = validateAlertmanager(copy, new Set());
    expect(problems.join('\n')).toContain('receiver nobody is not defined');
  });

  test('a real-looking hostname is refused', () => {
    expect(checkHostnames('https://alerts.example.com/hook', 'test')).toEqual([
      'test: real-looking host alerts.example.com (use .invalid)',
    ]);
    expect(checkHostnames('https://alerts.example.invalid/hook', 'test')).toEqual([]);
    expect(checkHostnames('https://$HOST/hook', 'test')).toEqual([]);
  });
});
