# RINOVYX iPhone and iPad Web App Compatibility

## Product direction
- iPhone and iPad are first-class client targets for RINOVYX.
- The initial iOS delivery path is the responsive web application installed from Safari using **Add to Home Screen** (PWA-style web app), not a separate native iOS binary.
- Android remains supported through its existing installable web experience and Android app work. Windows and macOS use the same responsive web application.
- A native iOS App Store application is a separate future deliverable and is not implied by this compatibility work.

## Current implementation
- The private demo is served at `/demo` and is protected by the existing private-demo session gate.
- `public/demo.html` declares a web manifest, iOS standalone-web-app metadata, a safe-area-aware viewport, and an iOS-specific installation helper.
- On iPhone/iPad, the helper displays manual Safari instructions: Share → Add to Home Screen → Add. It detects iPadOS desktop-mode devices and suppresses the prompt when already running as a standalone web app.
- On browsers supporting `beforeinstallprompt`, the existing browser-native install prompt remains available.
- The scoped service worker caches only the manifest and icon shell assets. It deliberately does not cache the authenticated `/demo` HTML or provide an offline authentication bypass.
- The demo content remains local-only sample data. This work does not connect real seller data, enable checkout, or change authentication.

## iOS acceptance checks before pilot
- Verify installation and launch from the Home Screen on a physical iPhone and iPad using supported Safari versions.
- Verify standalone display, status-bar appearance, portrait/landscape layout, safe-area insets, keyboard behavior, image selection, and session expiry/logout.
- A dedicated 180×180 PNG Apple touch icon is served at `/demo-apple-touch-icon.png`, referenced by the HTML `apple-touch-icon` link and the web manifest, and protected by the private-demo session. Automated tests verify its PNG signature, content type, manifest declaration, service-worker shell inclusion and unauthenticated redirect. Physical-device verification of the actual Home Screen icon remains outstanding.
- Verify upload flows, camera/photo-library permissions, deep links, push-notification requirements, and session behavior independently; do not assume Android behavior carries over to iOS.
- Run authenticated browser/API security tests and verify tenant isolation before connecting real business data.

## Security and release boundary
- The iOS installation helper does not relax the private-demo session, cache authenticated HTML, or grant access to APIs.
- The public storefront remains read-only and public checkout remains fail-closed.
- No App Store submission, public deployment, production migration, or release is performed by this source change.
- Physical-device validation remains outstanding; passing desktop CI does not establish iOS device compatibility.
