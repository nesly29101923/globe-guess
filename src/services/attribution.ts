// What Tenjin is told about money: plain functions, no SDK in here (real.native.ts makes the calls).

/** The part of MAX's ad info Tenjin wants. */
export type PaidAd = {
  adUnitId: string;
  adFormat: string;
  networkName: string;
  networkPlacement?: string | null;
  placement?: string | null;
  creativeId?: string | null;
  revenue: number;
  revenuePrecision?: string | null;
};

/** One MAX impression in Tenjin's own field names. Its React Native package passes the object on untouched, and
 *  MAX's React Native names (networkName, adUnitId, no currency) are not the ones Tenjin's own SDKs send. */
export function tenjinImpression(ad: PaidAd, country?: string) {
  return {
    revenue: ad.revenue > 0 ? ad.revenue : 0, // MAX says -1 when it does not know
    ad_revenue_currency: 'USD',
    country: country ?? '',
    network_name: ad.networkName ?? '',
    ad_unit_id: ad.adUnitId,
    format: ad.adFormat,
    placement: ad.placement ?? '',
    network_placement: ad.networkPlacement ?? '',
    creative_id: ad.creativeId ?? '',
    revenue_precision: ad.revenuePrecision ?? '',
  };
}

/** The part of a store purchase that decides whether it is reported. */
export type StorePurchase = {
  productId: string;
  purchaseState: string;
  transactionDate: number;
  transactionId?: string | null;
  purchaseToken?: string | null;
  environmentIOS?: string | null;
  ownershipTypeIOS?: string | null;
};

const DAY = 86_400_000;
/** Stores redeliver an unfinished purchase within days. An older one is a restore or another phone's purchase. */
export const REPORT_WITHIN_DAYS = 7;

/** The same for every delivery of one purchase. Google's token, Apple's transaction id. */
export function purchaseKey(p: StorePurchase, ios: boolean): string | null {
  return (ios ? p.transactionId : p.purchaseToken) || null;
}

/** True for a paid, new purchase that was not reported yet. */
export function shouldReport(p: StorePurchase, ios: boolean, reported: readonly string[], now: number): boolean {
  const key = purchaseKey(p, ios);
  if (!key || reported.includes(key)) return false;
  if (p.purchaseState !== 'purchased') return false; // pending: Google delivers it again once it is paid
  if (now - p.transactionDate > REPORT_WITHIN_DAYS * DAY) return false;
  if (ios && p.environmentIOS && p.environmentIOS.toLowerCase() !== 'production') return false; // App Review, TestFlight
  if (ios && p.ownershipTypeIOS && /family/i.test(p.ownershipTypeIOS)) return false; // someone else paid
  return true;
}

/** Holds calls back until Tenjin has connected: events before connect() are lost. */
export function whenReady(limit = 50) {
  let ready = false;
  const waiting: (() => void)[] = [];
  const run = (call: () => void) => {
    try {
      call();
    } catch {
      /* attribution never breaks the game */
    }
  };
  return {
    open() {
      ready = true;
      waiting.splice(0).forEach(run);
    },
    send(call: () => void) {
      if (ready) run(call);
      else if (waiting.length < limit) waiting.push(call);
    },
  };
}
