import { Module } from '@nestjs/common';
import { HttpClientModule } from '@nestjs/http-client';
import { ProxyController } from './proxy.controller';

@Module({
  imports: [HttpClientModule.register({ timeout: 5_000 })],
  controllers: [ProxyController],
})
export class ProxyModule {}
