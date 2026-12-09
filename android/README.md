# INFINYX Android Seller App — V0.1 foundation

Native Android app isolated under `android/`; existing Node/TypeScript server is not modified.

## Implemented in this foundation
- Persian RTL seller dashboard and dark/orange visual theme.
- Product create/list/delete with SharedPreferences persistence.
- Sample orders with local status transitions.
- Purchase & Sales Opportunities sample cards, labelled as demo data.
- Local deterministic seller assistant reading local product/order data.
- Finance explicitly marked sandbox; no money transfer or settlement.

## AI security boundary
The current assistant is local and deterministic. No cloud LLM provider is configured or called. Real customer-facing replies require a server-side AI gateway, store-scoped authorization, opt-in/settings, rate limits, audit logs and seller-approval controls. Never embed provider API keys in the APK.

## Build
Open this directory in Android Studio or run `gradle assembleDebug`. APK path: `app/build/outputs/apk/debug/app-debug.apk`.

## Not production-ready
This foundation uses local device storage and sample order/opportunity data. Backend sync, authentication, gallery image upload, live orders, payment verification and real AI integration are not implemented yet.
