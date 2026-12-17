import { Injectable } from '@nestjs/common';
import type { AwsDetailSection, AwsResourceDetail, AwsService } from '@ostia/contracts';
import type { AwsAccountDocument } from '../account';
import { AwsInventoryService } from './inventory';

/**
 * One AWS resource's detail.
 *
 * The resource is looked up in the Account's inventory (optionally narrowed by
 * service); a partial read keeps its warnings as an unavailable section so a
 * missing resource is never presented as absent when a type failed.
 */
@Injectable()
export class AwsDetailService {
  constructor(private readonly inventory: AwsInventoryService) {}

  async detail(
    document: AwsAccountDocument,
    id: string,
    service?: AwsService,
  ): Promise<AwsResourceDetail> {
    const report = await this.inventory.inventory(document, service);
    const found = report.resources.find((entry) => entry.id === id);
    const sections: AwsDetailSection[] = [
      found === undefined
        ? {
            label: 'Resource',
            status: 'unavailable',
            data: 'The resource was not found in the pages AWS returned.',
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
      kind: found?.kind ?? 'aws-resource',
      ...(found?.name === undefined ? {} : { name: found.name }),
      ...(found?.consoleUrl === undefined ? {} : { consoleUrl: found.consoleUrl }),
      sections,
    };
  }
}
