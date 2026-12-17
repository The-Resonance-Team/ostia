/**
 * The Oracle Cloud connection layer.
 *
 * Signing stays separate from the resource tenancy (ADR 0018): an Account
 * owns defaults and every Service connection resolves its own principal and
 * scope. Explicit 401/403 rejections stay separate from ambiguous answers
 * everywhere.
 */
export * from './account';
export * from './connection-service';
export * from './connection-store';
export * from './discovery';
export * from './errors';
export * from './http';
export * from './scope';
