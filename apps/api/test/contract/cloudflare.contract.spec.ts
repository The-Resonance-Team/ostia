import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { D1DatabaseAdapter } from '../../src/capabilities/database/cloudflare-d1.adapter';
import { CloudflareD1ProvisionAdapter } from '../../src/capabilities/provision/cloudflare-d1.adapter';
import { tableCredentials } from '../support/credentials';
import { serveFake, type FakeServer } from '../support/fake-server';
import { fakeCloudflare } from '../support/fakes/cloudflare';

// Two accounts of one Provider: each must see only its own resources.
const credentials = tableCredentials({
  default: { cloudflareApiToken: 'token-default', cloudflareAccountId: 'acc-default' },
  work: { cloudflareApiToken: 'token-work', cloudflareAccountId: 'acc-work' },
});

describe('Cloudflare contract (D1 create → inventory → destroy)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeCloudflare());
  });

  afterAll(() => {
    fake.stop();
  });

  const inventory = () => new D1DatabaseAdapter({ credentials, fetch: fake.fetch });
  const provision = () => new CloudflareD1ProvisionAdapter({ credentials, fetch: fake.fetch });

  test.each(['default', 'work'])('account %s runs the full cycle on its own', async (account) => {
    const created = await provision().provision(
      { action: 'create', kind: 'd1-database', name: `qa-d1-${account}` },
      account,
    );
    expect(created.resourceId).toBeString();

    const listed = await inventory().inventory(account);
    expect(listed.resources.map((resource) => resource.name)).toContain(`qa-d1-${account}`);

    await provision().provision(
      { action: 'destroy', kind: 'd1-database', name: created.resourceId! },
      account,
    );
    const after = await inventory().inventory(account);
    expect(after.resources.map((resource) => resource.name)).not.toContain(`qa-d1-${account}`);

    // The other account never saw this resource.
    const other = account === 'default' ? 'work' : 'default';
    const otherList = await inventory().inventory(other);
    expect(otherList.resources.map((resource) => resource.name)).not.toContain(`qa-d1-${account}`);
  });

  test('a wrong token is a 401, not an empty list', async () => {
    const bad = tableCredentials({
      default: { cloudflareApiToken: 'nope', cloudflareAccountId: 'acc-default' },
    });
    const adapter = new D1DatabaseAdapter({ credentials: bad, fetch: fake.fetch });
    await expect(adapter.inventory()).rejects.toThrow(/401|Authentication/u);
  });
});
