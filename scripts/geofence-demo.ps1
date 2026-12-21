# Starts the isolated geofencing demonstration: a local test database, the API on
# 4100 and the web app on 3100. It never reads or writes the database in backend/.env.
param(
  [string]$Database = 'saagar_demo_test',
  [string]$PgBin = "$env:LOCALAPPDATA\saagardrishti-pg\pgsql\bin",
  [switch]$SetupOnly
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if ($Database -notmatch '^[a-z0-9_]*test[a-z0-9_]*$') { throw 'The database name must contain "test".' }

# Set for this window's processes only. Process variables win over .env files.
$env:DATABASE_URL = "postgresql://postgres@127.0.0.1:5432/$Database"
$env:TEST_DATABASE_URL = $env:DATABASE_URL
$env:DATABASE_SSL = 'false'
$env:EXPECT_DATABASE = $Database

function Invoke-Step([scriptblock]$step) {
  & $step
  if ($LASTEXITCODE -ne 0) { throw "Step failed: $step" }
}

$exists = & "$PgBin\psql.exe" -h 127.0.0.1 -U postgres -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = '$Database'"
if ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL is not running on 127.0.0.1:5432.' }
if (-not $exists) { Invoke-Step { & "$PgBin\createdb.exe" -h 127.0.0.1 -U postgres $Database } }

Set-Location $root
Invoke-Step { npm run build:shared }
# The guard runs once PostGIS exists, which the first migration creates.
Invoke-Step { npm run db:migrate }
Invoke-Step { npm run db:assert-test }
Invoke-Step { npm run db:seed }
Invoke-Step { npm run db:seed:geo }
Invoke-Step { npm run db:boundaries -- un-treaty-lines }
Invoke-Step { npm run db:boundaries -- bay-of-bengal-award-2014 }
if ($SetupOnly) { Write-Host "Ready: $Database"; return }

$env:API_PORT = '4100'
$env:CORS_ORIGINS = 'http://127.0.0.1:3100'
$env:NODE_ENV = 'development'
$api = Start-Process powershell -PassThru -WorkingDirectory "$root\backend" -ArgumentList '-NoExit', '-Command', 'npx tsx src/server.ts'
$env:NEXT_PUBLIC_API_URL = 'http://127.0.0.1:4100'
$env:NEXT_DIST_DIR = '.next-demo'
Set-Location "$root\frontend"
Write-Host "Open http://127.0.0.1:3100/simulation . Close window $($api.Id) to stop the API."
npx next dev --port 3100 --hostname 127.0.0.1
