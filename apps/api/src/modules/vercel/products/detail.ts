import { Injectable } from '@nestjs/common';
import type { VercelDetailSection, VercelResourceDetail, VercelService } from '@ostia/contracts';
import type { VercelAccountDocument } from '../account';
import { VercelInventoryService } from './inventory';

/**
 * One Vercel resource's detail.
 *
 * The resource is looked up in the Account's inventory; a partial read keeps
 * its warnings as an unavailable section so a missing resource is never
 * presented as absent when a page failed.
 */
@Injectable()
export class VercelDetailService {
  constructor(private readonly inventory: VercelInventoryService) {}

  async detail(
    document: VercelAccountDocument,
    id: string,
    service?: VercelService,
  ): Promise<VercelResourceDetail> {
    const report = await this.inventory.inventory(document, service);
    const found = report.resources.find((entry) => entry.id === id);
    const sections: VercelDetailSection[] = [
      found === undefined
        ? {
            label: 'Resource',
            status: 'unavailable',
            data: 'The resource was not found in the pages Vercel returned.',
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
      kind: found?.kind ?? 'vercel-resource',
      ...(found?.name === undefined ? {} : { name: found.name }),
      ...(found?.consoleUrl === undefined ? {} : { consoleUrl: found.consoleUrl }),
      sections,
    };
  }
}
