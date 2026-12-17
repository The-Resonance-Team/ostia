import { Injectable } from '@nestjs/common';
import type { AzureDetailSection, AzureResourceDetail, AzureService } from '@ostia/contracts';
import type { AzureAccountDocument } from '../account';
import { AzureInventoryService } from './inventory';

/**
 * One Azure resource's detail.
 *
 * The resource is looked up in the Account's inventory (optionally narrowed by
 * service); a partial read keeps its warnings as an unavailable section so a
 * missing resource is never presented as absent when a page failed.
 */
@Injectable()
export class AzureDetailService {
  constructor(private readonly inventory: AzureInventoryService) {}

  async detail(
    document: AzureAccountDocument,
    id: string,
    service?: AzureService,
  ): Promise<AzureResourceDetail> {
    const report = await this.inventory.inventory(document, service);
    const found = report.resources.find((entry) => entry.id === id);
    const sections: AzureDetailSection[] = [
      found === undefined
        ? {
            label: 'Resource',
            status: 'unavailable',
            data: 'The resource was not found in the pages Azure returned.',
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
      kind: found?.kind ?? 'azure-resource',
      ...(found?.name === undefined ? {} : { name: found.name }),
      ...(found?.consoleUrl === undefined ? {} : { consoleUrl: found.consoleUrl }),
      sections,
    };
  }
}
