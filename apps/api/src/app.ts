import cors from 'cors';
import express from 'express';
import { env } from './env';
import { errorHandler, notFound } from './lib/http';
import { adminRouter } from './routes/admin';
import { authRouter } from './routes/auth';
import { billingRouter, webhookRouter } from './routes/billing';
import { bodyRouter } from './routes/body';
import { catalogRouter } from './routes/catalog';
import { coachRouter } from './routes/coach';
import { meRouter } from './routes/me';
import { trackingRouter } from './routes/tracking';
import { trainerRouter } from './routes/trainer';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: env.isProd ? env.corsOrigins : true }));
  app.use(express.json({ limit: '256kb' }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use('/auth', authRouter);
  app.use('/me/coach', coachRouter);
  app.use('/me', trackingRouter);
  app.use('/me', bodyRouter);
  app.use('/me', meRouter);
  app.use('/catalog', catalogRouter);
  app.use('/billing', billingRouter);
  app.use('/webhooks', webhookRouter);
  app.use('/trainer', trainerRouter);
  app.use('/admin', adminRouter);

  app.use(() => {
    throw notFound('Route not found');
  });
  app.use(errorHandler);
  return app;
}
