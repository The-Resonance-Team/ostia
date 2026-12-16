import { describe, expect, test } from 'bun:test';
import { parseSorting, sortingParams } from './sort-params';

const initial = [{ id: 'status', desc: false }];

describe('parseSorting', () => {
  test('falls back to the initial sort without params', () => {
    expect(parseSorting(new URLSearchParams(), { initial })).toEqual(initial);
  });

  test('reads the column and direction', () => {
    expect(parseSorting(new URLSearchParams('sort=headroom&dir=desc'), { initial })).toEqual([
      { id: 'headroom', desc: true },
    ]);
  });

  test('ignores a column that is not allowed', () => {
    expect(
      parseSorting(new URLSearchParams('sort=secret&dir=desc'), {
        initial,
        allowed: ['status', 'headroom'],
      }),
    ).toEqual(initial);
  });

  test('uses the descending default for desc-first columns', () => {
    expect(
      parseSorting(new URLSearchParams('sort=last-measured'), {
        initial,
        descFirst: ['last-measured'],
      }),
    ).toEqual([{ id: 'last-measured', desc: true }]);
  });

  test('an explicit direction wins over the desc-first default', () => {
    expect(
      parseSorting(new URLSearchParams('sort=last-measured&dir=asc'), {
        initial,
        descFirst: ['last-measured'],
      }),
    ).toEqual([{ id: 'last-measured', desc: false }]);
  });
});

describe('sortingParams', () => {
  test('writes the first sort entry', () => {
    expect(sortingParams([{ id: 'headroom', desc: true }])).toEqual({
      sort: 'headroom',
      dir: 'desc',
    });
  });

  test('an empty sort clears both params', () => {
    expect(sortingParams([])).toEqual({ sort: undefined, dir: undefined });
  });
});
