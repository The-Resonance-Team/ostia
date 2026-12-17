import { Module } from '@nestjs/common';
import { ResendEmail } from './products/email';

/**
 * The Resend provider module: the email operation contract, the measured
 * windows and the balanced Flow gate. The service takes its fetch per call,
 * so a factory keeps Nest from resolving the test seam as a dependency.
 */
@Module({
  providers: [{ provide: ResendEmail, useFactory: () => new ResendEmail() }],
  exports: [ResendEmail],
})
export class ResendModule {}
