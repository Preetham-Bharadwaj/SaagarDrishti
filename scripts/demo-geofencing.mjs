#!/usr/bin/env node
/**
 * The isolated geofencing demonstration: its own local test database, the API
 * on 4100 and the web app on 3100, beside (never instead of) the ordinary app
 * on 3000 and 4000.
 *
 *   npm run demo:geofencing          start, or say that it is already running
 *   npm run demo:geofencing:status   what is running
 *   npm run demo:geofencing:stop     stop the two demo servers
 *
 * It never reads or writes the database named in backend/.env: DATABASE_URL and
 * TEST_DATABASE_URL are set for its own processes, checked here before anything
 * is connected to, and checked again by `db:assert-test` against what the
 * server says about itself. Starting twice changes nothing: migrations skip
 * what is applied, an unchanged import adds no revision, and the reference
 * seeds run only on an empty database.
 *
 * PostgreSQL is the portable install in %LOCALAPPDATA%\saagardrishti-pg (see
 * docs/SETUP.md); SAAGAR_PG_BIN and SAAGAR_PG_DATA point elsewhere. It is
 * started when it is not running, and stopped again by `stop` only when this
 * script started it.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const WINDOWS = process.platform === 'win32';
const DATABASE = process.env.DEMO_DATABASE ?? 'saagar_demo_test';
const PG_PORT = 5432;
const API_PORT = 4100;
const WEB_PORT = 3100;
const HOST = '127.0.0.1';
const PG_HOME = join(process.env.LOCALAPPDATA ?? join(ROOT, '..'), 'saagardrishti-pg');
const PG_BIN = process.env.SAAGAR_PG_BIN ?? join(PG_HOME, 'pgsql', 'bin');
const PG_DATA = process.env.SAAGAR_PG_DATA ?? join(PG_HOME, 'data');
/** Outside the repository: logs and process ids are nobody else's business. */
const STATE_DIR = join(process.env.LOCALAPPDATA ?? join(ROOT, '..'), 'saagardrishti-demo');
const STATE = join(STATE_DIR, 'demo.json');
const URL_TO_OPEN = `http://${HOST}:${WEB_PORT}/simulation`;

const say = (text) => console.log(`[demo] ${text}`);
const fail = (text) => {
  console.error(`[demo] ${text}`);
  process.exit(1);
};
const exe = (name) => join(PG_BIN, WINDOWS ? `${name}.exe` : name);

// --- The database this demonstration may touch, and nothing else -----------------------

const DATABASE_URL = `postgresql://postgres@${HOST}:${PG_PORT}/${DATABASE}`;

/** The environment of every process started here. */
function demoEnv(extra = {}) {
  return {
    ...process.env,
    DATABASE_URL,
    TEST_DATABASE_URL: DATABASE_URL,
    EXPECT_DATABASE: DATABASE,
    DATABASE_SSL: 'false',
    // A test process: backend/.env is never read and the pool checks the database first.
    DATABASE_TARGET: 'test',
    NODE_ENV: 'development',
    ...extra,
  };
}

/** Refuses before any connection unless both URLs are this computer's test database. */
function checkUrls(env) {
  const problems = [];
  for (const name of ['DATABASE_URL', 'TEST_DATABASE_URL']) {
    let url;
    try {
      url = new URL(env[name]);
    } catch {
      problems.push(`${name} is not a URL`);
      continue;
    }
    const database = decodeURIComponent(url.pathname.slice(1));
    if (url.hostname !== HOST) problems.push(`${name} is not on this computer`);
    if ((url.port || '5432') !== String(PG_PORT))
      problems.push(`${name} is not on port ${PG_PORT}`);
    if (/supabase/i.test(env[name])) problems.push(`${name} names Supabase`);
    if (!/test/i.test(database)) problems.push(`${name} names a database without "test"`);
    if (database !== env.EXPECT_DATABASE) problems.push(`${name} is not ${env.EXPECT_DATABASE}`);
  }
  if (env.DATABASE_URL !== env.TEST_DATABASE_URL) problems.push('the two URLs differ');
  if (problems.length > 0) fail(`Refused: ${problems.join('; ')}.`);
  say(`Database: ${DATABASE} on ${HOST}:${PG_PORT} (DATABASE_URL and TEST_DATABASE_URL agree).`);
}

// --- Small helpers ------------------------------------------------------------------------

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    env: demoEnv(),
    stdio: options.quiet ? 'pipe' : 'inherit',
    encoding: 'utf8',
    shell: options.shell ?? false,
  });
  if (result.status !== 0 && !options.allowFailure) {
    if (options.quiet) process.stderr.write(result.stderr ?? '');
    fail(`Step failed: ${[command, ...args].join(' ')}`);
  }
  return result;
}

// npm's own script when run through npm, so no shell has to join the arguments.
const npm = (...args) =>
  process.env.npm_execpath
    ? run(process.execPath, [process.env.npm_execpath, ...args])
    : run(WINDOWS ? 'npm.cmd' : 'npm', args, { shell: WINDOWS });

