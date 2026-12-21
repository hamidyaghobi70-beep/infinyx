# RINOVYX Windows Local Runtime — Quick Start

## What this package is

This archive contains the actual RINOVYX application source and its local runtime configuration. It is not a native Windows installer and it is not a mock/demo website. It runs the real application in isolated Docker containers and opens it in your browser.

## Requirements

- Windows 10/11 x64
- Docker Desktop with the WSL 2 backend
- Docker Desktop running in Linux-container mode
- Internet access for the first image build/pull
- At least 8 GB RAM recommended for Docker Desktop

No Node.js installation on Windows is required for the containerized runtime.

## Start

1. Extract the archive to a normal folder, for example `C:\\RINOVYX`.
2. Start Docker Desktop and wait until its engine is running.
3. Double-click `Start-Rinovyx.cmd`.
4. On first start, Windows may ask to trust the generated local HTTPS certificate in the current Windows user account. This trust is local to this runtime.
5. Wait for the health check. The browser opens at [https://app.localhost:18444](https://app.localhost:18444).
6. The generated synthetic owner sign-in credentials are written to `.local-runtime\\LOCAL-ACCESS.txt`. Keep that file private; these credentials are only for this local environment.

The first startup can take several minutes while Docker downloads and builds images and PostgreSQL migrations run.

## Stop and preserve data

Double-click `Stop-Rinovyx.cmd`. Containers stop; the local PostgreSQL, Keycloak and audit volumes are preserved.

## Reset local data

Double-click `Reset-Rinovyx.cmd` and type the exact confirmation phrase when prompted. This removes only the dedicated `rinovyx-local` Compose containers, volumes, generated secrets and the local certificate trust recorded by this runtime. It is destructive to this local test data.

## Isolation and limitations

- The application listens through loopback-only ports. PostgreSQL is not published to the host or LAN.
- This runtime does not connect to Neon, Render, production systems, real bank accounts or payment services.
- It uses synthetic local identity and tenant data. Do not enter real customer or financial information.
- No live payment, deposit verification, refund, settlement or bank reconciliation is enabled.
- CI success is not a substitute for acceptance testing on your own Windows computer. Report any error with the exact command and sanitized log; do not share `.local-runtime\\.env`, passwords, certificates or private keys.
- The application is still under development and is not approved for production use.
