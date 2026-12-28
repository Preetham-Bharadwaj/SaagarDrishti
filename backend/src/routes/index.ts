import { Router } from 'express';

import { alertsRouter } from './alerts';
import { authRouter } from './auth';
import { chatRouter } from './chat';
import { communityRouter } from './community';
import { dashboardRouter } from './dashboard';
import { familyRouter } from './family';
import { geoRouter } from './geo';
import { marineRouter } from './marine';
import { routeRouter } from './route';
import { safetyRouter } from './safety';
import { simulationRouter } from './simulation';
import { env } from '../config/env';

/** Everything under /api/v1. */
export const apiRouter: Router = Router();

apiRouter.use('/auth', authRouter);
apiRouter.use('/chat', chatRouter);
apiRouter.use('/geo', geoRouter);
apiRouter.use('/marine', marineRouter);
apiRouter.use('/alerts', alertsRouter);
apiRouter.use('/route', routeRouter);
apiRouter.use('/community', communityRouter);
apiRouter.use('/safety', safetyRouter);
apiRouter.use('/family', familyRouter);
apiRouter.use('/dashboard', dashboardRouter);
// Invented boats and areas. In production the path does not exist at all.
if (!env.isProduction) apiRouter.use('/simulation', simulationRouter);
