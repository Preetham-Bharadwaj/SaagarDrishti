import { SUPPORTED_LOCALES } from '@saagardrishti/shared';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth';
import { endVisitor } from '../middleware/requester';
import {
  authenticate,
  issueToken,
  registerUser,
  revokeToken,
  updateLocale,
} from '../services/authService';
import { asyncRoute } from '../utils/asyncRoute';
import { HttpError } from '../utils/httpError';
import { parseOrThrow } from '../utils/validate';

export const authRouter: Router = Router();

/**
 * Credential endpoints get their own, much tighter limit than the general API.
 * The global limit is sized for a chat UI; it would allow thousands of
 * password guesses an hour.
 */
const credentialLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(
      new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Wait fifteen minutes and try again.'),
    );
  },
});

const LOCALE_CODES = SUPPORTED_LOCALES.map((entry) => entry.code);

const RegisterBody = z.object({
  email: z.string().trim().min(3).max(254).email('Enter a valid email address'),
  // Length is the setting that actually matters; complexity rules push people
  // towards predictable substitutions.
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  displayName: z.string().trim().min(1).max(80),
  locale: z
    .string()
    .refine((value) => LOCALE_CODES.includes(value as never))
    .optional(),
});

const LoginBody = z.object({
  email: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(200),
});

const LocaleBody = z.object({
  locale: z.string().refine((value) => LOCALE_CODES.includes(value as never), {
    message: 'Unsupported language',
  }),
});

authRouter.post(
  '/register',
  credentialLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(RegisterBody, req.body ?? {});
    const user = await registerUser(body);
    await endVisitor(req, res);
    const { token, expiresIn } = issueToken(user);
    res.status(201).json({ user, token, expiresIn });
  }),
);

authRouter.post(
  '/login',
  credentialLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(LoginBody, req.body ?? {});
    const user = await authenticate(body.email, body.password);
    await endVisitor(req, res);
    const { token, expiresIn } = issueToken(user);
    res.json({ user, token, expiresIn });
  }),
);

/** Ends this sign-in on the server too: a copied token is worthless after it. */
authRouter.post(
  '/logout',
  asyncRoute(async (req, res) => {
    if (req.token) {
      await revokeToken(req.token);
    }
    await endVisitor(req, res);
    res.json({ ok: true });
  }),
);

authRouter.get(
  '/me',
  requireAuth,
  asyncRoute(async (req, res) => {
    res.json({ user: req.user });
  }),
);

authRouter.post(
  '/me/locale',
  requireAuth,
  asyncRoute(async (req, res) => {
    const { locale } = parseOrThrow(LocaleBody, req.body ?? {});
    const user = await updateLocale(req.user!.id, locale);
    res.json({ user });
  }),
);
