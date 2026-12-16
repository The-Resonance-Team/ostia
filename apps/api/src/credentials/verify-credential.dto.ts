import { IsIn, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import type { InventoryQuery } from '@ostia/contracts';
import { CAPABILITIES } from '../providers/capability';
import { PROVIDER_NAMES } from '../providers/provider';

export class VerifyCredentialDto implements InventoryQuery {
  @IsIn(PROVIDER_NAMES)
  provider!: string;

  @IsIn(CAPABILITIES)
  capability!: string;

  @ValidateIf((_input, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(64)
  @Matches(/^(?!__meta$)(?=[\s\S]*\S)[\s\S]+$/u, {
    message: 'account must be a nonblank label other than __meta',
  })
  account?: string;
}
