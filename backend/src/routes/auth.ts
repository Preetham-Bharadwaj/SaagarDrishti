import { createHash } from 'node:crypto';

import { SUPPORTED_LOCALES } from '@saagardrishti/shared';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth';
import { endVisitor } from '../middleware/requester';
import {
  authenticate,
  authOptions,
  issueToken,
  registerUser,
  requestPasswordReset,
  resendVerification,
  resetPassword,
  revokeToken,
  signInWithGoogle,
  updateLocale,
  verifyEmail,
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

/**
 * Wrong passwords for one account, from wherever they come: the limit above
 * goes by address, and addresses are cheap to change. Only failures count, so
 * the owner signing in normally is never held up by it, and while somebody
 * else is guessing the emailed reset link and Google still work.
 */
const accountLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 30,
  skipSuccessfulRequests: true,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = (req.body as { email?: unknown } | undefined)?.email;
    // Hashed: a list of addresses has no business in the limiter's memory.
    return createHash('sha256')
      .update(typeof email === 'string' ? email.trim().toLowerCase().slice(0, 254) : '')
      .digest('base64');
  },
  handler: (_req, _res, next) => {
    next(
      new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Wait fifteen minutes and try again.'),
    );
  },
});

const LOCALE_CODES = SUPPORTED_LOCALES.map((entry) => entry.code);

const LocaleField = z
  .string()
  .refine((value) => LOCALE_CODES.includes(value as never))
  .optional();

const RegisterBody = z.object({
  email: z.string().trim().min(3).max(254).email('Enter a valid email address'),
  // Length is the setting that actually matters; complexity rules push people
  // towards predictable substitutions.
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  displayName: z.string().trim().min(1).max(80),
  locale: LocaleField,
});

const LoginBody = z.object({
  email: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(200),
});

const EmailBody = z.object({
  email: z.string().trim().min(3).max(254).email('Enter a valid email address'),
});

const LinkTokenBody = z.object({ token: z.string().min(1).max(200) });

const ResetBody = z.object({
  token: z.string().min(1).max(200),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});

const GoogleBody = z.object({
  // A Google ID token is a JWT of a couple of kilobytes.
  credential: z.string().min(20).max(8192),
  locale: LocaleField,
});

/**
 * "Send me an email" endpoints: a tighter hourly limit on top of the per-
 * address gap in authService, so the form cannot be used to flood an inbox.
 */
const emailLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(new HttpError(429, 'RATE_LIMITED', 'Too many emails asked for. Try again in an hour.'));
  },
});

/** The same answer whether or not the address has an account. */
const CHECK_EMAIL = {
  status: 'check_email',
  message: 'If the address can be used, an email is on its way. Check your inbox and spam folder.',
} as const;

const LocaleBody = z.object({
  locale: z.string().refine((value) => LOCALE_CODES.includes(value as never), {
    message: 'Unsupported language',
  }),
});

authRouter.get('/options', (_req, res) => {
  res.json(authOptions());
});

authRouter.post(
  '/register',
  credentialLimiter,
  emailLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(RegisterBody, req.body ?? {});
    await registerUser(body);
    res.status(202).json(CHECK_EMAIL);
  }),
);

authRouter.post(
  '/resend-verification',
  emailLimiter,
  asyncRoute(async (req, res) => {
    const { email } = parseOrThrow(EmailBody, req.body ?? {});
    await resendVerification(email);
    res.status(202).json(CHECK_EMAIL);
  }),
);

authRouter.post(
  '/verify-email',
  credentialLimiter,
  asyncRoute(async (req, res) => {
    const { token: linkToken } = parseOrThrow(LinkTokenBody, req.body ?? {});
    const user = await verifyEmail(linkToken);
    await endVisitor(req, res);
    const { token, expiresIn } = issueToken(user);
    res.json({ user, token, expiresIn });
  }),
);

authRouter.post(
  '/login',
  credentialLimiter,
  accountLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(LoginBody, req.body ?? {});
    const user = await authenticate(body.email, body.password);
    await endVisitor(req, res);
    const { token, expiresIn } = issueToken(user);
    res.json({ user, token, expiresIn });
  }),
);

authRouter.post(
  '/google',
  credentialLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(GoogleBody, req.body ?? {});
    const user = await signInWithGoogle(body.credential, body.locale);
    await endVisitor(req, res);
    const { token, expiresIn } = issueToken(user);
    res.json({ user, token, expiresIn });
  }),
);

authRouter.post(
  '/forgot-password',
  emailLimiter,
  asyncRoute(async (req, res) => {
    const { email } = parseOrThrow(EmailBody, req.body ?? {});
    await requestPasswordReset(email);
    res.status(202).json(CHECK_EMAIL);
  }),
);

authRouter.post(
  '/reset-password',
  credentialLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(ResetBody, req.body ?? {});
    const user = await resetPassword(body.token, body.password);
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
