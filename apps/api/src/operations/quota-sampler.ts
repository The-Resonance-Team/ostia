import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { KeyLifecycle } from '../access-keys/key-lifecycle';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { CredentialChecks } from '../credentials/credential-checks';
import { RedactionService } from '../credentials/redaction.service';
import { getHostedState } from '../hosted-state';
import { CAPABILITIES } from '../providers/capability';
import { activeProviderNames } from '../providers/provider';
import { QuotaTracker } from '../quotas/quota-tracker';
import { Observations } from './observations';

/** How often the local sampler checks for due work. */
export const SAMPLE_INTERVAL_MS = 600_000;

/** Whether a capture is due: no previous attempt, or one older than the interval. */
export function samplerDue(lastAttemptAt: string | null | undefined, now: number): boolean {
  if (!lastAttemptAt) return true;
  const last = Date.parse(lastAttemptAt);
  return !Number.isFinite(last) || now - last >= SAMPLE_INTERVAL_MS;
}

@Injectable()
export class QuotaSampler implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private accessTimer?: ReturnType<typeof setTimeout>;
  private readonly logger = new Logger(QuotaSampler.name);
  private pending?: Promise<number>;

  constructor(
    private readonly tracker: QuotaTracker,
    private readonly credentials: CredentialAdapters,
    private readonly observations: Observations,
    private readonly keys: KeyLifecycle,
    private readonly redaction: RedactionService,
    private readonly credentialChecks: CredentialChecks,
  ) {}

  onModuleInit() {
    if (getHostedState()) return;
    void this.captureOnStart().catch(() => this.logger.warn('Could not record quota observations'));
    this.timer = setInterval(() => {
      void this.capture().catch(() => this.logger.warn('Could not record quota observations'));
    }, SAMPLE_INTERVAL_MS);
    this.timer.unref();
    if (new Date().getUTCHours() === 20) this.checkAccess();
    this.scheduleAccessCheck();
  }

  private scheduleAccessCheck() {
    const now = Date.now();
    const next = new Date(now);
    next.setUTCHours(20, 0, 0, 0);
    if (next.getTime() <= now) next.setUTCDate(next.getUTCDate() + 1);
    this.accessTimer = setTimeout(() => {
      this.scheduleAccessCheck();
      this.checkAccess();
    }, next.getTime() - now);
    this.accessTimer.unref();
  }

  private checkAccess() {
    void this.credentialChecks
      .daily()
      .catch(() => this.logger.warn('Could not check provider access'));
  }

  /**
   * The first capture after boot, when one is due.
   *
   * A restart must not blank the Analytics page for ten minutes: when the last
   * attempt is older than the interval (or there was none) and at least one
   * Provider Account has Credentials, measure now. Nothing configured means
   * nothing to measure, so a test or a bare boot records no collector run.
   */
  private async captureOnStart() {
    if (!this.hasConfiguredAccount()) return;
    const collector = await this.observations.collector().catch(() => null);
    if (!samplerDue(collector?.lastAttemptAt, Date.now())) return;
    await this.capture();
  }

  private hasConfiguredAccount(): boolean {
    return activeProviderNames.some((provider) =>
      this.credentials
        .accounts(provider)
        .some((account) =>
          CAPABILITIES.some((capability) =>
            this.credentials.isConfigured(provider, capability, account),
          ),
        ),
    );
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    clearTimeout(this.accessTimer);
  }

  capture(): Promise<number> {
    return (this.pending ??= this.record().finally(() => {
      this.pending = undefined;
    }));
  }

  private async record() {
    const attemptedAt = new Date().toISOString();
    try {
      await this.keys
        .reconcileRetired()
        .catch(() => this.logger.warn('Could not reconcile retired Flow keys'));
      await this.tracker.refresh();
      const observedAt = new Date().toISOString();
      const measured = (await this.tracker.snapshotsFor(CAPABILITIES)).filter(
        ({ provider, capability, account, usage }) =>
          usage && this.credentials.isConfigured(provider, capability, account),
      );
      await this.observations.recordQuotas(
        measured.map(({ provider, account, capability, usage, headroomPercent, measurement }) => ({
          provider,
          account,
          capability,
          sample: {
            observedAt,
            headroomPercent,
            measurement,
            used: usage?.used ?? null,
            limit: usage?.limit ?? null,
          },
        })),
        observedAt,
      );
      await this.observations
        .recordCollector({ attemptedAt, succeededAt: observedAt })
        .catch(() => this.logger.warn('Could not record the quota collector run'));
      return measured.length;
    } catch (error) {
      await this.observations
        .recordCollector({
          attemptedAt,
          error: this.redaction
            .redact(error instanceof Error ? error.message : String(error))
            .slice(0, 500),
        })
        .catch(() => this.logger.warn('Could not record the quota collector failure'));
      throw error;
    }
  }
}
