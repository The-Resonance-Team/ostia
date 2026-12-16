import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { isAccountName } from '../credentials/credentials';
import { getHostedState } from '../hosted-state';
import { controlActor } from '../operations/actor';
import { Observations } from '../operations/observations';
import { isRecord } from '../record';
import {
  discoverOracleScope,
  listOracleTopics,
  readOracleCompartment,
  readOracleKey,
} from './oracle-cloud-discovery';
import { SettingsStore } from './settings-store';

const provider = 'oracle-cloud' as const;

@Controller('settings/oracle-cloud-connection')
export class OracleCloudConnectionController {
  constructor(
    private readonly settings: SettingsStore,
    private readonly observations: Observations,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  defaults(@Query('account') account: unknown) {
    if (!isAccountName(account)) throw new BadRequestException('Choose an Oracle Cloud account.');
    return { defaults: this.settings.oracleDefaults(account) ?? null };
  }

  @Put()
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  async update(@Body() input: unknown, @Req() request: Request) {
    if (
      !isRecord(input) ||
      !isAccountName(input.account) ||
      typeof input.oracleRegion !== 'string' ||
      typeof input.oracleCompartmentId !== 'string'
    )
      throw new BadRequestException('Enter an account, region and default compartment.');
    const { account, oracleRegion, oracleCompartmentId } = input;
    const signingKey = input.signingKey;
    if (
      signingKey !== undefined &&
      (!isRecord(signingKey) ||
        typeof signingKey.oracleUserOcid !== 'string' ||
        typeof signingKey.oracleFingerprint !== 'string' ||
        typeof signingKey.oraclePrivateKey !== 'string')
    )
      throw new BadRequestException('Enter all three OCI signing key fields.');
    const actor = controlActor(request);
    await this.settings.updateOracleAccount(
      {
        account,
        oracleRegion,
        oracleCompartmentId,
        signingKey: signingKey as Parameters<SettingsStore['updateOracleAccount']>[0]['signingKey'],
      },
      actor,
    );
    if (!getHostedState())
      await this.observations.change({
        category: 'credential',
        subject: `${provider} / ${account}`,
        before: null,
        after: 'Updated Oracle Cloud account defaults',
        actor,
      });
  }

  @Post('discover')
  @Header('Cache-Control', 'private, no-store')
  discover(@Body() input: unknown) {
    return discoverOracleScope(readOracleKey(input));
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown, @Req() request: Request) {
    if (!isRecord(input) || !isAccountName(input.account))
      throw new BadRequestException('Enter a valid account label.');
    const key = readOracleKey(input);
    const defaults = {
      ...key,
      oracleCompartmentId: readOracleCompartment(input.oracleCompartmentId, key.oracleOcid),
    };
    const create = { provider, account: input.account };
    const actor = controlActor(request);
    const hosted = getHostedState();
    if (hosted) return hosted.createAccount(create, actor, defaults);
    if (
      this.settings
        .accounts()
        .some((account) => account.provider === provider && account.account === create.account)
    )
      throw new BadRequestException('An account with this label already exists.');
    const account = this.settings.createAccount(create, defaults);
    await this.observations.change({
      category: 'account',
      subject: provider,
      before: null,
      after: `Created ${account.account}`,
      actor,
    });
    return account;
  }

  @Post('topics')
  @Header('Cache-Control', 'private, no-store')
  topics(@Body() input: unknown) {
    if (!isRecord(input) || !isAccountName(input.account))
      throw new BadRequestException('Choose an Oracle Cloud account.');
    const saved = this.settings.oracleCredentials(input.account, 'notifications');
    const key = readOracleKey({
      ...saved,
      oracleRegion: input.oracleRegion || saved.oracleRegion || process.env.ORACLE_REGION,
    });
    const scope =
      input.oracleCompartmentId ?? saved.oracleCompartmentId ?? process.env.ORACLE_COMPARTMENT_OCID;
    return listOracleTopics(key, readOracleCompartment(scope, key.oracleOcid));
  }
}
