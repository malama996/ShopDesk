$ErrorActionPreference = 'Stop'
$backend = Join-Path $PSScriptRoot 'backend'
$frontend = Join-Path $PSScriptRoot 'frontend'
Write-Host 'Checking ShopDesk requirements…' -ForegroundColor Yellow
& "$PSScriptRoot\setup-windows.ps1"
$env:SECRET_KEY = 'local-development-only-change-before-deployment'
$env:SEED_ADMIN_PASSWORD = 'Admin123!'
$env:SEED_MANAGER_PASSWORD = 'ChangeMe123!'

# The API no longer creates tables on startup: the schema comes from Alembic.
Write-Host 'Applying database migrations…' -ForegroundColor Yellow
Push-Location $backend
& .\.venv\Scripts\python.exe -m alembic upgrade head
if ($LASTEXITCODE -ne 0) {
    Write-Warning 'Migrations failed. If backend\shopdesk.db was created by an older version of ShopDesk, delete that file and run start-windows.ps1 again - it only holds demo data.'
}
Pop-Location
Start-Process powershell -ArgumentList '-NoExit','-Command',"Set-Location '$backend'; `$env:SECRET_KEY='$env:SECRET_KEY'; `$env:SEED_ADMIN_PASSWORD='$env:SEED_ADMIN_PASSWORD'; `$env:SEED_MANAGER_PASSWORD='$env:SEED_MANAGER_PASSWORD'; `$env:SEED_CASHIER_PASSWORD='Cashier123!'; & .\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8020"
Start-Process powershell -ArgumentList '-NoExit','-Command',"Set-Location '$frontend'; `$env:VITE_API_URL='http://localhost:8020/api/v1'; npm run dev"
Start-Sleep -Seconds 2
Start-Process 'http://localhost:5173'
