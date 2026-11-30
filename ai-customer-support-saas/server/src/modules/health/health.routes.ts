import { Router, type Request, type Response } from 'express';

import { env } from '../../config/env.config.js';
import { getRequestId } from '../../core/utils/request-id.js';
import { pingDatabase } from '../../database/database.js';

/**
 * Public health surface for load balancers, ECS/Fargate health checks and
 * CloudWatch probes. Infrastructure must never depend on endpoints that
 * require authentication.
 *
 * Liveness (`/health`) answers "is the process up" cheaply and NEVER touches a
 * dependency — a database outage must not make an orchestrator restart healthy
 * containers. Readiness (`/health/ready`) actively pings the database and
 * answers whether this instance can serve requests right now.
 *
 * Both responses intentionally carry nothing an attacker can use: no hosts,
 * ports, versions, connection strings, error messages or stack traces.
 */
export const healthRouter = Router();

/** Health responses are per-instance and time-sensitive — never cache them. */
healthRouter.use('/health', (_req: Request, res: Response, next: () => void) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  next();
});

/** Liveness: process is up. No dependency checks — cheap and always answers. */
healthRouter.get('/health', (_req: Request, res: Response): void => {
  res.status(200).json({
    success: true,
    status: 'ok',
    timestamp: new Date().toISOString(),
    services: {
      api: 'up',
    },
  });
});

/** Readiness: process is up AND can reach critical dependencies. */
healthRouter.get('/health/ready', async (req: Request, res: Response): Promise<void> => {
  const databaseReady = await pingDatabase();
  res.status(databaseReady ? 200 : 503).json({
    success: true,
    status: databaseReady ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    services: {
      api: 'up',
      database: databaseReady ? 'up' : 'down',
    },
    environment: env.NODE_ENV,
    requestId: getRequestId(req),
  });
});
