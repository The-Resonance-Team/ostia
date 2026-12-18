import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { checkThreatModel, THREAT_MODEL } from './check-threat-model.mjs';

const real = readFileSync(THREAT_MODEL, 'utf8');

describe('threat model check', () => {
  test('the checked-in threat model is complete', () => {
    expect(checkThreatModel(real)).toEqual([]);
  });

  test('fails when a required threat row is removed', () => {
    const broken = real
      .split('\n')
      .filter((line) => !/^\| T-05\s*\|/u.test(line))
      .join('\n');
    expect(checkThreatModel(broken)).toContain('threat table is missing upstream timeout');
  });

  test('fails when the release supply-chain row is removed', () => {
    const broken = real
      .split('\n')
      .filter((line) => !/^\| T-06\s*\|/u.test(line))
      .join('\n');
    expect(checkThreatModel(broken)).toContain('threat table is missing release supply chain');
  });

  test('fails when a threat loses its mitigation', () => {
    const broken = real.replace(
      /^\| T-01 \|.*$/mu,
      '| T-01 | Credential exposure | scenario | impact |  | none |',
    );
    expect(checkThreatModel(broken)).toContain(
      'threat credential exposure needs a mitigation or a linked ticket',
    );
  });

  test('fails when a mitigation mentions a ticket without a link', () => {
    const broken = real.replace(
      /^\| T-03 \|.*$/mu,
      '| T-03 | Replay | scenario | impact | See the ticket. | |',
    );
    const problems = checkThreatModel(broken);
    expect(problems).toContain('threat replay mentions a ticket without a link');
    expect(problems).toContain('threat replay has no residual risk or ticket');
  });

  test('fails when an actor row is removed', () => {
    const broken = real
      .split('\n')
      .filter((line) => !/^\| TCP proxy client\s*\|/u.test(line))
      .join('\n');
    expect(checkThreatModel(broken)).toContain('actor table is missing tcp proxy client');
  });

  test('fails when the actor table loses a required column', () => {
    const broken = real.replace(/^\| Actor\s+\|.*Permissions.*$/mu, '| Actor | Host |');
    expect(checkThreatModel(broken).join('\n')).toContain('missing the actor table');
  });

  test('fails when an actor row has an empty permission cell', () => {
    const broken = real.replace(
      /^\| Anonymous visitor\s+\|.*$/mu,
      '| Anonymous visitor | Apex | None |  |',
    );
    expect(checkThreatModel(broken)).toContain('actor anonymous visitor has an empty Permissions');
  });
});
