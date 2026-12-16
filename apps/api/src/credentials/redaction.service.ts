import { Injectable } from '@nestjs/common';
import { CredentialAdapters } from './credential-adapters';
import { storedCredentialAdapters } from './stored-adapters.provider';
import { redactText } from './redact';
import { cloudflareSecrets } from './cloudflare-auth';

/**
 * Scrubs stored Credential values out of text before it is logged or stored.
 *
 * The Credential adapters know every declared field; this service reads each
 * one that is configured and collects its value. An adapter that cannot yield
 * a value (unconfigured, or a Provider API error) is skipped: redaction must
 * never fail the operation it protects.
 *
 * The collected values are the file and environment values behind the
 * adapters - the only place a secret can enter a decision detail or an error
 * message.
 */
@Injectable()
export class RedactionService {
  constructor(private readonly credentials: CredentialAdapters) {}

  /** Redacts every stored Credential value that appears in `text`. */
  redact(text: string): string {
    return redactText(text, this.secretValues());
  }

  /** Every Credential value the adapters can yield right now. */
  secretValues(): string[] {
    const values: string[] = [];
    for (const { provider, fields, optionalFields } of storedCredentialAdapters) {
      const adapter = this.credentials.find(provider);
      if (adapter === undefined) continue;
      for (const capability of adapter.features) {
        const names = new Set([
          ...(fields[capability] ?? []),
          ...(optionalFields?.[capability] ?? []),
        ]);
        if (names.size === 0) continue;
        for (const account of adapter.accounts()) {
          try {
            const credentials = adapter.get(capability, account);
            values.push(...Object.values(credentials), ...cloudflareSecrets(credentials));
          } catch {
            // An unconfigured adapter cannot yield credentials for this scope.
          }
        }
      }
    }
    return values;
  }
}
