import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { BUNDLE_FORMAT_VERSION, canonicalJson } from './format';
import type { UnitEntry } from './types';

/**
 * The plaintext snapshot: one header line, then every part file in manifest order.
 *
 * The header repeats each unit's byte length and checksum, so an importer can
 * split the stream without consulting the manifest and can verify every slice.
 * It deliberately carries no timestamps or TTL: the same source data must
 * produce the same bundle bytes, and the manifest (which is authenticated as
 * the snapshot's AAD) owns the run metadata.
 */
export type BundleHeader = {
  formatVersion: number;
  tool: { name: string; version: string };
  units: Array<
    Pick<UnitEntry, 'id' | 'namespace' | 'kind' | 'source' | 'records' | 'bytes' | 'checksum'>
  >;
};

export type BundleUnit = { entry: UnitEntry; partPath: string };

async function write(
  out: ReturnType<typeof createWriteStream>,
  hash: ReturnType<typeof createHash>,
  chunk: Buffer,
): Promise<number> {
  hash.update(chunk);
  if (!out.write(chunk)) await once(out, 'drain');
  return chunk.length;
}

/** Writes the bundle and returns its byte length and SHA-256. */
export async function writeBundle(
  units: readonly BundleUnit[],
  options: { tool: { name: string; version: string }; outPath: string },
): Promise<{ bytes: number; checksum: string }> {
  const header: BundleHeader = {
    formatVersion: BUNDLE_FORMAT_VERSION,
    tool: options.tool,
    units: units.map(({ entry }) => ({
      id: entry.id,
      namespace: entry.namespace,
      kind: entry.kind,
      source: entry.source,
      records: entry.records,
      bytes: entry.bytes,
      checksum: entry.checksum,
    })),
  };
  const hash = createHash('sha256');
  const out = createWriteStream(options.outPath);
  let bytes = 0;
  try {
    bytes += await write(out, hash, Buffer.from(canonicalJson(header) + '\n', 'utf8'));
    for (const unit of units) {
      for await (const chunk of createReadStream(unit.partPath)) {
        bytes += await write(out, hash, chunk as Buffer);
      }
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.on('error', reject);
    });
  }
  return { bytes, checksum: 'sha256:' + hash.digest('hex') };
}
