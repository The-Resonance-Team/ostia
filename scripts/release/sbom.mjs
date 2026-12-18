#!/usr/bin/env bun
/**
 * CycloneDX SBOM from the resolved dependency set.
 *
 * The source is bun.lock: one component per installed package name and
 * resolved version, with a purl as its identity. Licenses come from the
 * installed package manifest when node_modules is present; otherwise the
 * component is NOASSERTION rather than guessed. The document is deterministic
 * for the same lockfile and commit, so its digest can be recorded in the
 * release manifest.
 */
import { createHash } from 'node:crypto';

const SPDX_ID = /^[A-Za-z0-9][A-Za-z0-9.+-]*$/u;

function licenseEntry(license) {
  if (license === 'NOASSERTION' || license === 'NONE' || !SPDX_ID.test(license)) {
    return { license: { name: license } };
  }
  return { license: { id: license } };
}

function purl(name, version) {
  const [namespace, ...rest] = name.split('/');
  const parts = rest.length
    ? [encodeURIComponent(namespace), ...rest.map(encodeURIComponent)]
    : [encodeURIComponent(namespace)];
  return 'pkg:npm/' + parts.join('/') + '@' + version;
}

/** A UUID-shaped, deterministic serial number derived from the release SHA. */
function serialNumber(sha) {
  const hex = createHash('sha256')
    .update('ostia-sbom:' + sha)
    .digest('hex');
  return (
    'urn:uuid:' +
    hex.slice(0, 8) +
    '-' +
    hex.slice(8, 12) +
    '-5' +
    hex.slice(13, 16) +
    '-8' +
    hex.slice(17, 20) +
    '-' +
    hex.slice(20, 32)
  );
}

export function createSbom({
  product = 'ostia',
  version,
  packages,
  licenseOf = () => 'NOASSERTION',
}) {
  const seen = new Set();
  const components = [];
  for (const { name, version: packageVersion } of packages) {
    const reference = purl(name, packageVersion);
    if (seen.has(reference)) continue;
    seen.add(reference);
    components.push({
      type: 'library',
      'bom-ref': reference,
      name,
      version: packageVersion,
      purl: reference,
      licenses: [licenseEntry(licenseOf(name))],
    });
  }
  components.sort((a, b) => a.purl.localeCompare(b.purl));
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: serialNumber(version),
    version: 1,
    metadata: {
      tools: {
        components: [{ type: 'application', name: 'ostia-release-manifest', version: '1' }],
      },
      component: {
        type: 'application',
        'bom-ref': 'pkg:generic/' + product + '@' + version,
        name: product,
        version,
      },
    },
    components,
  };
}
