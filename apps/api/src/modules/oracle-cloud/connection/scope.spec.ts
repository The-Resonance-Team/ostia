import { describe, expect, test } from 'bun:test';
import { readOracleCompartmentScope } from './scope';

const TENANCY = 'ocid1.tenancy.oc1..fixture';
const CHILD = 'ocid1.compartment.oc1..fixture';
const OTHER_TENANCY = 'ocid1.tenancy.oc1..other';

describe('Oracle compartment scope', () => {
  test('an empty value selects the resource tenancy root explicitly', () => {
    expect(readOracleCompartmentScope('', TENANCY)).toEqual({
      tenancy: TENANCY,
      compartment: TENANCY,
      root: true,
    });
    expect(readOracleCompartmentScope(undefined, TENANCY).root).toBe(true);
  });

  test('the tenancy OCID is the root compartment', () => {
    expect(readOracleCompartmentScope(TENANCY, TENANCY)).toEqual({
      tenancy: TENANCY,
      compartment: TENANCY,
      root: true,
    });
  });

  test('a child compartment is never reported as the root', () => {
    expect(readOracleCompartmentScope(CHILD, TENANCY)).toEqual({
      tenancy: TENANCY,
      compartment: CHILD,
      root: false,
    });
  });

  test('another tenancy OCID is refused instead of read as a child compartment', () => {
    expect(() => readOracleCompartmentScope(OTHER_TENANCY, TENANCY)).toThrow(
      /root compartment must be this Account resource tenancy/u,
    );
  });

  test('a malformed compartment is refused, not silently replaced by the root', () => {
    expect(() => readOracleCompartmentScope('not-an-ocid', TENANCY)).toThrow(
      /Enter a compartment OCID or select Tenancy root/u,
    );
  });
});