function psql(database, sql) {
  const result = run(
    exe('psql'),
    ['-h', HOST, '-p', String(PG_PORT), '-U', 'postgres', '-d', database, '-Atc', sql],
    { quiet: true, allowFailure: true },
  );
  return result.status === 0 ? result.stdout.trim() : null;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function answers(url, init) {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
    return response.status;
  } catch {
    return null;
  }
}

async function waitFor(label, url, init, seconds) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    const status = await answers(url, init);
    if (status === 200) {
      say(`${label} answers: ${url}`);
      return;
    }
    await sleep(1500);
  }
  fail(`${label} did not answer within ${seconds} s. See the logs in ${STATE_DIR}.`);
}

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const readState = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null);

/** The process that listens on a port, or null. */
function listener(port) {
  if (WINDOWS) {
    const out = spawnSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' }).stdout ?? '';
    const line = out
      .split(/\r?\n/)
      .find((row) => /LISTENING/.test(row) && new RegExp(`[:.]${port}\\s`).test(row));
    return line ? Number(line.trim().split(/\s+/).at(-1)) : null;
  }
  const out = spawnSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  return Number(out.stdout?.trim().split('\n')[0]) || null;
}

/**
 * Starts a program that outlives this script. A detached child is not enough
 * on Windows: a terminal, an editor's task runner or an automation tool may
 * hold this script in a job object that closes every process it started (the
 * demonstration once stopped as soon as the window that started it did). So
 * there it is started by Windows Management Instrumentation, outside that
 * tree, through a launcher that sets only the demonstration's own variables.
 */
function startOutside(name, cwd, command, args, extraEnv = {}) {
  const log = join(STATE_DIR, `${name}.log`);
  if (!WINDOWS) {
    const out = openSync(log, 'a');
    const child = spawn(command, args, {
      cwd,
      env: demoEnv(extraEnv),
      detached: true,
      stdio: ['ignore', out, out],
    });
    child.unref();
    return child.pid;
  }
  const vars = {
    DATABASE_URL,
    TEST_DATABASE_URL: DATABASE_URL,
    EXPECT_DATABASE: DATABASE,
    DATABASE_SSL: 'false',
    // A test process: backend/.env is never read and the pool checks the database first.
    DATABASE_TARGET: 'test',
    NODE_ENV: 'development',
    ...extraEnv,
  };
  const words = [cwd, log, command, ...args, ...Object.values(vars)];
  if (words.some((word) => /["%&|<>^\r\n]/.test(word)))
    fail(`Cannot launch ${name}: unusual characters.`);
  const launcher = join(STATE_DIR, `${name}.cmd`);
  const quoted = (word) => `"${word}"`;
  writeFileSync(
    launcher,
    [
      '@echo off',
      ...Object.entries(vars).map(([key, value]) => `set "${key}=${value}"`),
      `cd /d ${quoted(cwd)}`,
      `${[command, ...args].map(quoted).join(' ')} >> ${quoted(log)} 2>&1`,
      '',
    ].join('\r\n'),
  );
  const literal = (text) => `'${text.replace(/'/g, "''")}'`;
  const script = [
    '$startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly',
    `$made = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ${literal(`cmd.exe /d /c "${launcher}"`)}; CurrentDirectory = ${literal(cwd)}; ProcessStartupInformation = $startup }`,
    'if ($made.ReturnValue -ne 0) { exit 1 }',
    '$made.ProcessId',
  ].join('; ');
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      encoding: 'utf8',
    },
  );
  const pid = Number(result.stdout?.trim());
  if (result.status !== 0 || !pid) fail(`Could not start ${name}: ${result.stderr?.trim() ?? ''}`);
  return pid;
}

function stopTree(pid) {
  if (!alive(pid)) return;
  if (WINDOWS) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      process.kill(pid, 'SIGTERM');
    }
  }
}

// --- Commands -------------------------------------------------------------------------------

