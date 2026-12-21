import { requireOptionalNativeModule } from "expo";

type ConsentRecordModule = { gdprApplies(): number };
// Optional so tests and builds without the native module keep working.
const native = requireOptionalNativeModule<ConsentRecordModule>("ConsentRecord");

/** IAB TCF IABTCF_gdprApplies on this device: 1 GDPR applies, 0 it does not, -1 no record yet. */
export function tcfGdprApplies(): number {
  try {
    return native?.gdprApplies() ?? -1;
  } catch {
    return -1;
  }
}
