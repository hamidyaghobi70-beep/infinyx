# Android build pipeline

The debug APK is built by `.github/workflows/android-apk.yml` on pushes to `feature/android-store-app-v0.1`. The APK is published as a 14-day GitHub Actions artifact after a successful build. A successful workflow run is required before distributing an APK.
