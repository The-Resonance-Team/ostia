import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  CredentialAddressError,
  CredentialConflictError,
  CredentialNotFoundError,
} from '../credentials/credential-store';
import { CredentialDecryptionError } from '../credentials/envelope';
import { KeyUnavailableError } from '../credentials/keyring';
import {
  BetaAccessRequiredError,
  BetaAdminDisabledError,
  BetaInviteExistsError,
  BetaInviteInvalidError,
} from '../beta/beta-admission';
import { AbuseLimitExceededError } from '../abuse/abuse-limiter';
import {
  AccountDeletionBlockedError,
  AccountNotMemberError,
  ExportNotFoundError,
  WorkspaceUnavailableError,
} from '../account/account-data';
import { InvalidHostError } from '../workspaces/host';
import { InvalidSlugError, ReservedSlugError, SlugTakenError } from '../workspaces/slug';
import { IdentityEmailConflictError } from '../workspaces/workspace-store';
import {
  IdentityProviderUnavailableError,
  InvalidIdentityAssertionError,
} from './identity-provider';
import {
  MembershipRequiredError,
  UnauthenticatedError,
  UnknownWorkspaceHostError,
} from './ingress';
import { UnsafeRedirectError } from './redirect';

/**
 * Maps domain failures to HTTP.
 *
 * A key outage or a ciphertext that fails authentication is a 503, never an
 * empty answer: the caller must see that Credentials are unavailable.
 */
export function toHttpError(error: unknown): HttpException {
  if (error instanceof HttpException) return error;
  if (error instanceof InvalidHostError || error instanceof UnsafeRedirectError) {
    return new BadRequestException(error.message);
  }
  if (error instanceof InvalidSlugError) return new BadRequestException(error.message);
  if (error instanceof ReservedSlugError || error instanceof SlugTakenError) {
    return new BadRequestException(error.message);
  }
  if (error instanceof IdentityEmailConflictError) return new BadRequestException(error.message);
  if (error instanceof BetaInviteInvalidError) return new BadRequestException(error.message);
  if (error instanceof BetaInviteExistsError) return new ConflictException(error.message);
  if (error instanceof BetaAccessRequiredError) return new ForbiddenException(error.message);
  if (error instanceof BetaAdminDisabledError) return new NotFoundException(error.message);
  if (error instanceof AccountNotMemberError) return new ForbiddenException(error.message);
  if (error instanceof WorkspaceUnavailableError) return new ConflictException(error.message);
  if (error instanceof ExportNotFoundError) return new NotFoundException(error.message);
  if (error instanceof AccountDeletionBlockedError) return new ConflictException(error.message);
  if (error instanceof AbuseLimitExceededError) {
    return new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: error.message,
        retryAfterSeconds: error.retryAfterSeconds,
        operation: error.operation,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  if (error instanceof UnknownWorkspaceHostError) return new NotFoundException('Unknown Workspace');
  if (error instanceof UnauthenticatedError || error instanceof InvalidIdentityAssertionError) {
    return new UnauthorizedException(error.message);
  }
  if (error instanceof MembershipRequiredError) return new ForbiddenException(error.message);
  if (error instanceof IdentityProviderUnavailableError) {
    return new ServiceUnavailableException(error.message);
  }
  if (
    error instanceof KeyUnavailableError ||
    error instanceof CredentialDecryptionError ||
    error instanceof CredentialNotFoundError ||
    error instanceof CredentialConflictError ||
    error instanceof CredentialAddressError
  ) {
    return error instanceof CredentialNotFoundError
      ? new NotFoundException(error.message)
      : error instanceof CredentialConflictError
        ? new BadRequestException(error.message)
        : error instanceof CredentialAddressError
          ? new BadRequestException(error.message)
          : new ServiceUnavailableException('Credentials are temporarily unavailable');
  }
  return new InternalServerErrorException('Internal error');
}