async function start() {
  mkdirSync(STATE_DIR, { recursive: true });
  const env = demoEnv();
  checkUrls(env);

  const held = readState();
  const apiHolder = listener(API_PORT);
  const webHolder = listener(WEB_PORT);
  if (held && alive(held.api) && alive(held.web) && apiHolder && webHolder) {
    say('Already running.');
    await waitFor('API', `http://${HOST}:${API_PORT}/health`, undefined, 30);
    say(`Open ${URL_TO_OPEN}`);
    return;
  }
  for (const [port, holder] of [
    [API_PORT, apiHolder],
    [WEB_PORT, webHolder],
  ]) {
    if (holder)
      fail(`Port ${port} is in use by process ${holder}, which this script did not start.`);
  }

  // PostgreSQL.
  let startedPostgres = held?.startedPostgres ?? false;
  const ready = () =>
    run(exe('pg_isready'), ['-h', HOST, '-p', String(PG_PORT)], { quiet: true, allowFailure: true })
      .status === 0;
  if (!existsSync(exe('psql'))) fail(`PostgreSQL is not at ${PG_BIN}. Set SAAGAR_PG_BIN.`);
  if (!ready()) {
    say('Starting local PostgreSQL…');
    // Not waited on with -w: the server keeps the output of whatever waits open.
    startOutside('postgres', PG_HOME, exe('pg_ctl'), [
      '-D',
      PG_DATA,
      '-l',
      join(PG_HOME, 'log-demo.txt'),
      '-o',
      `-p ${PG_PORT} -h ${HOST}`,
      'start',
    ]);
    for (let i = 0; i < 40 && !ready(); i += 1) await sleep(500);
    if (!ready()) fail('PostgreSQL did not start. See log-demo.txt beside its data folder.');
    startedPostgres = true;
  }

  // The demonstration's own database, made once and then reused.
  if (psql('postgres', `SELECT 1 FROM pg_database WHERE datname = '${DATABASE}'`) !== '1') {
    say(`Creating ${DATABASE}…`);
    run(exe('createdb'), ['-h', HOST, '-p', String(PG_PORT), '-U', 'postgres', DATABASE]);
  }
  // So that the guard below can see PostGIS before the first migration has run.
  if (psql(DATABASE, 'CREATE EXTENSION IF NOT EXISTS postgis') === null) {
    fail('PostGIS could not be enabled in the demonstration database.');
  }
  npm('run', 'db:assert-test');
  npm('run', 'build:shared');
  npm('run', 'db:migrate');
  const count = (table) => Number(psql(DATABASE, `SELECT count(*) FROM ${table}`) ?? 0);
  if (count('coastal_features') === 0) npm('run', 'db:seed');
  else say('Reference data already there.');
  if (count('land_areas') === 0) npm('run', 'db:seed:geo');
  else say('Coastline already there.');
  // An unchanged import only notes that it was checked: no second copy.
  npm('run', 'db:boundaries', '--', 'un-treaty-lines');
  npm('run', 'db:boundaries', '--', 'bay-of-bengal-award-2014');

  // The two servers, in the background, each with its own log.
  const api = startOutside(
    'api',
    join(ROOT, 'backend'),
    process.execPath,
    [join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'src/server.ts'],
    {
      API_PORT: String(API_PORT),
      CORS_ORIGINS: `http://${HOST}:${WEB_PORT},http://localhost:${WEB_PORT}`,
    },
  );
  const web = startOutside(
    'web',
    join(ROOT, 'frontend'),
    process.execPath,
    [
      join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'),
      'dev',
      '--port',
      String(WEB_PORT),
      '--hostname',
      HOST,
    ],
    {
      NEXT_PUBLIC_API_URL: `http://${HOST}:${API_PORT}`,
      API_PROXY_TARGET: `http://${HOST}:${API_PORT}`,
      // Its own build folder, so the app already running on 3000 is left alone.
      NEXT_DIST_DIR: '.next-demo',
    },
  );
  writeFileSync(STATE, JSON.stringify({ api, web, startedPostgres, database: DATABASE }, null, 2));
  say(`API process ${api}, web process ${web}. Logs: ${STATE_DIR}`);

  await waitFor('API', `http://${HOST}:${API_PORT}/health`, undefined, 120);
  // The boundary tables are there and the demonstration route is mounted.
  await waitFor(
    'Demonstration API',
    `http://${HOST}:${API_PORT}/api/v1/simulation/geofence`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'far_from_boundary' }),
    },
    60,
  );
  // The first request compiles the page, which can take a minute or two.
  await waitFor('Web app', URL_TO_OPEN, undefined, 300);
  say(`Ready. Open ${URL_TO_OPEN}`);
  say(`Fishing zones and other boats: ${URL_TO_OPEN}/zones`);
  say('Stop it with: npm run demo:geofencing:stop');
}

function status() {
  const held = readState();
  const api = listener(API_PORT);
  const web = listener(WEB_PORT);
  say(`API on ${API_PORT}: ${api ? `process ${api}` : 'not running'}`);
  say(`Web on ${WEB_PORT}: ${web ? `process ${web}` : 'not running'}`);
  if (held)
    say(`Started by this script: API ${held.api}, web ${held.web}, database ${held.database}`);
  if (api && web) say(`Open ${URL_TO_OPEN}`);
}

async function stop() {
  const held = readState();
  if (!held) {
    say('Nothing to stop: this script has no record of a running demonstration.');
    return;
  }
  // Only what this script started; the ordinary app on 3000 and 4000 is not touched.
  stopTree(held.api);
  stopTree(held.web);
  for (let i = 0; i < 20 && (listener(API_PORT) || listener(WEB_PORT)); i += 1) await sleep(500);
  if (held.startedPostgres) {
    say('Stopping local PostgreSQL, which this script started.');
    run(exe('pg_ctl'), ['-D', PG_DATA, 'stop', '-m', 'fast'], { allowFailure: true });
  }
  rmSync(STATE, { force: true });
  const left = [API_PORT, WEB_PORT].filter((port) => listener(port));
  if (left.length > 0) fail(`Still in use: ${left.join(', ')}. Not stopped by this script.`);
  say('Stopped. The database is kept for next time.');
}

const command = process.argv[2] ?? 'start';
if (command === 'start') await start();
else if (command === 'stop') await stop();
else if (command === 'status') status();
else fail(`Unknown command "${command}". Use start, status or stop.`);
