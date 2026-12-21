[CmdletBinding()]
param([switch]$NoBrowser)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$RuntimeRoot = Join-Path $RepoRoot ".local-runtime"
$CertRoot = Join-Path $RuntimeRoot "certs"
$RealmRoot = Join-Path $RuntimeRoot "realm"
$EnvFile = Join-Path $RuntimeRoot ".env"
$ComposeFile = Join-Path $RepoRoot "compose.rinovyx-local.yml"
$PfxPath = Join-Path $CertRoot "localhost.pfx"
$CerPath = Join-Path $CertRoot "localhost.cer"
$PemPath = Join-Path $CertRoot "localhost.pem"
$RealmPath = Join-Path $RealmRoot "rinovyx-local-realm.json"
$Origin = "https://app.localhost:18444"

function Write-Utf8NoBom([string]$Path, [string]$Content) {
    $encoding = [System.Text.UTF8Encoding]::new($false)
    [System.IO.File]::WriteAllText($Path, $Content, $encoding)
}

function New-RandomHex([int]$ByteCount) {
    $bytes = New-Object byte[] $ByteCount
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ([BitConverter]::ToString($bytes)).Replace("-", "").ToLowerInvariant()
}

function New-RandomBase64 {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [Convert]::ToBase64String($bytes)
}

function Invoke-Compose([string[]]$Arguments) {
    & docker compose --env-file $EnvFile -f $ComposeFile -p rinovyx-local @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Docker Compose failed. No production or cloud resources were changed."
    }
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker Desktop is not installed. Install Docker Desktop with the WSL 2 backend, start it, then run this script again. Nothing was installed automatically."
}
& docker compose version *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Compose v2 is required." }
& docker info *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Engine is not running. Start Docker Desktop and retry." }
$dockerOs = (& docker info --format '{{.OSType}}').Trim()
if ($dockerOs -ne "linux") { throw "Switch Docker Desktop to Linux containers, then run this script again." }

New-Item -ItemType Directory -Force -Path $CertRoot, $RealmRoot | Out-Null

