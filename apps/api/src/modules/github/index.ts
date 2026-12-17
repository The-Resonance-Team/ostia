/**
 * The GitHub provider module.
 *
 * One token per Account with an organization/repository scope, Actions
 * workflow inventory paged by `total_count`, best-effort workflow detail,
 * bounded access verification, and the remaining operations configuration-only.
 */
export * from './account';
export * from './connection-service';
export * from './connection-store';
export * from './errors';
export * from './http';
export * from './scope';
export * from './products/actions';
export * from './products/detail';
export * from './products/inventory';
export * from './github.controller';
export * from './github.module';
