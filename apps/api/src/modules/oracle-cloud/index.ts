/**
 * The Oracle Cloud provider module.
 *
 * Signing stays separate from the resource tenancy (ADR 0018): an Account
 * owns defaults and every Service connection resolves its own principal and
 * scope. Inventory keeps partial results, and a 401/403 is never confused
 * with a rate limit or timeout.
 */
export * from './connection/account';
export * from './connection/connection-service';
export * from './connection/connection-store';
export * from './connection/discovery';
export * from './connection/errors';
export * from './connection/http';
export * from './connection/scope';
export * from './products/backup-restore';
export * from './products/inventory';
export * from './products/notifications';
