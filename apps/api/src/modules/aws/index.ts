/**
 * The AWS provider module.
 *
 * One access key pair per Account with a region scope, Cloud Control
 * inventory per resource type with a NextToken repeat guard, best-effort
 * resource detail, and every write action kept configuration-only.
 */
export * from './account';
export * from './aws.controller';
export * from './cloud-control';
export * from './connection-service';
export * from './connection-store';
export * from './errors';
export * from './scope';
export * from './products/actions';
export * from './products/detail';
export * from './products/inventory';
