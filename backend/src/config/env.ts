import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import dotenv from 'dotenv';
import { z } from 'zod';

import { mayReadEnvFiles, testTargetWanted } from '../db/databaseTarget';

/**
 * Loads environment variables, most specific file first: `backend/.env`, then
 * a repository-root `.env` kept for older checkouts. dotenv never overwrites a
 * variable that is already set, so the real process environment (Render, CI)
 * always wins over the files.
 *
 * The files hold the real database, so they are read only by the application
 * and its maintenance scripts, and never by a test, a benchmark or the
 * demonstration: a missing setting there must stop the process, not be filled
 * in with the hosted database (`db/databaseTarget.ts` says why and which).
 */
function loadEnvFiles(): void {
  // Works from both `src/config` (tsx) and `dist/config` (compiled): both sit
  // one directory below the package root.
  const packageRoot = resolve(__dirname, '../..');
  const repoRoot = resolve(packageRoot, '..');

  if (testTargetWanted(process.env)) {
    // A test process names its database once, in TEST_DATABASE_URL.
    process.env.DATABASE_URL ??= process.env.TEST_DATABASE_URL;
    return;
  }
  if (!mayReadEnvFiles(process.env, process.argv[1], packageRoot)) return;

  for (const file of [resolve(packageRoot, '.env'), resolve(repoRoot, '.env')]) {
    if (existsSync(file)) {
      dotenv.config({ path: file });
    }
  }
}

loadEnvFiles();

/**
 * Zod 4 applies `.default()` to the *output* of a transform, so defaults for
 * these fields are written as booleans rather than strings.
 */
