import type {
  AwsAccountSummary,
  AwsConnectRequest,
  AwsConnectionReport,
  AwsScope,
  AwsVerification,
} from '@ostia/contracts';
import { summarizeAwsAccount, type AwsAccountDocument } from './account';
import { classifyAwsError, withCloudControl, type AwsListResources } from './cloud-control';
import { AwsConnectionError, isAwsAmbiguousFailure, isAwsPermissionRejection } from './errors';
import {
  readAwsAccessKeyId,
  readAwsScope,
  readAwsSecretAccessKey,
  readAwsSessionToken,
} from './scope';

export type AwsConnectionOptions = {
  readonly now?: () => Date;
  readonly list?: AwsListResources;
};

/** One connect result: the new document plus its summary. */
export type AwsConnectionResult = {
  readonly document: AwsAccountDocument;
  readonly status: AwsAccountSummary;
};

/**
 * The AWS connection layer.
 *
 * One access key pair per Account plus a region scope. The secret is stored in
 * the Account document and never echoed; verify is a bounded Cloud Control
 * read that separates a rejected key from an ambiguous failure. The service
 * owns no storage.
 */
export class AwsConnectionService {
  private readonly now: () => Date;
  private readonly list: AwsListResources | undefined;

  constructor(options: AwsConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.list = options.list;
  }

  /** One Account's summary; never the secret. */
  status(document: AwsAccountDocument): AwsAccountSummary {
    return summarizeAwsAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly AwsAccountDocument[]): AwsConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the region is required the first time. */
  connect(
    existing: AwsAccountDocument | undefined,
    request: AwsConnectRequest,
  ): AwsConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new AwsConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new AwsConnectionError('Choose another account label.');
    const scope = request.scope === undefined ? existing?.scope : readAwsScope(request.scope);
    if (scope === undefined) throw new AwsConnectionError('Enter an AWS region such as us-east-1.');
    const sessionToken =
      request.awsSessionToken === undefined
        ? existing?.sessionToken
        : readAwsSessionToken(request.awsSessionToken);
    const document: AwsAccountDocument = {
      account: request.account,
      accessKeyId: readAwsAccessKeyId(request.awsAccessKeyId),
      secretAccessKey: readAwsSecretAccessKey(request.awsSecretAccessKey),
      ...(sessionToken === undefined ? {} : { sessionToken }),
      scope,
    };
    return { document, status: this.status(document) };
  }

  /** Change the region an Account's reads are signed for. */
  setScope(document: AwsAccountDocument, scope: AwsScope): AwsConnectionResult {
    const next: AwsAccountDocument = { ...document, scope: readAwsScope(scope) };
    return { document: next, status: this.status(next) };
  }

  /**
   * A bounded read proving the key pair works in the region.
   *
   * A 401/403 is a rejection; a rate limit, timeout or upstream fault is
   * unavailable, never a rejection.
   */
  async verify(document: AwsAccountDocument): Promise<AwsVerification> {
    const checkedAt = this.now().toISOString();
    try {
      await withCloudControl(document, this.list, async (list) => {
        await list({ TypeName: 'AWS::EC2::Instance', MaxResults: 1 });
      });
      return {
        state: 'verified',
        message: `AWS accepted the credentials for region ${document.scope.region}.`,
        checkedAt,
      };
    } catch (error) {
      const classified = classifyAwsError(error, 'AWS credential check');
      if (isAwsPermissionRejection(classified))
        return { state: 'rejected', message: classified.message, checkedAt };
      if (isAwsAmbiguousFailure(classified))
        return { state: 'unavailable', message: classified.message, checkedAt };
      throw classified;
    }
  }
}
