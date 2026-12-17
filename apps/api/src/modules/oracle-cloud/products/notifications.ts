import { Injectable } from '@nestjs/common';
import type { OracleCloudPublishRequest, OracleCloudPublishResult } from '@ostia/contracts';
import { isRecord } from '../../../record';
import { resolveOracleServiceScope, type OracleAccountDocument } from '../connection/account';
import { OracleCloudApiError, OracleCloudConnectionError } from '../connection/errors';
import { oracleCloudJson, type OracleCloudFetch } from '../connection/http';
import { OCI_NOTIFICATION_HOST } from '../connection/discovery';

const OCI_NOTIFICATIONS_API_VERSION = '20181201';

const TOPIC_OCID = /^ocid1\.onstopic\.oc1\.[a-z0-9.-]*\.[a-z0-9]{1,400}$/u;

/** The longest ONS message body OCI accepts. */
const MESSAGE_LIMIT = 64 * 1024;

export type OracleCloudNotificationsOptions = {
  readonly fetch?: OracleCloudFetch;
  readonly date?: Date;
  readonly timeoutMs?: number;
};

/**
 * ONS publishing for one Account.
 *
 * The topic is addressed explicitly: a stored topic that no longer matches the
 * request is refused before anything is sent, and a topic id that is not an
 * ONS topic OCID is refused rather than turned into a URL path. A publish is
 * proven only by OCI's own message id; any other answer surfaces the body.
 */
@Injectable()
export class OracleCloudNotificationsService {
  private readonly fetchImpl: OracleCloudFetch;
  private readonly date?: Date;
  private readonly timeoutMs: number;

  constructor(options: OracleCloudNotificationsOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.date = options.date;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async publish(
    document: OracleAccountDocument,
    request: OracleCloudPublishRequest,
    configuredTopicId?: string,
  ): Promise<OracleCloudPublishResult> {
    const topicId = request.topicId;
    if (typeof topicId !== 'string' || !TOPIC_OCID.test(topicId))
      throw new OracleCloudConnectionError('Enter an OCI Notifications topic OCID.');
    if (configuredTopicId !== undefined && configuredTopicId !== topicId)
      throw new OracleCloudConnectionError(
        'The OCI Notifications topic changed. Reload the service before sending.',
      );
    if (typeof request.message !== 'string' || request.message.trim() === '')
      throw new OracleCloudConnectionError('Enter a message to publish.');
    if (request.message.length > MESSAGE_LIMIT)
      throw new OracleCloudConnectionError('The message is longer than OCI accepts.');
    const title = request.title ?? 'Control center notification';
    const scope = resolveOracleServiceScope(document, 'notifications');
    const url = new URL(
      `${OCI_NOTIFICATION_HOST(scope.region)}/${OCI_NOTIFICATIONS_API_VERSION}/topics/${encodeURIComponent(topicId)}/messages`,
    );
    const body = JSON.stringify({ title, body: request.message });
    const { value } = await oracleCloudJson<unknown>({
      fetchImpl: this.fetchImpl,
      credentials: {
        oracleOcid: scope.signing.tenancy,
        oracleUserOcid: scope.signing.user,
        oracleFingerprint: scope.signing.fingerprint,
        oraclePrivateKey: scope.signing.privateKey,
        oracleRegion: scope.region,
      },
      operation: 'OCI Notifications publish',
      service: 'notifications',
      url,
      method: 'POST',
      body,
      ...(this.date === undefined ? {} : { date: this.date }),
      timeoutMs: this.timeoutMs,
    });
    const delivery = isRecord(value) ? value.messageId : undefined;
    if (typeof delivery !== 'string' || delivery === '')
      throw new OracleCloudApiError(
        'upstream',
        `OCI Notifications did not accept the message: ${JSON.stringify(value) ?? 'no body'}`,
        { service: 'notifications' },
      );
    return { delivery, topicId };
  }
}
