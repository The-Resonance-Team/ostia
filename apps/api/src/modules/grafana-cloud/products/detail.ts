import { Injectable } from '@nestjs/common';
import type {
  GrafanaCloudDetailSection,
  GrafanaCloudResourceDetail,
  GrafanaCloudService,
} from '@ostia/contracts';
import type { GrafanaCloudAccountDocument } from '../account';
import { GrafanaCloudInventoryService } from './inventory';

/**
 * One Grafana Cloud stack's detail.
 *
 * The stack is looked up in the organization's inventory; a missing one is an
 * unavailable section, never an empty success.
 */
@Injectable()
export class GrafanaCloudDetailService {
  constructor(private readonly inventory: GrafanaCloudInventoryService) {}

  async detail(
    document: GrafanaCloudAccountDocument,
    id: string,
    service?: GrafanaCloudService,
  ): Promise<GrafanaCloudResourceDetail> {
    const report = await this.inventory.inventory(document, service);
    const found = report.resources.find((entry) => entry.id === id);
    const sections: GrafanaCloudDetailSection[] = [
      found === undefined
        ? {
            label: 'Resource',
            status: 'unavailable',
            data: 'The stack was not found in the organization Grafana Cloud returned.',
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
      kind: found?.kind ?? 'grafana-cloud-resource',
      ...(found?.name === undefined ? {} : { name: found.name }),
      ...(found?.consoleUrl === undefined ? {} : { consoleUrl: found.consoleUrl }),
      sections,
    };
  }
}
