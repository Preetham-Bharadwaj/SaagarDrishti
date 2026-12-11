import pino from 'pino';

import { env } from '../config/env';

/**
 * Pretty, human-readable logs in development; structured JSON in production so
 * hosting platforms can index them.
 */
export const logger = pino({
  level: env.logLevel,
  base: { service: 'saagardrishti-api' },
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', 'DATABASE_URL'],
    remove: true,
  },
  ...(env.isProduction || env.nodeEnv === 'test'
    ? {}
    : {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:HH:MM:ss',
            ignore: 'pid,hostname,service',
          },
        },
      }),
});

export type Logger = typeof logger;
