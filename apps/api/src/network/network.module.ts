import { type OnModuleInit, Module } from '@nestjs/common';
import { NetworkController } from './network.controller';
import { validateNetworkSettings } from './network-config';

/** `GET /network/config`: the non-secret Provider network settings. */
@Module({
  controllers: [NetworkController],
})
export class NetworkModule implements OnModuleInit {
  /** A malformed `CONTROL_NETWORK` stops the API at startup, not on every request. */
  onModuleInit(): void {
    validateNetworkSettings();
  }
}
