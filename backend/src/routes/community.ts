import {
  COMMUNITY_LIMITS,
  COMMUNITY_REPORT_CATEGORIES,
  type GeoPoint,
} from '@saagardrishti/shared';
import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth';
import { userWriteLimiter } from '../middleware/rateLimiter';
import * as community from '../services/communityService';
import { asyncRoute } from '../utils/asyncRoute';
import { HttpError } from '../utils/httpError';
import { parseOrThrow } from '../utils/validate';

/**
 * Community Insights. Reading is open to everyone and only ever returns the
 * approximate, de-identified view; every write needs an account and acts only
 * on that account's own rows.
 */
export const communityRouter: Router = Router();

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
const accuracyM = z.number().min(0).max(10_000);

const description = z
  .string()
  .max(COMMUNITY_LIMITS.descriptionMaxLength * 2)
  .nullish()
  .transform((value) => community.cleanDescription(value))
  .superRefine((value, ctx) => {
    if (value === null) {
      return;
    }
    if (value.length > COMMUNITY_LIMITS.descriptionMaxLength) {
      ctx.addIssue({
        code: 'custom',
        message: `Keep the description under ${COMMUNITY_LIMITS.descriptionMaxLength} characters`,
      });
      return;
    }
    const problem = community.descriptionProblem(value);
    if (problem) {
      ctx.addIssue({ code: 'custom', message: problem });
    }
  });

const CreateReportBody = z.object({
  category: z.enum(COMMUNITY_REPORT_CATEGORIES),
  description,
  latitude,
  longitude,
  ttlHours: z
    .number()
    .int()
    .min(1)
    .max(COMMUNITY_LIMITS.reportMaxTtlHours)
    .default(COMMUNITY_LIMITS.reportDefaultTtlHours),
});

const AreaQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().positive().max(COMMUNITY_LIMITS.maxRadiusKm).default(25),
});

const NearbyReportsQuery = AreaQuery.extend({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Cursor: the `createdAt` of the last report on the previous page. */
  before: z.iso.datetime({ offset: true }).optional(),
});

const SummaryQuery = AreaQuery.extend({
  hours: z.coerce
    .number()
    .int()
    .min(1)
    .max(COMMUNITY_LIMITS.reportMaxTtlHours)
    .default(COMMUNITY_LIMITS.summaryWindowHours),
});

const ReportIdParams = z.object({
  id: z.string().regex(UUID_PATTERN, 'Report id must be a UUID'),
});

const EnableSharingBody = z.object({
  /** Explicit opt-in: the client must send `true`, nothing is assumed. */
  consent: z.literal(true, { error: 'Location sharing needs your explicit consent' }),
  latitude,
  longitude,
  accuracyM,
  durationMinutes: z
    .number()
    .int()
    .min(15)
    .max(COMMUNITY_LIMITS.shareMaxMinutes)
    .default(COMMUNITY_LIMITS.shareDefaultMinutes),
});

const UpdateSharingBody = z.object({ latitude, longitude, accuracyM });

const point = (lat: number, lon: number): GeoPoint => ({ latitude: lat, longitude: lon });

// Ten reports an hour is generous for real observations and a ceiling on spam.
const reportLimiter = userWriteLimiter(60 * 60_000, 10);
// A phone refreshing its position every minute or two fits comfortably.
const sharingLimiter = userWriteLimiter(15 * 60_000, 60);

communityRouter.post(
  '/reports',
  requireAuth,
  reportLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(CreateReportBody, req.body ?? {});
    const report = await community.createReport(req.user!.id, {
      category: body.category,
      description: body.description,
      position: point(body.latitude, body.longitude),
      ttlHours: body.ttlHours,
    });
    res.status(201).json({ report });
  }),
);

communityRouter.get(
  '/reports/nearby',
  asyncRoute(async (req, res) => {
    const { lat, lon, radiusKm, limit, before } = parseOrThrow(NearbyReportsQuery, req.query);
    const reports = await community.findReportsNear(point(lat, lon), radiusKm, {
      limit,
      before: before ?? null,
      viewerId: req.user?.id ?? null,
    });
    res.json({
      reports,
      nextBefore: reports.length === limit ? (reports.at(-1)?.createdAt ?? null) : null,
    });
  }),
);

communityRouter.delete(
  '/reports/:id',
  requireAuth,
  asyncRoute(async (req, res) => {
    const { id } = parseOrThrow(ReportIdParams, req.params);
    // 404 whether it is missing or someone else's: do not confirm it exists.
    if (!(await community.withdrawReport(req.user!.id, id))) {
      throw HttpError.notFound('No report of yours with that id');
    }
    res.status(204).end();
  }),
);

communityRouter.get(
  '/sharing',
  requireAuth,
  asyncRoute(async (req, res) => {
    res.json({ sharing: await community.getShareStatus(req.user!.id) });
  }),
);

communityRouter.post(
  '/sharing',
  requireAuth,
  sharingLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(EnableSharingBody, req.body ?? {});
    const sharing = await community.enableSharing(req.user!.id, {
      position: point(body.latitude, body.longitude),
      accuracyM: body.accuracyM,
      durationMinutes: body.durationMinutes,
    });
    res.status(201).json({ sharing });
  }),
);

communityRouter.put(
  '/sharing/location',
  requireAuth,
  sharingLimiter,
  asyncRoute(async (req, res) => {
    const body = parseOrThrow(UpdateSharingBody, req.body ?? {});
    const sharing = await community.updateSharedLocation(req.user!.id, {
      position: point(body.latitude, body.longitude),
      accuracyM: body.accuracyM,
    });
    res.json({ sharing });
  }),
);

// Deliberately not rate-limited: stopping must always work, at once.
communityRouter.delete(
  '/sharing',
  requireAuth,
  asyncRoute(async (req, res) => {
    await community.disableSharing(req.user!.id);
    res.status(204).end();
  }),
);

communityRouter.get(
  '/activity/nearby',
  asyncRoute(async (req, res) => {
    const { lat, lon, radiusKm } = parseOrThrow(AreaQuery, req.query);
    res.json({
      activity: await community.findActivityNear(point(lat, lon), radiusKm, req.user?.id ?? null),
    });
  }),
);

communityRouter.get(
  '/summary',
  asyncRoute(async (req, res) => {
    const { lat, lon, radiusKm, hours } = parseOrThrow(SummaryQuery, req.query);
    const { evidence } = await community.summariseArea(
      point(lat, lon),
      radiusKm,
      hours,
      req.user?.id ?? null,
    );
    res.json({ evidence });
  }),
);
