#!/usr/bin/env bun
/**
 * Validate the committed observability config.
 *
 * Dashboards must be importable Grafana JSON with an environment selector
 * (and a request-ID lookup on the API dashboard); alert rules must name an
 * owner and a runbook; the alertmanager route must deliver every owner the
 * rules use. The check also refuses real-looking hostnames: the repository is
 * public, so only .invalid placeholders belong in committed config.
 *
 * Usage: bun scripts/observability/check-config.mjs
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DASHBOARD_DIR = 'infra/observability/dashboards';
const RULES_FILE = 'infra/observability/alerts/rules.yml';
const ROUTES_FILE = 'infra/observability/alerts/alertmanager.yml';
const SEVERITIES = new Set(['critical', 'warning', 'info']);
const PLACEHOLDER_HOST = /\.invalid$/u;

/** Every URL in a value must point at a placeholder host. */
export function checkHostnames(value, where, problems = []) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/https?:\/\/([^/\s"']+)/gu)) {
      const host = match[1].replace(/:\d+$/u, '');
      if (host.startsWith('$')) continue;
      if (host === 'localhost' || host === '127.0.0.1') continue;
      if (!PLACEHOLDER_HOST.test(host)) {
        problems.push(where + ': real-looking host ' + host + ' (use .invalid)');
      }
    }
  } else if (Array.isArray(value)) {
    value.forEach((entry, index) => checkHostnames(entry, where + '[' + index + ']', problems));
  } else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      checkHostnames(entry, where + '.' + key, problems);
    }
  }
  return problems;
}

export function validateDashboards(dashboards) {
  const problems = [];
  const uids = new Set();
  let requestIdDashboards = 0;
  for (const { file, dashboard } of dashboards) {
    const where = DASHBOARD_DIR + '/' + file;
    if (!dashboard.title) problems.push(where + ': missing title');
    if (!/^[a-z0-9-]+$/u.test(dashboard.uid ?? ''))
      problems.push(where + ': uid must be lower-case dashed');
    if (uids.has(dashboard.uid)) problems.push(where + ': duplicate uid ' + dashboard.uid);
    uids.add(dashboard.uid);
    const variables = dashboard.templating?.list ?? [];
    const names = new Set(variables.map((variable) => variable.name));
    if (!names.has('environment')) problems.push(where + ': no environment selector');
    if (names.has('requestId')) requestIdDashboards += 1;
    const panels = dashboard.panels ?? [];
    if (panels.length === 0) problems.push(where + ': no panels');
    const ids = new Set();
    for (const panel of panels) {
      const panelWhere = where + ' panel ' + panel.id + ' (' + panel.title + ')';
      if (ids.has(panel.id)) problems.push(panelWhere + ': duplicate panel id');
      ids.add(panel.id);
      if (!panel.title) problems.push(panelWhere + ': missing title');
      if (!panel.datasource?.uid?.startsWith('${DS_')) {
        problems.push(panelWhere + ': datasource must be an import placeholder');
      }
      if (!Array.isArray(panel.targets) || panel.targets.length === 0) {
        problems.push(panelWhere + ': no targets');
        continue;
      }
      for (const target of panel.targets) {
        if (!target.refId) problems.push(panelWhere + ': target without refId');
        const query = target.expr ?? target.rawSql;
        if (typeof query !== 'string' || query.trim() === '') {
          problems.push(panelWhere + ': target ' + target.refId + ' has no query');
        }
      }
    }
    problems.push(...checkHostnames(dashboard, where));
  }
  if (requestIdDashboards === 0) problems.push('no dashboard offers a request-ID lookup');
  return problems;
}

export function validateAlertRules(document) {
  const problems = [];
  const owners = new Set();
  const names = new Set();
  const groups = document?.groups;
  if (!Array.isArray(groups) || groups.length === 0) return [RULES_FILE + ': no rule groups'];
  for (const group of groups) {
    if (!group.name) problems.push(RULES_FILE + ': group without a name');
    for (const rule of group.rules ?? []) {
      const where = RULES_FILE + ' ' + (rule.alert ?? '(unnamed rule)');
      if (!rule.alert) problems.push(where + ': missing alert name');
      if (names.has(rule.alert)) problems.push(where + ': duplicate alert name');
      names.add(rule.alert);
      if (typeof rule.expr !== 'string' || rule.expr.trim() === '') {
        problems.push(where + ': missing expr');
      }
      if (typeof rule.for !== 'string' || rule.for.trim() === '') {
        problems.push(where + ': missing for');
      }
      const owner = rule.labels?.owner;
      if (!owner) problems.push(where + ': missing owner label');
      else owners.add(owner);
      if (!SEVERITIES.has(rule.labels?.severity)) {
        problems.push(where + ': severity must be one of ' + [...SEVERITIES].join(', '));
      }
      if (!rule.annotations?.summary) problems.push(where + ': missing summary annotation');
      if (!rule.annotations?.runbook) problems.push(where + ': missing runbook annotation');
    }
  }
  return { problems, owners };
}

export function validateAlertmanager(config, owners) {
  const problems = [];
  const receivers = new Set((config?.receivers ?? []).map((receiver) => receiver.name));
  if (receivers.size === 0) problems.push(ROUTES_FILE + ': no receivers');
  if (!config?.route) return [...problems, ROUTES_FILE + ': no route'];
  if (!receivers.has(config.route.receiver)) {
    problems.push(ROUTES_FILE + ': default receiver ' + config.route.receiver + ' is not defined');
  }
  const routed = new Set([config.route.receiver]);
  const walk = (route, where) => {
    if (!receivers.has(route.receiver)) {
      problems.push(where + ': receiver ' + route.receiver + ' is not defined');
    }
    routed.add(route.receiver);
    for (const matcher of route.matchers ?? []) {
      const match = /owner="?([^"]+)"?/u.exec(matcher);
      if (match) routed.add(match[1]);
    }
    for (const [index, child] of (route.routes ?? []).entries()) {
      walk(child, where + '.routes[' + index + ']');
    }
  };
  walk(config.route, 'route');
  for (const owner of owners) {
    if (!routed.has(owner)) problems.push(ROUTES_FILE + ': owner ' + owner + ' has no route');
  }
  for (const receiver of receivers) {
    if (!routed.has(receiver))
      problems.push(ROUTES_FILE + ': receiver ' + receiver + ' is never routed to');
  }
  problems.push(...checkHostnames(config, ROUTES_FILE));
  return problems;
}

/** Reads and validates everything from a repository root. */
export function checkRepository(root = REPO_ROOT) {
  const problems = [];
  const dashboards = readdirSync(join(root, DASHBOARD_DIR))
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => ({
      file,
      dashboard: JSON.parse(readFileSync(join(root, DASHBOARD_DIR, file), 'utf8')),
    }));
  problems.push(...validateDashboards(dashboards));
  const rules = Bun.YAML.parse(readFileSync(join(root, RULES_FILE), 'utf8'));
  const ruleCheck = validateAlertRules(rules);
  problems.push(...ruleCheck.problems);
  const routes = Bun.YAML.parse(readFileSync(join(root, ROUTES_FILE), 'utf8'));
  problems.push(...validateAlertmanager(routes, ruleCheck.owners ?? new Set()));
  return problems;
}

if (import.meta.main) {
  const problems = checkRepository();
  if (problems.length > 0) {
    console.error(problems.length + ' observability config problem(s):');
    for (const problem of problems) console.error('  ' + problem);
    process.exit(1);
  }
  console.log('Observability config is consistent.');
}
