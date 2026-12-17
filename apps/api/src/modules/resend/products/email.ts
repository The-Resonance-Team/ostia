import type {
  ResendDomain,
  ResendDomainReport,
  ResendEmailResult,
  ResendOperationContract,
} from '@ostia/contracts';
import { isRecord } from '../../../record';
import { ResendConnectionError, ResendApiError, resendStatusKind } from '../connection/errors';
import type { ResendSendEnvelope } from '../connection/envelope';

export const RESEND_API_URL = 'https://api.resend.com/emails';
export const RESEND_DOMAINS_URL = 'https://api.resend.com/domains';

/** The balanced email grant's one Provider/Service/operation. */
export const RESEND_SEND_CONTRACT: ResendOperationContract = {
  operation: 'send-email',
  request: ['message'],
  response: ['delivery'],
};

/** Validate one send request; the message becomes the email body. */
export function readResendEmail(input: unknown): { readonly message: string } {
  if (!isRecord(input)) throw new ResendConnectionError('Provide a JSON email request.');
  if (
    typeof input.message !== 'string' ||
    input.message.trim() === '' ||
    input.message.length > 20_000
  )
    throw new ResendConnectionError('Provide a message up to 20000 characters.');
  return { message: input.message };
}

/** The provider's own error message from a Resend body. */
function providerMessage(body: unknown, statusText: string): string {
  if (isRecord(body)) {
    if (typeof body.message === 'string') return body.message;
    if (typeof body.error === 'string') return body.error;
  }
  return statusText;
}

/** One direct Resend client; the key and envelope are passed per call. */
export class ResendEmail {
  private readonly fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  private readonly timeoutMs: number;

  constructor(
    options: {
      readonly fetch?: (input: string, init?: RequestInit) => Promise<Response>;
      readonly timeoutMs?: number;
    } = {},
  ) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** The operation contract the gateway validates against. */
  get contract(): ResendOperationContract {
    return RESEND_SEND_CONTRACT;
  }

  /** `POST /emails`: the delivery id proves Resend accepted it. */
  async send(
    apiKey: string,
    envelope: ResendSendEnvelope,
    account: string,
    request: unknown,
  ): Promise<ResendEmailResult> {
    const { message } = readResendEmail(request);
    let response: Response;
    try {
      response = await this.fetchImpl(RESEND_API_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: envelope.from,
          to: envelope.to,
          subject: envelope.subject,
          text: message,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw resendTransportError(error);
    }
    const body = (await response.json().catch(() => undefined)) as
      { id?: string; message?: string; error?: string } | undefined;
    if (!response.ok)
      throw new ResendApiError(
        resendStatusKind(response.status),
        `Resend email failed with ${response.status}${response.statusText ? ` ${response.statusText}` : ''}: ${providerMessage(body, response.statusText)}`,
        { status: response.status },
      );
    if (body?.id === undefined)
      throw new ResendApiError(
        'malformed',
        'Resend accepted the request without an email id; the send outcome is unknown.',
      );
    return { account, delivery: body.id };
  }

  /** `GET /domains`: each domain's sending state; a denied read is a warning. */
  async domains(apiKey: string, account: string): Promise<ResendDomainReport> {
    let response: Response;
    try {
      response = await this.fetchImpl(RESEND_DOMAINS_URL, {
        headers: { authorization: `Bearer ${apiKey}` },
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      });
    } catch (error) {
      throw resendTransportError(error);
    }
    if (!response.ok)
      throw new ResendApiError(
        resendStatusKind(response.status),
        `Resend domains failed with ${response.status}.`,
        { status: response.status },
      );
    const body = (await response.json().catch(() => undefined)) as
      | {
          data?: readonly {
            id?: unknown;
            name?: unknown;
            status?: unknown;
            region?: unknown;
            capabilities?: { sending?: unknown; receiving?: unknown };
          }[];
        }
      | undefined;
    if (!Array.isArray(body?.data))
      throw new ResendApiError('malformed', 'Resend returned an unreadable domain list.');
    const domains: ResendDomain[] = body.data.flatMap((entry) => {
      if (typeof entry.id !== 'string' || typeof entry.name !== 'string') return [];
      return [
        {
          id: entry.id,
          name: entry.name,
          ...(typeof entry.status === 'string' ? { status: entry.status } : {}),
          ...(typeof entry.region === 'string' ? { region: entry.region } : {}),
          ...(typeof entry.capabilities?.sending === 'string'
            ? { sending: entry.capabilities.sending }
            : {}),
          ...(typeof entry.capabilities?.receiving === 'string'
            ? { receiving: entry.capabilities.receiving }
            : {}),
        },
      ];
    });
    const warnings =
      domains.length === body.data.length
        ? []
        : [`Resend returned ${body.data.length - domains.length} unreadable domain entries.`];
    return { account, domains, warnings };
  }
}

/** Classify a thrown fetch: a timeout is its own kind, anything else is network. */
export function resendTransportError(error: unknown): ResendApiError {
  const name = error instanceof Error ? error.name : '';
  const kind = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network';
  return new ResendApiError(
    kind,
    kind === 'timeout' ? 'Resend timed out.' : 'Resend could not be reached.',
    { cause: error },
  );
}
