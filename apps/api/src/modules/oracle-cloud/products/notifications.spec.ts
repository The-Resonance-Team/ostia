import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import type { OracleAccountDocument } from '../connection/account';
import { OracleCloudApiError } from '../connection/errors';
import { OracleCloudNotificationsService } from './notifications';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TOPIC = 'ocid1.onstopic.oc1.ap-singapore-1.fixture';
const OTHER = 'ocid1.onstopic.oc1.ap-singapore-1.other';

const document: OracleAccountDocument = {
  account: 'apps',
  resourceTenancy: 'ocid1.tenancy.oc1..fixture',
  signing: {
    tenancy: 'ocid1.tenancy.oc1..fixture',
    user: 'ocid1.user.oc1..fixture',
    fingerprint: `${'aa:'.repeat(15)}aa`,
    privateKey,
    region: 'ap-singapore-1',
  },
  compartment: 'ocid1.tenancy.oc1..fixture',
  overrides: {},
};

const service = (fetch: (input: string, init?: RequestInit) => Promise<Response>) =>
  new OracleCloudNotificationsService({ fetch });

describe('OCI Notifications publish', () => {
  test('a message id proves the publish', async () => {
    const result = await service(async () =>
      Promise.resolve(new Response(JSON.stringify({ messageId: 'ons-1' }))),
    ).publish(document, { topicId: TOPIC, message: 'hello' });
    expect(result).toEqual({ delivery: 'ons-1', topicId: TOPIC });
  });

  test('a stored topic that changed is refused before anything is sent', async () => {
    let called = false;
    const publish = service(async () => {
      called = true;
      return new Response('{}');
    });
    await expect(
      publish.publish(document, { topicId: TOPIC, message: 'hello' }, OTHER),
    ).rejects.toThrow('The OCI Notifications topic changed. Reload the service before sending.');
    expect(called).toBe(false);
  });

  test('a message without a message id surfaces the body', async () => {
    const error = await service(async () =>
      Promise.resolve(new Response(JSON.stringify({ message: 'created but no id' }))),
    )
      .publish(document, { topicId: TOPIC, message: 'hello' })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OracleCloudApiError);
    expect((error as OracleCloudApiError).message).toContain('no id');
  });

  test('a 429 keeps its status for quota', async () => {
    const error = await service(async () =>
      Promise.resolve(new Response(JSON.stringify({ message: 'slow down' }), { status: 429 })),
    )
      .publish(document, { topicId: TOPIC, message: 'hello' })
      .catch((caught: unknown) => caught);
    expect((error as OracleCloudApiError).kind).toBe('rate-limited');
    expect((error as OracleCloudApiError).status).toBe(429);
  });

  test('a non-topic OCID is refused', async () => {
    await expect(
      service(async () => new Response('{}')).publish(document, {
        topicId: 'ocid1.compartment.oc1..not-a-topic',
        message: 'hello',
      }),
    ).rejects.toThrow('Enter an OCI Notifications topic OCID.');
  });
});
