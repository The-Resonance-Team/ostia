import { Controller, Get } from '@nestjs/common';
import type { ProviderInventoryEntry } from './provider';
import { ProviderRegistry } from './provider-registry';

@Controller('providers')
export class ProvidersController {
  constructor(private readonly providers: ProviderRegistry) {}

  @Get()
  list(): ProviderInventoryEntry[] {
    return this.providers.inventory();
  }
}
