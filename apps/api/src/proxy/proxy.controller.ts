import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { HttpClient } from '@nestjs/http-client';
import { type ProxyStatus, proxyStatusUrl } from './proxy-status';

@Controller('proxy')
export class ProxyController {
  constructor(private readonly http: HttpClient) {}

  /** The proxy's own metrics, or 503 when the proxy process is unreachable. */
  @Get('status')
  async status(): Promise<ProxyStatus> {
    try {
      const { data } = await this.http.get<ProxyStatus>(proxyStatusUrl());
      return data;
    } catch {
      throw new ServiceUnavailableException('MySQL proxy status is unavailable');
    }
  }
}
