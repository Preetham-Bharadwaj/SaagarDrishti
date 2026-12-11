import type { NextFunction, Request, RequestHandler, Response } from 'express';

type AsyncRequestHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

/**
 * Forwards rejected promises to the Express error handler.  Express 5 does this
 * natively; the wrapper keeps the behaviour explicit and makes the handlers
 * safe if the project is ever pinned back to Express 4.
 */
export function asyncRoute(handler: AsyncRequestHandler): RequestHandler {
  return (req, res, next) => {
    handler(req, res, next).catch(next);
  };
}
