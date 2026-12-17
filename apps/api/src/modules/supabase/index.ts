/**
 * The Supabase provider module.
 *
 * The Management API token and the optional storage service key stay
 * separate, the project reference scopes every project surface, and the
 * three Capabilities (Postgres, storage, edge functions) are read
 * independently so a denied one keeps the others.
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
