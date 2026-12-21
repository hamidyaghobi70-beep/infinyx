[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$RuntimeRoot = Join-Path $RepoRoot ".local-runtime"
$EnvFile = Join-Path $RuntimeRoot ".env"
$ComposeFile = Join-Path $RepoRoot "compose.rinovyx-local.yml"

Write-Host "This removes only the rinovyx-local Compose containers, database/Keycloak/audit volumes, and generated local secrets."
Write-Host "It does not touch GitHub, Neon, Render, production, or any other Docker project."
$confirmation = Read-Host "Type RESET RINOVYX LOCAL DATA to continue"
if ($confirmation -cne "RESET RINOVYX LOCAL DATA") {
    Write-Host "Reset cancelled."
    exit 0
}

if (Test-Path $EnvFile) {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        throw "Docker is unavailable. Start Docker Desktop before resetting so the isolated local volumes can be removed safely."
    }
    & docker compose --env-file $EnvFile -f $ComposeFile -p rinovyx-local down --volumes --remove-orphans
    if ($LASTEXITCODE -ne 0) { throw "Docker Compose could not remove the isolated local project volumes." }
}

$thumbprintPath = Join-Path $RuntimeRoot "cert-thumbprint.txt"
if (Test-Path $thumbprintPath) {
    $thumbprint = (Get-Content $thumbprintPath -Raw).Trim()
    if ($thumbprint -match "^[A-Fa-f0-9]{40}$") {
        foreach ($store in @("Cert:\CurrentUser\Root", "Cert:\CurrentUser\My")) {
            Get-ChildItem $store | Where-Object { $_.Thumbprint -eq $thumbprint } |
                Remove-Item -Force -ErrorAction SilentlyContinue
        }
    }
}
if (Test-Path $RuntimeRoot) {
    Remove-Item -LiteralPath $RuntimeRoot -Recurse -Force
}
Write-Host "RINOVYX local runtime data and generated local certificate trust were removed."
