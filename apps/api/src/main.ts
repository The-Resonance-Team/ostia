import { createApp } from './bootstrap';

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? '127.0.0.1';

const app = await createApp();
await app.listen(port, host);
console.log(
  JSON.stringify({
    event: 'api.listening',
    host,
    port,
    environment: process.env.OSTIA_ENV ?? 'development',
  }),
);