const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  /** Comma-separated list of browser origins allowed to call this API. */
  CORS_ORIGINS: z.string().default('http://localhost:3000'),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  /** Questions and routes a minute from one address. */
  RATE_LIMIT_MAX_HEAVY: z.coerce.number().int().positive().default(40),

  /** Enable only when the API genuinely sits behind a reverse proxy. */
  /*
   * `true` is one proxy; a number is how many sit in front. Too many lets a
   * caller invent its own address; too few puts everyone on one rate limit.
   */
  TRUST_PROXY: z
    .union([booleanString.transform(Number), z.coerce.number().int().min(0).max(5)])
    .default(0),

  /** `none` only when the app and the API are on different sites, over HTTPS. */
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  /** Opens operator endpoints. Without it they are closed in production. */
  ADMIN_TOKEN: z.string().min(24, 'ADMIN_TOKEN must be at least 24 characters').optional(),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: booleanString.default(false),
  /** PEM text or a file path. With it, the server's certificate is verified. */
  DATABASE_SSL_CA: z.string().min(1).optional(),
  // Minimum of 2: a single connection can deadlock when a transaction and a
  // nested read are in flight at the same time.
  DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(100).default(10),

  // --- Authentication ------------------------------------------------------
  // Signs session tokens. Required in production; development makes up a new
  // one at each start, so sign-ins there end with a restart.
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters').optional(),
  JWT_EXPIRES_IN: z.string().min(2).default('7d'),
  /** OAuth client id from Google Cloud. Public; without it there is no Google button. */
  GOOGLE_CLIENT_ID: z.string().min(10).optional(),
  /** Where links in emails point: the web app's own address. */
  APP_URL: z.string().url().optional(),

  // --- Email (verification and password reset) -----------------------------
  // Without all of these, password sign-up and reset are switched off and say
  // so; Google sign-in and existing accounts keep working.
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  /** e.g. `SaagarDrishti <you@gmail.com>`. Defaults to SMTP_USER. */
  MAIL_FROM: z.string().min(3).optional(),

  // --- Language model (optional) -------------------------------------------
  // Without a key the platform runs fully on its deterministic rule-based
  // planner and response writer. Nothing else degrades.
  GEMINI_API_KEY: z.string().min(1).optional(),
  // Google's model line moves quickly. The `-latest` alias tracks the current
  // stable Flash model; override it with any id your key can reach.
  // `npm run models:list` prints exactly what your key is allowed to use.
  GEMINI_MODEL: z.string().min(1).default('gemini-flash-latest'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  /*
   * Cap on rendered output. This is NOT a style budget — it is the point at
   * which an answer gets cut off mid-sentence.
   *
   * It was 1024, which is ample for English and far too small for an Indian
   * script: Kannada, Malayalam and Devanagari cost several times more tokens
   * per character than Latin text, so a full go/no-go brief translated into
   * Kannada ran past the cap and lost the trailing caveats — including the
   * mandatory SAFETY_DISCLAIMER. Never tighten this without checking a long
   * regional-language answer still ends with its warning lines.
   */
  GEMINI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(4096),

  // --- Alternative language model: Groq (optional) -------------------------
  GROQ_API_KEY: z.string().min(1).optional(),
  GROQ_MODEL: z.string().min(1).default('llama-3.3-70b-versatile'),
  GROQ_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  GROQ_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(4096),

  /*
   * Which provider is tried first. The other one, when it has a key, is the
   * fallback; with neither configured the deterministic writer answers alone.
   */
  LLM_PROVIDER: z.enum(['gemini', 'groq']).default('gemini'),

  // --- Conversation ----------------------------------------------------------
  // The longest one question may take, whatever the upstream services do. When
  // it runs short the answer is written from whatever was retrieved by then.
  CHAT_DEADLINE_MS: z.coerce.number().int().min(15_000).default(75_000),
  // Used for "today" and "tomorrow" when the browser does not send a zone.
  DEFAULT_TIMEZONE: z.string().min(1).default('Asia/Kolkata'),

  // --- External marine data sources ----------------------------------------
  OPEN_METEO_MARINE_URL: z.string().url().default('https://marine-api.open-meteo.com/v1/marine'),
  OPEN_METEO_FORECAST_URL: z.string().url().default('https://api.open-meteo.com/v1/forecast'),
  /*
   * MET Norway, the backup for wind and rain. Its terms ask every program to name
   * a website or e-mail address, which is sent with each request. Unset, it is off.
   */
  MET_NORWAY_URL: z
    .string()
    .url()
    .default('https://api.met.no/weatherapi/locationforecast/2.0/complete'),
  MET_NORWAY_CONTACT: z
    .string()
    .trim()
    .regex(/^[\x21-\x7e]{4,200}$/, 'one website or e-mail address, without spaces')
    .or(z.literal(''))
    .optional(),
  IMD_API_BASE: z.string().url().default('https://api.imd.gov.in/api/v1'),
  /*
   * IMD's API now requires BOTH an `x-api-key` and an `Authorization: Bearer <JWT>`
   * header (it answers `{"error":"API key missing"}` / `"Invalid or expired JWT
   * token"` otherwise). A key + token come from registering at
   * https://api.imd.gov.in/public/register.php; an official e-mail is asked for
   * only of someone registering for a government body. Unset by default; when
   * unset the IMD sources report `unavailable` rather than inventing weather.
   * See docs/DATA_SOURCES.md.
   */
  IMD_API_KEY: z.string().min(1).optional(),
  IMD_AUTH_TOKEN: z.string().min(1).optional(),
  /* IMD's high-seas bulletin as relayed by the US National Weather Service. */
  HIGH_SEAS_URL: z
    .string()
    .url()
    .default('https://tgftp.nws.noaa.gov/data/raw/fq/fqin01.dems..txt'),
  /* IMD's Tropical Weather Outlook and special storm bulletin, relayed by the US NWS. */
  IMD_OUTLOOK_URL: z
    .string()
    .url()
    .default('https://tgftp.nws.noaa.gov/data/raw/wt/wtin20.dems..txt'),
  IMD_STORM_BULLETIN_URL: z
    .string()
    .url()
    .default('https://tgftp.nws.noaa.gov/data/raw/wt/wtin01.dems..txt'),
  /*
   * JTWC is read only where this allows. Its own notices could not be read
   * first-hand (the site refuses automated reading), so permission to pass its
   * warnings on to the public is not established: off in production unless
   * someone who has checked the terms turns it on. See docs/DATA_SOURCES.md.
   */
  JTWC_ENABLED: booleanString.optional(),
  /*
   * A model may write the middle of an answer to a mixed question. Its text is checked
   * against the facts, but the check misses swapped figures and wrong words, so it is
   * off unless someone turns it on: every sentence is then written by code.
   */
  ANSWER_REWORDING_ENABLED: booleanString.default(false),
  /* JTWC's North Indian Ocean warnings; {n} is 31, 32 and 33. */
  JTWC_WARNING_URL: z
    .string()
    .url()
    .default('https://tgftp.nws.noaa.gov/data/raw/wt/wtio{n}.pgtw..txt'),
  EONET_STORMS_URL: z
    .string()
    .url()
    .default('https://eonet.gsfc.nasa.gov/api/v3/events?category=severeStorms&status=open'),
  SACHET_CAP_FEED_URL: z
    .string()
    .url()
    .default('https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml'),

  /*
   * INCOIS endpoints are deliberately unset by default.
   *
   * The PFZ GeoServer host could not be confirmed as a stable public contract,
   * and the service is known to return 503 intermittently. Rather than ship a
   * guessed URL that silently fails, the PFZ Agent reports the advisory as
   * unavailable until these are configured. See docs/DATA_SOURCES.md.
   */
  INCOIS_PFZ_WFS_URL: z.string().url().optional(),
  INCOIS_PFZ_LAYER: z.string().min(1).default('PFZ_Automation:pfzlines'),
  INCOIS_ERDDAP_BASE: z.string().url().optional(),
  /** ERDDAP griddap dataset id supplying chlorophyll-a, when one is available. */
  INCOIS_CHLOROPHYLL_DATASET: z.string().min(1).optional(),

  /** NOAA CoastWatch's public server: satellite chlorophyll and sea temperature. No key. */
  NOAA_THREDDS_BASE: z.string().url().default('https://coastwatch.noaa.gov/thredds'),
  /** The same images from its other server, asked when the first does not answer. */
  NOAA_ERDDAP_BASE: z.string().url().default('https://coastwatch.noaa.gov/erddap'),

  // --- Fetching behaviour --------------------------------------------------
  EXTERNAL_TIMEOUT_MS: z.coerce.number().int().positive().default(12_000),
  EXTERNAL_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  /** Default cache lifetime for external responses, in seconds. */
  CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  /** How often the background poller refreshes official alerts, in seconds. 0 disables it. */
  ALERT_POLL_INTERVAL_SECONDS: z.coerce.number().int().min(0).default(900),

  /*
   * Deletes chats nobody can open any more (`clearOldChats`). Off, they are only
   * counted in the log, so that the number is seen before anything is gone.
   */
  DELETE_OLD_CHATS: booleanString.default(false),

  // --- Safety watch ----------------------------------------------------------
  // How often a phone with the watch running is checked, in seconds.
  SAFETY_CHECK_INTERVAL_SECONDS: z.coerce.number().int().min(30).max(600).default(45),
  /*
   * When a boundary is mentioned, in km. NOTIFICATION settings, not legal
   * buffers and not anybody's safety limits; a fast boat needs more. "Notice"
   * is the first mention, "close" raises it, "urgent" is as loud as a mapped
   * line gets. BOUNDARY is for lines, AREA for restricted and protected areas.
   */
  SAFETY_BOUNDARY_NOTICE_KM: z.coerce.number().positive().max(50).default(10),
  SAFETY_BOUNDARY_CLOSE_KM: z.coerce.number().positive().max(50).default(5),
  SAFETY_BOUNDARY_URGENT_KM: z.coerce.number().positive().max(50).default(2),
  SAFETY_AREA_NOTICE_KM: z.coerce.number().positive().max(50).default(5),
  SAFETY_AREA_CLOSE_KM: z.coerce.number().positive().max(50).default(2),
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');

  // Thrown before the logger exists, so this writes straight to stderr.
  console.error(`Invalid environment configuration:\n${issues}\n`);
  console.error('Copy backend/.env.example to backend/.env and fill it in.');
  process.exit(1);
}

