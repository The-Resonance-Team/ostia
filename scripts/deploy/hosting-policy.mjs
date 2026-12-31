/**
 * Current hosting activation block, not an approval switch.
 *
 * The maintainer chose free-only hosting (ADR 0023). The evaluated container
 * runtime requires a paid Cloudflare plan. Keep this block in reviewed source:
 * neither environment variables nor a provider CLI may grant spending consent.
 * Replace it only when a free-compatible runtime has been implemented and
 * verified, or the maintainer explicitly changes the cost decision in an ADR.
 */
export const HOSTING_BLOCKERS = Object.freeze(['CLOUDFLARE_CONTAINERS_PAID_APPROVAL']);
