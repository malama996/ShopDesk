$ErrorActionPreference = 'Stop'
Write-Host 'ShopDesk setup' -ForegroundColor Green
if (-not (Get-Command py -ErrorAction SilentlyContinue)) { throw 'Python launcher not found. Install Python 3.13 first.' }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'Node.js/npm not found. Install Node.js 20+ first.' }

$pythonArgs = $null
foreach ($version in @('3.13', '3.12', '3.11')) {
    & py "-$version" --version *> $null
    if ($LASTEXITCODE -eq 0) {
        $pythonArgs = @("-$version")
        break
    }
}
if (-not $pythonArgs) {
    throw 'A supported Python 3.11, 3.12 or 3.13 interpreter is required.'
}

Push-Location "$PSScriptRoot\backend"
if (Test-Path '.venv\pyvenv.cfg') {
    $venvConfig = Get-Content '.venv\pyvenv.cfg' -Raw
    if ($venvConfig -notmatch 'version\s*=\s*3\.(11|12|13)\.') {
        Remove-Item '.venv' -Recurse -Force
    }
}
if (-not (Test-Path '.venv')) { & py @pythonArgs -m venv .venv }
& .\.venv\Scripts\python.exe -m pip install --upgrade pip
& .\.venv\Scripts\python.exe -m pip install -r requirements.txt
Pop-Location
Push-Location "$PSScriptRoot\frontend"
npm install
Pop-Location
Write-Host 'Setup complete. Run .\start-windows.ps1 to start ShopDesk.' -ForegroundColor Green