if (-not (Test-Path $EnvFile)) {
    $existingFiles = @(Get-ChildItem -File -Force -Recurse $RuntimeRoot -ErrorAction SilentlyContinue)
    if ($existingFiles.Count -gt 0) {
        throw "A partial local runtime state exists. Run scripts/Reset-Rinovyx.ps1 after reviewing its local-data deletion prompt."
    }

    $postgresAdminPassword = New-RandomHex 32
    $appDbPassword = New-RandomHex 32
    $keycloakAdminPassword = New-RandomHex 32
    $ownerPassword = New-RandomHex 32
    $clientSecret = New-RandomHex 32
    $tlsPassword = New-RandomHex 24
    $userId = [guid]::NewGuid().ToString()
    $tenantId = [guid]::NewGuid().ToString()
    $ownerUsername = "rinovyx-owner"
    $adminUsername = "rinovyx-local-admin"

    $certificate = New-SelfSignedCertificate -DnsName @("app.localhost", "keycloak.localhost") -CertStoreLocation "Cert:\CurrentUser\My" -FriendlyName "RINOVYX Local Runtime" -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(2)
    $securePassword = ConvertTo-SecureString $tlsPassword -AsPlainText -Force
    Export-PfxCertificate -Cert $certificate -FilePath $PfxPath -Password $securePassword | Out-Null
    Export-Certificate -Cert $certificate -FilePath $CerPath | Out-Null
    $pemBody = [Convert]::ToBase64String($certificate.RawData, [Base64FormattingOptions]::InsertLineBreaks)
    Write-Utf8NoBom $PemPath ("-----BEGIN CERTIFICATE-----" + [Environment]::NewLine + $pemBody + [Environment]::NewLine + "-----END CERTIFICATE-----" + [Environment]::NewLine)
    Import-Certificate -FilePath $CerPath -CertStoreLocation "Cert:\CurrentUser\Root" | Out-Null
    Write-Utf8NoBom (Join-Path $RuntimeRoot "cert-thumbprint.txt") $certificate.Thumbprint

    $envLines = @(
        "POSTGRES_ADMIN_PASSWORD=$postgresAdminPassword",
        "RINOVYX_APP_DB_PASSWORD=$appDbPassword",
        "KEYCLOAK_ADMIN_USERNAME=$adminUsername",
        "KEYCLOAK_ADMIN_PASSWORD=$keycloakAdminPassword",
        "KEYCLOAK_REALM=rinovyx-local",
        "KEYCLOAK_CLIENT_ID=rinovyx-local-web",
        "KEYCLOAK_CLIENT_SECRET=$clientSecret",
        "KEYCLOAK_OWNER_USERNAME=$ownerUsername",
        "KEYCLOAK_OWNER_PASSWORD=$ownerPassword",
        "RINOVYX_LOCAL_USER_ID=$userId",
        "RINOVYX_LOCAL_TENANT_ID=$tenantId",
        'RINOVYX_LOCAL_TENANT_NAME="RINOVYX Local Demo Store"',
        "TLS_KEYSTORE_PASSWORD=$tlsPassword",
        "SESSION_ENCRYPTION_KEY_BASE64=$(New-RandomBase64)",
        "TRANSACTION_ENCRYPTION_KEY_BASE64=$(New-RandomBase64)",
        "RATE_LIMIT_HASH_KEY_BASE64=$(New-RandomBase64)",
        "RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY=$(New-RandomBase64)",
        "RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY=$(New-RandomBase64)"
    )
    Write-Utf8NoBom $EnvFile (($envLines -join [Environment]::NewLine) + [Environment]::NewLine)

    $realm = [ordered]@{
        realm = "rinovyx-local"
        enabled = $true
        sslRequired = "external"
        clients = @(
            [ordered]@{
                clientId = "rinovyx-local-web"
                name = "RINOVYX isolated local web client"
                enabled = $true
                protocol = "openid-connect"
                publicClient = $false
                bearerOnly = $false
                standardFlowEnabled = $true
                implicitFlowEnabled = $false
                directAccessGrantsEnabled = $false
                serviceAccountsEnabled = $false
                clientAuthenticatorType = "client-secret"
                secret = $clientSecret
                redirectUris = @("https://app.localhost:18444/auth/callback")
                webOrigins = @("https://app.localhost:18444")
                attributes = @{ "pkce.code.challenge.method" = "S256" }
            }
        )
        users = @(
            [ordered]@{
                id = $userId
                username = $ownerUsername
                firstName = "RINOVYX"
                lastName = "Local Owner"
                email = "owner@local.test"
                emailVerified = $true
                enabled = $true
                credentials = @(@{ type = "password"; value = $ownerPassword; temporary = $false })
            }
        )
    }
    Write-Utf8NoBom $RealmPath ((ConvertTo-Json -InputObject $realm -Depth 20) + [Environment]::NewLine)

    $accessText = @(
        "RINOVYX — Local synthetic account",
        "Application: $Origin",
        "Keycloak username: $ownerUsername",
        "Keycloak password: $ownerPassword",
        "",
        "These credentials belong only to the isolated local test environment.",
        "They are not production credentials and must not be reused."
    ) -join [Environment]::NewLine
    Write-Utf8NoBom (Join-Path $RuntimeRoot "LOCAL-ACCESS.txt") ($accessText + [Environment]::NewLine)
} else {
    foreach ($requiredPath in @($PfxPath, $CerPath, $PemPath, $RealmPath)) {
        if (-not (Test-Path $requiredPath)) {
            throw "Local runtime secrets exist but a required certificate/realm file is missing. Use Reset-Rinovyx.ps1 to recreate the isolated environment."
        }
    }
    $certificate = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($CerPath)
    $trusted = Get-ChildItem "Cert:\CurrentUser\Root" | Where-Object { $_.Thumbprint -eq $certificate.Thumbprint }
    if (-not $trusted) {
        Import-Certificate -FilePath $CerPath -CertStoreLocation "Cert:\CurrentUser\Root" | Out-Null
    }
}

Invoke-Compose @("up", "-d", "--build", "proxy")

$ready = $false
for ($attempt = 0; $attempt -lt 90; $attempt++) {
    try {
        $response = Invoke-WebRequest -Uri "$Origin/health" -UseBasicParsing -TimeoutSec 5
        if ($response.StatusCode -eq 200) { $ready = $true; break }
    } catch {
        Start-Sleep -Seconds 2
    }
}
if (-not $ready) {
    throw "RINOVYX did not become healthy within three minutes. The local services remain isolated; inspect them with scripts/Stop-Rinovyx.ps1 and Docker Desktop."
}

Write-Host ""
Write-Host "RINOVYX local runtime is healthy: $Origin"
Write-Host "Synthetic sign-in details: $RuntimeRoot\LOCAL-ACCESS.txt"
Write-Host "PostgreSQL and Keycloak are isolated in the rinovyx-local Docker network."
Write-Host "No live payment, bank transfer, Neon, Render, or production database is connected."
if (-not $NoBrowser) { Start-Process $Origin }
