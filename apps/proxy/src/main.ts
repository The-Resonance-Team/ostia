import { parseConfig } from './config';
import { startProxy } from './proxy';

const config = parseConfig(process.env);
const server = startProxy(config);

console.log(`control proxy listening on ${config.hostname}:${server.port} → ${server.target}`);
if (server.status) {
  console.log(
    `status endpoint on http://${config.metricsHostname}:${server.status.port}/proxy/status`,
  );
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.stop();
    process.exit(0);
  });
}
