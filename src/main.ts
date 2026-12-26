import { createServer } from 'node:http';
import { loadConfig } from './config.ts';
import { createApp } from './app.ts';

function main(): void {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Invalid configuration.');
    process.exit(1);
  }

  const app = createApp(config);
  if (config.demo) {
    if (process.env.CUAN_API_KEY) console.log('CUAN_API_KEY is ignored in DEMO mode. Set DEMO=0 to connect real shops.');
    console.log('DEMO mode: fictional shops and orders. No requests go to Cuan Insight.');
    if (config.appPassword === null) {
      console.log('DEMO without APP_PASSWORD: the dashboard is open to anyone who can reach this port. Keep it on localhost.');
    }
  } else if (config.apiKey === null) {
    console.log('CUAN_API_KEY is not set. Shops cannot be loaded until it is set.');
  }

  const server = createServer(app.handler);
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.listen(config.port, config.host, () => {
    console.log(`cuan-omnichannel listening on ${config.host}:${config.port}`);
    app.start().catch((error: unknown) => {
      console.error('startup task failed:', error instanceof Error ? error.name : 'error');
    });
  });

  const shutdown = (): void => {
    server.close(() => {
      app.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main();
