/** A request the Cloudflare connection layer can answer with a 400. */
export class CloudflareConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CloudflareConnectionError';
  }
}
