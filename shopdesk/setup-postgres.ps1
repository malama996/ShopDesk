<#
  ShopDesk - local PostgreSQL setup without Docker.

  Uses the PostgreSQL server and pgAdmin 4 bundle that are already installed.
  Creates the role + database, writes backend/.env and applies migrations.

  Run from PowerShell in the shopdesk folder:
      .\setup-postgres.ps1

  Optional overrides:
      .\setup-postgres.ps1 -DbName shopdesk -DbUser shopdesk -DbPassword shopdesk_local_dev -Port 5432
#>
param(
  [string]$DbName = 'shopdesk',
  [string]$DbUser = 'shopdesk',
  [string]$DbPassword = 'shopdesk_local_dev',
  [int]$Port = 5432,
  [string]$PgHost = '127.0.0.1',
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$backend = Join-Path $PSScriptRoot 'backend'

if ($DbPassword -notmatch '^[A-Za-z0-9_.-]+$') {
  throw 'Use only letters, digits, dot, dash or underscore in -DbPassword so the connection URL stays valid.'
}

# --- locate psql (PostgreSQL installer / pgAdmin 4 bundle) ---
$psql = $null
foreach ($dir in @('C:\Program Files\PostgreSQL', 'C:\Program Files (x86)\PostgreSQL')) {
  if (-not (Test-Path $dir)) { continue }
  $psql = Get-ChildItem $dir -Directory |
    Sort-Object Name -Descending |
    ForEach-Object { Join-Path $_.FullName 'bin\psql.exe' } |
    Where-Object { Test-Path $_ } |
    Select-Object -First 1
  if ($psql) { break }
}
if (-not $psql) { throw 'psql.exe was not found. Install PostgreSQL 16+ (which includes pgAdmin 4).' }
Write-Host "Using $psql" -ForegroundColor DarkGray

# --- make sure the server is listening ---
$listening = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
if (-not $listening) {
  $service = Get-Service | Where-Object { $_.Name -like 'postgresql-x64-*' } | Select-Object -First 1
  if (-not $service) { throw "Nothing is listening on port $Port and no PostgreSQL service was found." }
  Write-Host "Starting service $($service.Name)..." -ForegroundColor Yellow
  try {
    Start-Service $service.Name
  } catch {
    throw "PostgreSQL is not running. Start the '$($service.Name)' service as administrator (services.msc), then run this script again."
  }
  Start-Sleep -Seconds 3
}

# --- superuser password (typed here, never stored) ---
$secure = Read-Host "Password for the PostgreSQL superuser 'postgres'" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)

try {
  & $psql -h $PgHost -p $Port -U postgres -d postgres -tAc 'SELECT version();' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not sign in as postgres. Check the superuser password.' }

  # --- create role + database (safe to run more than once) ---
  $sql = @'
SELECT format('CREATE ROLE %I LOGIN', :'dbuser') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'dbuser')\gexec
ALTER ROLE :"dbuser" WITH LOGIN PASSWORD :'dbpw';
SELECT format('CREATE DATABASE %I OWNER %I', :'dbname', :'dbuser') WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'dbname')\gexec
'@
  $sqlFile = Join-Path $env:TEMP 'shopdesk-bootstrap.sql'
  [IO.File]::WriteAllText($sqlFile, $sql, (New-Object System.Text.UTF8Encoding($false)))
  & $psql -h $PgHost -p $Port -U postgres -d postgres -v ON_ERROR_STOP=1 -v dbuser="$DbUser" -v dbpw="$DbPassword" -v dbname="$DbName" -f $sqlFile
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the ShopDesk role or database.' }
  Remove-Item $sqlFile -Force -ErrorAction SilentlyContinue
} finally {
  Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
  $env:PGPASSWORD = $null
}

# --- verify the app role can connect ---
$env:PGPASSWORD = $DbPassword
& $psql -h $PgHost -p $Port -U $DbUser -d $DbName -tAc 'SELECT current_database() || '' / '' || current_user;'
if ($LASTEXITCODE -ne 0) { throw "The role '$DbUser' cannot open database '$DbName'." }
Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue

# --- write backend/.env (git-ignored) ---
$envFile = Join-Path $backend '.env'
if ((Test-Path $envFile) -and -not $Force) {
  Copy-Item $envFile "$envFile.bak" -Force
  Write-Host 'Existing backend/.env backed up to backend/.env.bak and replaced.' -ForegroundColor Yellow
}
$databaseUrl = "postgresql+psycopg://${DbUser}:${DbPassword}@${PgHost}:${Port}/${DbName}"
$envText = @"
DATABASE_URL=$databaseUrl
ENVIRONMENT=development
SECRET_KEY=local-postgres-development-secret-change-before-deployment
SEED_ADMIN_PASSWORD=Admin123!
SEED_MANAGER_PASSWORD=ChangeMe123!
SEED_CASHIER_PASSWORD=Cashier123!
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
"@
[IO.File]::WriteAllText($envFile, $envText, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Wrote $envFile" -ForegroundColor Green

# --- apply migrations ---
$python = Join-Path $backend '.venv\Scripts\python.exe'
if (Test-Path $python) {
  Push-Location $backend
  try {
    $env:DATABASE_URL = $databaseUrl
    & $python -m alembic upgrade head
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Alembic reported an error. Fix it and re-run: the API no longer creates tables on startup.' }
  } finally {
    Pop-Location
  }
} else {
  Write-Warning 'backend\.venv was not found. Run .\setup-windows.ps1 first.'
}

Write-Host ''
Write-Host 'Local PostgreSQL is ready.' -ForegroundColor Green
Write-Host "  Database : $DbName"
Write-Host "  User     : $DbUser"
Write-Host "  Host     : ${PgHost}:${Port}"
Write-Host '  Config   : backend\.env (already loaded by the API)'
Write-Host ''
Write-Host 'Start the API:' -ForegroundColor Cyan
Write-Host '  cd backend; .\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8020'
Write-Host 'Open pgAdmin 4 to browse the shopdesk database; the schema is created on first API start.'
