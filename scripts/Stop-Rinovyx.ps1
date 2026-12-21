[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$RuntimeRoot = Join-Path $RepoRoot ".local-runtime"
$EnvFile = Join-Path $RuntimeRoot ".env"
$ExampleEnv = Join-Path $RepoRoot "scripts/local-runtime/compose.env.example"
$ComposeFile = Join-Path $RepoRoot "compose.rinovyx-local.yml"
$ComposeEnv = if (Test-Path $EnvFile) { $EnvFile } else { $ExampleEnv }

if (-not (Test-Path $RuntimeRoot)) {
    Write-Host "No generated RINOVYX local runtime state was found."
    exit 0
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker CLI is unavailable; start Docker Desktop before stopping the local runtime."
}
& docker compose --env-file $ComposeEnv -f $ComposeFile -p rinovyx-local down
if ($LASTEXITCODE -ne 0) { throw "Unable to stop the RINOVYX local Compose project." }
Write-Host "RINOVYX local services stopped. Local database and audit volumes were preserved."
