import { Router } from 'express';
import { logger } from '../config/logger.js';
import { checkDatabase } from '../database/pool.js';

export const healthRouter = Router();

healthRouter.get('/', (_request, response) => {
  response.json({ status: 'ok', service: 'bolovyapar-api' });
});

healthRouter.get('/db', async (_request, response) => {
  try {
    const database = await checkDatabase();
    response.status(database === 'connected' ? 200 : 503).json({
      status: database === 'connected' ? 'ok' : 'unavailable',
      database
    });
  } catch (error) {
    logger.error({ err: error }, 'Database health check failed');
    response.status(503).json({ status: 'unavailable', database: 'disconnected' });
  }
});
