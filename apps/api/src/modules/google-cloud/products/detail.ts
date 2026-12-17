import { Injectable } from '@nestjs/common';
import type {
  GoogleCloudDetailSection,
  GoogleCloudResourceDetail,
  GoogleCloudService,
} from '@ostia/contracts';
import type { GoogleCloudAccountDocument } from '../account';
import { GoogleCloudInventoryService } from './inventory';

/**
 * One Google Cloud asset's detail.
 *
 * The asset is looked up in the Account's inventory (optionally narrowed by
 * service); a partial read keeps its warnings as an unavailable section so a
 * missing asset is never presented as absent when a page failed.
 */
@Injectable()
export class GoogleCloudDetailService {
  constructor(private readonly inventory: GoogleCloudInventoryService) {}

  async detail(
    document: GoogleCloudAccountDocument,
    id: string,
    service?: GoogleCloudService,
  ): Promise<GoogleCloudResourceDetail> {
    const report = await this.inventory.inventory(document, service);
    const found = report.resources.find((entry) => entry.id === id);
    const sections: GoogleCloudDetailSection[] = [
      found === undefined
        ? {
            label: 'Asset',
            status: 'unavailable',
            data: 'The asset was not found in the pages Google Cloud returned.',
          }
        : {
            label: 'Asset',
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
      kind: found?.kind ?? 'google-resource',
      ...(found?.name === undefined ? {} : { name: found.name }),
      ...(found?.consoleUrl === undefined ? {} : { consoleUrl: found.consoleUrl }),
      sections,
    };
  }
}
