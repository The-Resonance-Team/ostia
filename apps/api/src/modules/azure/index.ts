/**
 * The Azure provider module.
 *
 * One service principal per Account with a tenant/subscription scope, one ARM
 * resource list filtered into the capability groups with a nextLink guard,
 * best-effort resource detail, and every write action kept configuration-only.
 */
export * from './account';
export * from './azure.controller';
export * from './connection-service';
export * from './connection-store';
export * from './errors';
export * from './http';
export * from './scope';
export * from './products/actions';
export * from './products/detail';
export * from './products/inventory';
