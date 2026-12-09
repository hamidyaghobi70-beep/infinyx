import type { MalwareScanner } from "../security/clamav-instream-scanner.js";
import type { PrivateMediaStore } from "./private-media-store.js";

export interface RinovyxMediaDependencies {
  readonly store: PrivateMediaStore;
  readonly scanner: MalwareScanner;
}
