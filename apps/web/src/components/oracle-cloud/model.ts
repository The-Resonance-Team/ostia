import type {
  OracleCloudAccountSummary,
  OracleCloudFailure,
  OracleServiceScopeSummary,
} from '@ostia/contracts';

/** A compartment is the root only when it is the resource tenancy itself. */
export function scopeLabel(scope: { tenancy: string; compartment: string }): string {
  return scope.compartment === scope.tenancy ? 'Tenancy root' : scope.compartment;
}

/**
 * How a failure reads: an explicit 401/403 is a rejection, everything else
 * (rate limit, timeout, malformed, upstream, network) is ambiguous and is
 * never shown as a permission problem.
 */
export function failureTone(kind: OracleCloudFailure['kind']): 'rejected' | 'ambiguous' {
  return kind === 'unauthorized' || kind === 'forbidden' ? 'rejected' : 'ambiguous';
}

/** The non-secret label of one signing principal. */
export function principalLabel(signing: { user: string; fingerprint: string }): string {
  return `${signing.user.slice(-8)} · ${signing.fingerprint.slice(-5)}`;
}

/** One row per Service connection, the Account defaults included. */
export function serviceRows(account: OracleCloudAccountSummary | undefined): {
  capability: string;
  principal: string;
  scope: string;
  overridden: boolean;
}[] {
  if (account === undefined) return [];
  return account.services.map((service: OracleServiceScopeSummary) => ({
    capability: service.capability,
    principal: principalLabel(service.signing),
    scope: scopeLabel(service.scope),
    overridden: service.overridden,
  }));
}

/** Count the failures by whether OCI actually rejected the principal. */
export function failureSummary(failures: readonly OracleCloudFailure[]): {
  rejected: number;
  ambiguous: number;
} {
  let rejected = 0;
  let ambiguous = 0;
  for (const failure of failures) {
    if (failureTone(failure.kind) === 'rejected') rejected += 1;
    else ambiguous += 1;
  }
  return { rejected, ambiguous };
}
