import {
  MAX_MESSAGE_LENGTH,
  type ChatStreamEvent,
  type SendMessageResponse,
} from '@saagardrishti/shared';
import { Router } from 'express';
import { z } from 'zod';

import { isTimezone } from '../llm/timeExpressions';
import { describeError } from '../middleware/errorHandler';
import { heavyWorkLimiter } from '../middleware/rateLimiter';
import { requesterForNewSession, requesterOf } from '../middleware/requester';
import * as chatService from '../services/chatService';
import { asyncRoute } from '../utils/asyncRoute';
import { logger } from '../utils/logger';
import { parseOrThrow } from '../utils/validate';

export const chatRouter: Router = Router();

// Conversations carry exact positions: no proxy or browser cache may keep one.
chatRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const STREAM_TYPE = 'application/x-ndjson';

/**
 * Shape check only, deliberately version-agnostic: Zod's `uuid()` enforces the
 * RFC variant bits and would answer 400 for a well-formed id that simply does
 * not exist, where 404 is the correct answer. The database remains the
 * authority on whether a row is there.
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const uuidString = (field: string) => z.string().regex(UUID_PATTERN, `${field} must be a UUID`);

const SessionIdParams = z.object({
  id: uuidString('Session id'),
});

const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// BCP-47-ish: 'en', 'hi', 'ta-IN'.
const Locale = z
  .string()
  .trim()
  .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/, 'locale must look like "en" or "ta-IN"');

const CreateSessionBody = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  locale: Locale.optional(),
});

const LocationBody = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

/** What the browser knows about the asker. Every field is a hint, checked again later. */
const ClientContextBody = z.object({
  locationSource: z.enum(['gps', 'manual']).optional(),
  locatedAt: z.iso
    .datetime()
    // A phone clock may run a little fast.
    .refine((value) => Date.parse(value) <= Date.now() + 300_000, 'locatedAt is in the future')
    .optional(),
  accuracyM: z.number().min(0).max(10_000_000).optional(),
  harbourName: z.string().trim().min(1).max(120).optional(),
  ownPlace: z.boolean().optional(),
  mode: z.enum(['shore', 'sea']).optional(),
  timezone: z.string().max(64).refine(isTimezone, 'Unknown time zone').optional(),
  selectedPfzId: z.string().max(200).optional(),
  // A place of our own registry, looked up by its id: no position is taken from here.
  placeId: z
    .string()
    .regex(/^(geonames|wikidata|osm):[A-Za-z0-9/_-]{1,40}$/)
    .optional(),
  monitorId: uuidString('monitorId').optional(),
  languageChosen: z.boolean().optional(),
  homeHarbourId: uuidString('homeHarbourId').optional(),
  speedKmh: z.number().min(3).max(80).optional(),
  route: z
    .object({
      destinationType: z.enum(['fishing_zone', 'harbour', 'marine_point']),
      destinationId: z.string().max(200).nullable(),
      destination: LocationBody,
      origin: LocationBody.optional(),
      mode: z.enum(['outbound', 'return']),
      assessedAt: z.iso.datetime(),
      waveM: z.number().min(0).max(40).nullable(),
      windKmh: z.number().min(0).max(500).nullable(),
    })
    .optional(),
});

const SendMessageBody = z.object({
  sessionId: uuidString('sessionId'),
  content: z
    .string()
    // PostgreSQL cannot store a NUL character.
    .refine((value) => !value.includes('\0'), 'Message contains an invalid character')
    .trim()
    .min(1, 'Message cannot be empty')
    .max(MAX_MESSAGE_LENGTH),
  location: LocationBody.optional(),
  locale: Locale.optional(),
  context: ClientContextBody.optional(),
});

chatRouter.post(
  '/sessions',
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(CreateSessionBody, req.body ?? {});
    const session = await chatService.createSession({
      ...body,
      owner: await requesterForNewSession(req, res),
      // A signed-in user's saved language wins when none was asked for.
      locale: body.locale ?? req.user?.locale,
    });
    res.status(201).json({ session });
  }),
);

chatRouter.get(
  '/sessions',
  asyncRoute(async (req, res) => {
    const { limit } = parseOrThrow(ListQuery, req.query);
    const sessions = await chatService.listSessions(limit, await requesterOf(req));
    res.json({ sessions });
  }),
);

chatRouter.get(
  '/sessions/:id',
  asyncRoute(async (req, res) => {
    const { id } = parseOrThrow(SessionIdParams, req.params);
    const session = await chatService.getSession(id, await requesterOf(req));
    res.json({ session });
  }),
);

chatRouter.get(
  '/sessions/:id/messages',
  asyncRoute(async (req, res) => {
    const { id } = parseOrThrow(SessionIdParams, req.params);
    const { limit } = parseOrThrow(ListQuery, req.query);
    const messages = await chatService.listMessages(id, limit, await requesterOf(req));
    res.json({ messages });
  }),
);

chatRouter.post(
  '/messages',
  heavyWorkLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(SendMessageBody, req.body ?? {});
    // Lets the work stop when the phone has hung up, or asked something else.
    const gone = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) gone.abort();
    });
    const input = { ...body, requester: await requesterOf(req), signal: gone.signal };

    if (!req.get('accept')?.includes(STREAM_TYPE)) {
      try {
        res.status(201).json(await chatService.sendMessage(input));
      } catch (error) {
        if (!gone.signal.aborted) throw error;
      }
      return;
    }

    // One JSON object per line, so the fisherman sees the check that is
    // actually running rather than a timer pretending to.
    const write = (event: ChatStreamEvent<SendMessageResponse>): void => {
      if (res.destroyed) {
        return;
      }
      // Headers wait for the first step, so an unknown session is still a 404.
      if (!res.headersSent) {
        res.status(201);
        res.setHeader('Content-Type', STREAM_TYPE);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Accel-Buffering', 'no');
      }
      res.write(`${JSON.stringify(event)}\n`);
    };
    try {
      const result = await chatService.sendMessage({
        ...input,
        onProgress: (step) => write({ type: 'progress', step }),
        onReading: (reading) => write({ type: 'reading', reading }),
        onFound: (found) => write({ type: 'found', found }),
      });
      write({ type: 'result', result });
    } catch (error) {
      if (gone.signal.aborted) return;
      if (!res.headersSent) {
        throw error;
      }
      logger.error({ err: error }, 'A streamed chat turn failed');
      write({ type: 'error', error: describeError(error) });
    }
    res.end();
  }),
);
