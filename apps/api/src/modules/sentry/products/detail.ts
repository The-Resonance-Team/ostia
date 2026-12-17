import { Injectable } from '@nestjs/common';
import type { SentryDetailSection, SentryResourceDetail, SentryService } from '@ostia/contracts';
import type { SentryAccountDocument } from '../account';
import { SentryInventoryService } from './inventory';

/**
 * One Sentry project's detail.
 *
 * The project is looked up in the Account's inventory; a partial read keeps
 * its warnings as an unavailable section so a missing project is never
 * presented as absent when an organization failed.
 */
@Injectable()
export class SentryDetailService {
  constructor(private readonly inventory: SentryInventoryService) {}

  async detail(
    document: SentryAccountDocument,
    id: string,
    service?: SentryService,
  ): Promise<SentryResourceDetail> {
    const report = await this.inventory.inventory(document, service);
    const found = report.resources.find((entry) => entry.id === id);
    const sections: SentryDetailSection[] = [
      found === undefined
        ? {
            label: 'Resource',
            status: 'unavailable',
            data: 'The project was not found in the organizations Sentry returned.',
          }
        : {
            label: 'Resource',
            status: 'available',
            data: {
              id: found.id,
              kind: found.kind,
              name: found.name,
              ...found.metadata,
            },
          },
    ];
    if (report.warnings.length > 0)
      sections.push({ label: 'Warnings', status: 'unavailable', data: report.warnings });
    return {
      id,
      kind: found?.kind ?? 'sentry-resource',
      ...(found?.name === undefined ? {} : { name: found.name }),
      ...(found?.consoleUrl === undefined ? {} : { consoleUrl: found.consoleUrl }),
      sections,
    };
  }
}
