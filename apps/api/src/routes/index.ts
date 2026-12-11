import { Router } from 'express';

import { alertsRouter } from './alerts';
import { authRouter } from './auth';
import { chatRouter } from './chat';
import { dashboardRouter } from './dashboard';
import { geoRouter } from './geo';
import { marineRouter } from './marine';
import { routeRouter } from './route';

/** Everything under /api/v1. */
export const apiRouter: Router = Router();

apiRouter.use('/auth', authRouter);
apiRouter.use('/chat', chatRouter);
apiRouter.use('/geo', geoRouter);
apiRouter.use('/marine', marineRouter);
apiRouter.use('/alerts', alertsRouter);
apiRouter.use('/route', routeRouter);
apiRouter.use('/dashboard', dashboardRouter);
