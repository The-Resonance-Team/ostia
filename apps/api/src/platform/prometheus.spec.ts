import { describe, expect, test } from 'bun:test';
import { renderPrometheus } from './prometheus';

const identity = { version: '0.1.0', sha: 'abc123', environment: 'staging' };

describe('renderPrometheus', () => {
  test('renders build info with the environment', () => {
    const text = renderPrometheus({ counters: {}, recent: [] }, identity);
    expect(text).toContain(
      'ostia_build_info{environment="staging",version="0.1.0",sha="abc123"} 1',
    );
  });

  test('maps request and response counters to stable metric names', () => {
    const text = renderPrometheus(
      {
        counters: { 'http.requests': 7, 'http.responses.200': 5, 'http.responses.503': 2 },
        recent: [],
      },
      identity,
    );
    expect(text).toContain('ostia_http_requests_total{environment="staging"} 7');
    expect(text).toContain('ostia_http_responses_total{environment="staging",status="200"} 5');
    expect(text).toContain('ostia_http_responses_total{environment="staging",status="503"} 2');
  });

  test('keeps other counters addressable by name', () => {
    const text = renderPrometheus({ counters: { 'readiness.telemetry': 3 }, recent: [] }, identity);
    expect(text).toContain(
      'ostia_counter_total{environment="staging",name="readiness.telemetry"} 3',
    );
  });

  test('escapes label values', () => {
    const text = renderPrometheus(
      { counters: { 'odd.counter': 1 }, recent: [] },
      { ...identity, environment: 'a"b' },
    );
    expect(text).toContain('name="odd.counter"');
    expect(text).toContain('environment="a\\"b"');
  });
});
