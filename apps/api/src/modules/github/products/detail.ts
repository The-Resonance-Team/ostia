import { Injectable } from '@nestjs/common';
import type { GithubDetailSection, GithubResourceDetail, GithubService } from '@ostia/contracts';
import type { GithubAccountDocument } from '../account';
import { GithubInventoryService } from './inventory';

/**
 * One GitHub workflow's detail.
 *
 * The workflow is looked up in the Account's inventory; a partial read keeps
 * its warnings as an unavailable section so a missing workflow is never
 * presented as absent when a repository failed.
 */
@Injectable()
export class GithubDetailService {
  constructor(private readonly inventory: GithubInventoryService) {}

  async detail(
    document: GithubAccountDocument,
    id: string,
    service?: GithubService,
  ): Promise<GithubResourceDetail> {
    const report = await this.inventory.inventory(document, service);
    const found = report.resources.find((entry) => entry.id === id);
    const sections: GithubDetailSection[] = [
      found === undefined
        ? {
            label: 'Resource',
            status: 'unavailable',
            data: 'The workflow was not found in the repositories GitHub returned.',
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
      kind: found?.kind ?? 'github-resource',
      ...(found?.name === undefined ? {} : { name: found.name }),
      ...(found?.consoleUrl === undefined ? {} : { consoleUrl: found.consoleUrl }),
      sections,
    };
  }
}