const raw = parsed.data;

export const env = {
  nodeEnv: raw.NODE_ENV,
  isProduction: raw.NODE_ENV === 'production',
  isDevelopment: raw.NODE_ENV === 'development',

  port: raw.API_PORT,
  host: raw.API_HOST,
  logLevel: raw.LOG_LEVEL,
  trustProxy: raw.TRUST_PROXY,

  corsOrigins: raw.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0),

  rateLimit: {
    windowMs: raw.RATE_LIMIT_WINDOW_MS,
    max: raw.RATE_LIMIT_MAX,
    maxHeavy: raw.RATE_LIMIT_MAX_HEAVY,
  },

  database: {
    url: raw.DATABASE_URL,
    ssl: raw.DATABASE_SSL,
    sslCa: raw.DATABASE_SSL_CA?.includes('BEGIN CERTIFICATE')
      ? raw.DATABASE_SSL_CA.replace(/\\n/g, '\n')
      : raw.DATABASE_SSL_CA
        ? readFileSync(raw.DATABASE_SSL_CA, 'utf8')
        : undefined,
    poolMax: raw.DATABASE_POOL_MAX,
  },

  cookies: {
    sameSite: raw.COOKIE_SAMESITE,
    secure: raw.NODE_ENV === 'production' || raw.COOKIE_SAMESITE === 'none',
  },
  adminToken: raw.ADMIN_TOKEN,
  deleteOldChats: raw.DELETE_OLD_CHATS,

  auth: {
    /**
     * Production refuses to start without a real secret: a predictable signing
     * key would let anyone mint a token for any account.
     */
    jwtSecret: (() => {
      if (raw.JWT_SECRET !== undefined) {
        return raw.JWT_SECRET;
      }
      if (raw.NODE_ENV === 'production') {
        console.error(
          'JWT_SECRET is required in production. Generate one with:\n' +
            "  node -e \"console.log(require('crypto').randomBytes(48).toString('base64url'))\"",
        );
        process.exit(1);
      }
      // Never a fixed value: one written here is public, and would let anyone
      // sign in as anyone on a server started without NODE_ENV=production.
      return randomBytes(48).toString('base64url');
    })(),
    expiresIn: raw.JWT_EXPIRES_IN,
    usingDevelopmentSecret: raw.JWT_SECRET === undefined,
    googleClientId: raw.GOOGLE_CLIENT_ID ?? null,
    appUrl: (
      raw.APP_URL ??
      raw.CORS_ORIGINS.split(',')[0]?.trim() ??
      'http://localhost:3000'
    ).replace(/\/+$/, ''),
  },

  mail: {
    host: raw.SMTP_HOST ?? null,
    port: raw.SMTP_PORT,
    user: raw.SMTP_USER ?? null,
    pass: raw.SMTP_PASS ?? null,
    from: raw.MAIL_FROM ?? raw.SMTP_USER ?? null,
    get enabled(): boolean {
      return Boolean(raw.SMTP_HOST && raw.SMTP_USER && raw.SMTP_PASS);
    },
  },

  gemini: {
    apiKey: raw.GEMINI_API_KEY ?? null,
    model: raw.GEMINI_MODEL,
    timeoutMs: raw.GEMINI_TIMEOUT_MS,
    maxOutputTokens: raw.GEMINI_MAX_OUTPUT_TOKENS,
    get enabled(): boolean {
      return raw.GEMINI_API_KEY !== undefined;
    },
  },

  groq: {
    apiKey: raw.GROQ_API_KEY ?? null,
    model: raw.GROQ_MODEL,
    timeoutMs: raw.GROQ_TIMEOUT_MS,
    maxOutputTokens: raw.GROQ_MAX_OUTPUT_TOKENS,
    get enabled(): boolean {
      return raw.GROQ_API_KEY !== undefined;
    },
  },

  llm: {
    primary: raw.LLM_PROVIDER,
    rewordsAnswers: raw.ANSWER_REWORDING_ENABLED,
  },

  chat: {
    deadlineMs: raw.CHAT_DEADLINE_MS,
    timezone: raw.DEFAULT_TIMEZONE,
  },

  sources: {
    openMeteoMarineUrl: raw.OPEN_METEO_MARINE_URL,
    openMeteoForecastUrl: raw.OPEN_METEO_FORECAST_URL,
    metNorwayUrl: raw.MET_NORWAY_URL,
    metNorwayContact: raw.MET_NORWAY_CONTACT || null,
    imdApiBase: raw.IMD_API_BASE.replace(/\/+$/, ''),
    imdApiKey: raw.IMD_API_KEY ?? null,
    imdAuthToken: raw.IMD_AUTH_TOKEN ?? null,
    highSeasUrl: raw.HIGH_SEAS_URL,
    outlookUrl: raw.IMD_OUTLOOK_URL,
    stormBulletinUrl: raw.IMD_STORM_BULLETIN_URL,
    jtwcEnabled: raw.JTWC_ENABLED ?? raw.NODE_ENV !== 'production',
    jtwcWarningUrl: raw.JTWC_WARNING_URL,
    eonetStormsUrl: raw.EONET_STORMS_URL,
    sachetFeedUrl: raw.SACHET_CAP_FEED_URL,
    incoisPfzWfsUrl: raw.INCOIS_PFZ_WFS_URL ?? null,
    incoisPfzLayer: raw.INCOIS_PFZ_LAYER,
    incoisErddapBase: raw.INCOIS_ERDDAP_BASE?.replace(/\/+$/, '') ?? null,
    incoisChlorophyllDataset: raw.INCOIS_CHLOROPHYLL_DATASET ?? null,
    noaaThreddsBase: raw.NOAA_THREDDS_BASE.replace(/\/+$/, ''),
    noaaErddapBase: raw.NOAA_ERDDAP_BASE.replace(/\/+$/, ''),
  },

  fetching: {
    timeoutMs: raw.EXTERNAL_TIMEOUT_MS,
    retries: raw.EXTERNAL_RETRIES,
    cacheTtlSeconds: raw.CACHE_TTL_SECONDS,
  },

  alerts: {
    pollIntervalSeconds: raw.ALERT_POLL_INTERVAL_SECONDS,
  },

  safety: {
    checkIntervalSeconds: raw.SAFETY_CHECK_INTERVAL_SECONDS,
    boundary: {
      noticeKm: raw.SAFETY_BOUNDARY_NOTICE_KM,
      closeKm: raw.SAFETY_BOUNDARY_CLOSE_KM,
      urgentKm: raw.SAFETY_BOUNDARY_URGENT_KM,
    },
    area: { noticeKm: raw.SAFETY_AREA_NOTICE_KM, closeKm: raw.SAFETY_AREA_CLOSE_KM },
  },
} as const;

export type Env = typeof env;
