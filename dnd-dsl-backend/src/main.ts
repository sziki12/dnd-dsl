import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { WsAdapter } from '@nestjs/platform-ws';
import { DEV_ORIGIN } from './common/dev-origin.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.useWebSocketAdapter(new WsAdapter(app));
  app.enableCors({
        origin: DEV_ORIGIN,
        methods: ['GET', 'POST'],
    });
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
