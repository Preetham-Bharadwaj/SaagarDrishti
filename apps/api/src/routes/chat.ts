import { MAX_MESSAGE_LENGTH } from '@saagardrishti/shared';
import { Router } from 'express';
import { z } from 'zod';

import * as chatService from '../services/chatService';
import { asyncRoute } from '../utils/asyncRoute';
import { parseOrThrow } from '../utils/validate';

export const chatRouter: Router = Router();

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

const CreateSessionBody = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  // BCP-47-ish: 'en', 'hi', 'ta-IN'.
  locale: z
    .string()
    .trim()
    .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/, 'locale must look like "en" or "ta-IN"')
    .optional(),
});

const LocationBody = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

const SendMessageBody = z.object({
  sessionId: uuidString('sessionId'),
  content: z.string().trim().min(1, 'Message cannot be empty').max(MAX_MESSAGE_LENGTH),
  location: LocationBody.optional(),
});

chatRouter.post(
  '/sessions',
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(CreateSessionBody, req.body ?? {});
    const session = await chatService.createSession({
      ...body,
      userId: req.user?.id ?? null,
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
    const sessions = await chatService.listSessions(limit, req.user?.id ?? null);
    res.json({ sessions });
  }),
);

chatRouter.get(
  '/sessions/:id',
  asyncRoute(async (req, res) => {
    const { id } = parseOrThrow(SessionIdParams, req.params);
    const session = await chatService.getSession(id, req.user?.id ?? null);
    res.json({ session });
  }),
);

chatRouter.get(
  '/sessions/:id/messages',
  asyncRoute(async (req, res) => {
    const { id } = parseOrThrow(SessionIdParams, req.params);
    const { limit } = parseOrThrow(ListQuery, req.query);
    const messages = await chatService.listMessages(id, limit, req.user?.id ?? null);
    res.json({ messages });
  }),
);

chatRouter.post(
  '/messages',
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(SendMessageBody, req.body ?? {});
    const result = await chatService.sendMessage({
      ...body,
      requesterId: req.user?.id ?? null,
    });
    res.status(201).json(result);
  }),
);
