import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { parseNetworkSettings, type NetworkSettings } from './network-config';

@Controller('network')
export class NetworkController {
  /**
   * The Provider network settings, without secret material.
   *
   * Read per request so a deployment can change `CONTROL_NETWORK` without a
   * rebuild; Credentials are never part of this payload. The value is
   * validated at boot, so a failure here (a malformed value set after
   * startup) is a 503 with the reason, not an opaque 500.
   */
  @Get('config')
  config(): NetworkSettings {
    try {
      return parseNetworkSettings(process.env.CONTROL_NETWORK);
    } catch (error) {
      throw new ServiceUnavailableException(
        `Network settings are misconfigured: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
