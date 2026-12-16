import { Injectable } from '@nestjs/common';
import type { QuotaReport, QuotaSnapshot } from '@ostia/contracts';
import { CAPABILITIES, type Capability } from '../providers/capability';
import { QuotaTracker } from './quota-tracker';

/** One Provider Account and Capability as the quota API reports it. */
export type { QuotaReport };

/**
 * Quota headroom as the dashboard sees it: every Provider and Capability with
 * its usage, percentage and whether it counts as exhausted right now.
 */
@Injectable()
export class QuotaReportService {
  constructor(private readonly tracker: QuotaTracker) {}

  /** Every Provider for one Capability, or every Capability when omitted. */
  async report(capability?: Capability): Promise<QuotaReport[]> {
    const capabilities: readonly Capability[] = capability ? [capability] : CAPABILITIES;
    const snapshots = await this.tracker.snapshotsFor(capabilities);
    const observedAt = new Date().toISOString();
    return snapshots.map((snapshot) => ({
      ...toReport(snapshot),
      observedAt: snapshot.measurement?.observedAt ?? observedAt,
      source:
        snapshot.measurement?.source ??
        this.tracker.source(snapshot.provider, snapshot.capability, snapshot.account),
    }));
  }
}

export function toReport(snapshot: QuotaSnapshot): QuotaReport {
  const { headroomPercent } = snapshot;
  const unknown = headroomPercent === null;
  return {
    ...snapshot,
    // Unknown counts as exhausted (ADR 0001, fail-closed): the dashboard must
    // show the same number the router acts on, not a hopeful one.
    headroom: unknown ? 0 : headroomPercent / 100,
    unknown,
  };
}
