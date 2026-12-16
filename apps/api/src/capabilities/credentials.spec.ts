import { afterEach, describe, expect, test } from 'bun:test';
import { providerCompartment } from './credentials';

const TENANCY = 'ocid1.tenancy.oc1..example';
const COMPARTMENT = 'ocid1.compartment.oc1..example';
const saved = process.env.ORACLE_COMPARTMENT_OCID;

afterEach(() => {
  if (saved === undefined) delete process.env.ORACLE_COMPARTMENT_OCID;
  else process.env.ORACLE_COMPARTMENT_OCID = saved;
});

describe('providerCompartment', () => {
  test('defaults to the tenancy (the root compartment)', () => {
    delete process.env.ORACLE_COMPARTMENT_OCID;
    expect(providerCompartment({}, TENANCY)).toBe(TENANCY);
  });

  test('uses the stored field when the Account sets it', () => {
    expect(providerCompartment({ oracleCompartmentId: COMPARTMENT }, TENANCY)).toBe(COMPARTMENT);
  });

  test('falls back to the environment variable when named', () => {
    process.env.ORACLE_COMPARTMENT_OCID = COMPARTMENT;
    expect(providerCompartment({}, TENANCY, 'ORACLE_COMPARTMENT_OCID')).toBe(COMPARTMENT);
  });

  test('the stored field wins over the environment', () => {
    process.env.ORACLE_COMPARTMENT_OCID = 'ocid1.compartment.oc1..from-env';
    expect(
      providerCompartment({ oracleCompartmentId: COMPARTMENT }, TENANCY, 'ORACLE_COMPARTMENT_OCID'),
    ).toBe(COMPARTMENT);
  });

  test('an empty value is not a compartment', () => {
    process.env.ORACLE_COMPARTMENT_OCID = '';
    expect(
      providerCompartment({ oracleCompartmentId: '' }, TENANCY, 'ORACLE_COMPARTMENT_OCID'),
    ).toBe(TENANCY);
  });
});
