// Real SDKs behind the service interfaces. Installed only when keys exist (src/config/keys.ts).
import { AppState, Platform } from 'react-native';
import { getAnalytics, logEvent, setUserProperty } from '@react-native-firebase/analytics';
import AppLovinMAX, { ConsentFlowUserGeography, InterstitialAd, RewardedAd, type AdInfo, type Configuration } from 'react-native-applovin-max';
import {
  ErrorCode,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  getReceiptDataIOS,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  type Purchase,
  type PurchaseAndroid,
  type PurchaseIOS,
  type ExpoPurchaseError,
  type PurchaseError,
} from 'expo-iap';
import { createMMKV } from 'react-native-mmkv';
import { getTrackingPermissionsAsync, PermissionStatus } from 'expo-tracking-transparency';
import Tenjin from 'react-native-tenjin';
import { tcfGdprApplies } from '../../modules/consent-record';
import { PRODUCTS } from '../config/cosmetics';
import { KEYS } from '../config/keys';
import { restoreAudioSession } from '../feedback/sfx';
import { grantProduct } from '../logic/economy';
import { useGame } from '../store/store';
import { setAdsProvider, type AdsProvider, type Placement } from './ads';
import { purchaseKey, shouldReport, tenjinImpression, whenReady } from './attribution';
import { analytics, setAnalyticsProvider, type AnalyticsProvider, type EventName, type Params } from './analytics';
import { setPurchasesProvider, type PurchaseResult, type PurchasesProvider } from './purchases';

const ios = Platform.OS === 'ios';

let maxConfig: Configuration | null = null;

let tenjinStarted = false;
const tenjin = whenReady(); // purchases and ad revenue wait here until connect() has run
/** Tenjin install attribution, once per app launch. optInOutUsingCMP only where the consent form left an IAB TCF
 *  record saying GDPR applies; everyone else stays opted in. */
function startTenjin() {
  const key = ios ? KEYS.tenjin.ios : KEYS.tenjin.android;
  if (tenjinStarted || !key) return;
  tenjinStarted = true;
  try {
    Tenjin.initialize(key);
    if (tcfGdprApplies() === 1) Tenjin.optInOutUsingCMP();
    if (!ios) Tenjin.setAppStore('googleplay');
    Tenjin.connect();
    tenjin.open();
  } catch {
    /* no Tenjin native module in this build: attribution stays off */
  }
}

/** At every app open, before the menu and the ads SDK. Held back only until MAX's consent flow has run when that
 *  flow still has a question to ask: Google's consent form for a European player with no TCF record yet, or the
 *  iOS tracking prompt not answered yet. MAX's start then calls startTenjin(). */
export async function startAttribution(consentRegion: boolean) {
  if (consentRegion && tcfGdprApplies() === -1) return;
  if (ios) {
    try {
      if ((await getTrackingPermissionsAsync()).status === PermissionStatus.UNDETERMINED) return;
    } catch {
      /* no tracking module: start now */
    }
  }
  startTenjin();
}

/** Ad revenue per impression: to Tenjin, and as Firebase's standard ad_impression event. */
function logRevenue(format: 'Rewarded' | 'Interstitial', info: AdInfo) {
  tenjin.send(() => Tenjin.eventAdImpressionAppLovin(tenjinImpression(info, maxConfig?.countryCode)));
  analytics.log('ad_impression', {
    ad_platform: 'AppLovin',
    ad_source: info.networkName,
    ad_format: format,
    ad_unit_name: info.adUnitId,
    value: info.revenue,
    currency: 'USD',
  });
}

/** Reload after a failed load with backoff (2 s … 64 s), the way AppLovin recommends. */
function retryLater(attempt: number, load: () => void) {
  setTimeout(load, Math.pow(2, Math.min(6, attempt)) * 1000);
}

class MaxProvider implements AdsProvider {
  private rewardedLoaded = false;
  private interstitialLoaded = false;
  private rewardedRetry = 0;
  private interstitialRetry = 0;
  private started: Promise<void> | null = null;
  // listeners are registered once; the open ad's show call sets its close callback here
  private onRewardedClose: (() => void) | null = null;
  private onInterstitialStart: (() => void) | null = null;
  private onInterstitialClose: ((shown: boolean) => void) | null = null;
  private earned = false;
  constructor(private rewardedId: string, private interstitialId: string) {}

  init(_opts: { personalised: boolean }) {
    // MAX's Terms & Privacy Policy flow asks for consent where it is needed (Google UMP in the EEA/UK, the ATT prompt
    // on iOS) during initialize; consent.ts starts it at app launch.
    if (!this.started) this.started = this.start();
    return this.started;
  }

  private async start() {
    AppLovinMAX.setTermsAndPrivacyPolicyFlowEnabled(true);
    AppLovinMAX.setPrivacyPolicyUrl(KEYS.privacyPolicyUrl);
    try {
      maxConfig = await AppLovinMAX.initialize(KEYS.max.sdkKey);
    } catch {
      this.started = null; // try again on the next init
      startTenjin(); // if startAttribution held it back; attribution does not depend on ads
      return;
    }
    startTenjin(); // if startAttribution held it back for MAX's consent flow: now the UMP choice and ATT answer exist

    RewardedAd.addAdLoadedEventListener(() => {
      this.rewardedLoaded = true;
      this.rewardedRetry = 0;
    });
    RewardedAd.addAdLoadFailedEventListener(() => {
      this.rewardedLoaded = false;
      retryLater(++this.rewardedRetry, () => RewardedAd.loadAd(this.rewardedId));
    });
    RewardedAd.addAdReceivedRewardEventListener(() => (this.earned = true));
    RewardedAd.addAdHiddenEventListener(() => this.onRewardedClose?.());
    RewardedAd.addAdFailedToDisplayEventListener(() => this.onRewardedClose?.());
    RewardedAd.addAdRevenuePaidListener((info: AdInfo) => logRevenue('Rewarded', info));

    InterstitialAd.addAdLoadedEventListener(() => {
      this.interstitialLoaded = true;
      this.interstitialRetry = 0;
    });
    InterstitialAd.addAdLoadFailedEventListener(() => {
      this.interstitialLoaded = false;
      retryLater(++this.interstitialRetry, () => InterstitialAd.loadAd(this.interstitialId));
    });
    InterstitialAd.addAdDisplayedEventListener(() => this.onInterstitialStart?.());
    InterstitialAd.addAdHiddenEventListener(() => this.onInterstitialClose?.(true));
    InterstitialAd.addAdFailedToDisplayEventListener(() => this.onInterstitialClose?.(false));
    InterstitialAd.addAdRevenuePaidListener((info: AdInfo) => logRevenue('Interstitial', info));

    RewardedAd.loadAd(this.rewardedId);
    InterstitialAd.loadAd(this.interstitialId);
  }

  rewardedReady() {
    return this.rewardedLoaded;
  }
  showRewarded(p: Placement) {
    return new Promise<boolean>((resolve) => {
      if (!this.rewardedLoaded) return resolve(false);
      this.earned = false;
      this.onRewardedClose = () => {
        this.onRewardedClose = null;
        this.rewardedLoaded = false;
        RewardedAd.loadAd(this.rewardedId);
        // The ads SDK switches the audio session for video ads; put ours back so the player's music keeps mixing.
        void restoreAudioSession();
        resolve(this.earned);
      };
      RewardedAd.showAd(this.rewardedId, p);
    });
  }
  interstitialReady() {
    return this.interstitialLoaded;
  }
  showInterstitial(p: Placement, onStart: () => void) {
    return new Promise<boolean>((resolve) => {
      if (!this.interstitialLoaded) return resolve(false);
      this.onInterstitialStart = onStart;
      this.onInterstitialClose = (shown) => {
        this.onInterstitialStart = null;
        this.onInterstitialClose = null;
        this.interstitialLoaded = false;
        InterstitialAd.loadAd(this.interstitialId);
        void restoreAudioSession();
        resolve(shown);
      };
      InterstitialAd.showAd(this.interstitialId, p);
    });
  }
}

/** GA4 takes numbers and strings only: booleans become 1/0, empty values are dropped. */
function gaParams(params?: Params) {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === null || v === undefined) continue;
    out[k] = typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'string' ? v.slice(0, 100) : v;
  }
  return out;
}

class FirebaseAnalyticsProvider implements AnalyticsProvider {
  private fa = getAnalytics();
  log(name: EventName, params?: Params) {
    const p = gaParams(params);
    void logEvent(this.fa, name, p);
    // GA4's standard names next to the game's own, so the built-in reports fill in
    if (name === 'round_start') void logEvent(this.fa, 'level_start', { level_name: String(params?.level ?? params?.mode ?? '') });
    if (name === 'round_end') {
      void logEvent(this.fa, 'level_end', { level_name: String(params?.level ?? params?.mode ?? ''), success: Number(params?.stars ?? 0) > 0 ? 1 : 0 });
    }
    if (name === 'tutorial_round_end') void logEvent(this.fa, 'tutorial_complete', {});
  }
  setUserProperty(name: string, value: string) {
    void setUserProperty(this.fa, name, value);
  }
}

const isConsumable = (productId: string) => PRODUCTS.find((p) => p.id === productId)?.kind !== 'remove_ads';

const GRANTED = 'granted_purchases';
let grantedStore: ReturnType<typeof createMMKV> | null = null;
/** True the first time a purchase is seen: its item is given once, however often the store delivers it. */
function claimGrant(purchase: Purchase): boolean {
  const key = purchaseKey(purchase, ios);
  if (!key) return true;
  grantedStore ??= createMMKV({ id: 'purchases' });
  const granted = (grantedStore.getString(GRANTED) ?? '').split('\n').filter(Boolean);
  if (granted.includes(key)) return false;
  grantedStore.set(GRANTED, [...granted, key].slice(-100).join('\n'));
  return true;
}

const REPORTED = 'reported_purchases';
let reportedStore: ReturnType<typeof createMMKV> | null = null;
/** Remembers which purchases Tenjin was told about: the stores deliver an unfinished one again. False = already told,
 *  or not one to tell. Marked before sending, so a purchase can be missed but never counted twice. */
function claimReport(purchase: Purchase): boolean {
  reportedStore ??= createMMKV({ id: 'attribution' });
  const reported = (reportedStore.getString(REPORTED) ?? '').split('\n').filter(Boolean);
  if (!shouldReport(purchase, ios, reported, Date.now())) return false;
  reportedStore.set(REPORTED, [...reported, purchaseKey(purchase, ios)!].slice(-100).join('\n'));
  return true;
}

/** Apple's receipt, which StoreKit may write a moment after the purchase. Never asks for the Apple password (so no
 *  requestReceiptRefreshIOS). '' when it does not come within about 2 s. */
async function appReceipt(): Promise<string> {
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((r) => setTimeout(r, 600));
    const receipt = await Promise.race([
      getReceiptDataIOS().catch(() => ''),
      new Promise<string>((r) => setTimeout(() => r(''), 600)),
    ]);
    if (receipt) return receipt;
  }
  return '';
}

/** Google Play Billing and StoreKit directly (expo-iap). Same product IDs on both stores (src/config/cosmetics.ts). */
class StorePurchases implements PurchasesProvider {
  private ready: Promise<boolean> | null = null;
  private pending = new Map<string, (r: PurchaseResult) => void>();

  init() {
    return this.connected().then(() => {});
  }

  private connected() {
    if (!this.ready) this.ready = this.connect();
    return this.ready;
  }

  private async connect() {
    try {
      await initConnection();
    } catch {
      this.ready = null; // store not reachable now: try again on the next call
      return false;
    }
    purchaseUpdatedListener((purchase: Purchase) => this.receive(purchase));
    purchaseErrorListener((error: ExpoPurchaseError) => {
      const cancelled = error.code === ErrorCode.UserCancelled;
      const ids = error.productId ? [error.productId] : [...this.pending.keys()];
      for (const id of ids) {
        this.pending.get(id)?.({ ok: false, productId: id, cancelled });
        this.pending.delete(id);
      }
    });
    if (!ios) {
      void this.recover();
      AppState.addEventListener('change', (state) => {
        if (state === 'active') void this.recover();
      });
    }
    return true;
  }

  private receive(purchase: Purchase) {
    const resolve = this.pending.get(purchase.productId);
    this.pending.delete(purchase.productId);
    if (purchase.purchaseState === 'pending') {
      // not paid yet (cash at a shop, a slow bank): nothing is given or finished until the store says it is paid
      resolve?.({ ok: false, productId: purchase.productId, pending: true });
      return;
    }
    const first = claimGrant(purchase);
    if (resolve) {
      // the shop grants from buy()'s result; Remove Ads may come back as already owned, and giving it again is harmless
      resolve({ ok: first || !isConsumable(purchase.productId), productId: purchase.productId });
    } else if (first) {
      // a purchase that was paid while the game was closed (or interrupted): grant it now, then finish it
      useGame.getState().update((s) => grantProduct(s, purchase.productId, useGame.getState().now()));
    }
    setTimeout(() => void this.finish(purchase), 0);
  }

  /** Google Play does not deliver a purchase again by itself when its payment came through while the game was closed:
   *  look for paid ones that were never finished (Google refunds those after three days). */
  private async recover() {
    try {
      for (const p of (await getAvailablePurchases()) ?? []) {
        if (p.purchaseState === 'purchased' && (p as PurchaseAndroid).isAcknowledgedAndroid === false) this.receive(p);
      }
    } catch {
      /* the next app open looks again */
    }
  }

  /** Tells Tenjin about a paid purchase, once, with what it needs to check it with the store. */
  private async report(purchase: Purchase, receipt: string) {
    const { productId } = purchase;
    const sold = await this.priceOf(productId);
    if (!sold) return;
    if (ios) {
      const { transactionId } = purchase as PurchaseIOS;
      if (receipt) tenjin.send(() => Tenjin.transactionWithReceipt(productId, sold.currency, 1, sold.price, transactionId, receipt));
      return;
    }
    const { dataAndroid, signatureAndroid } = purchase as PurchaseAndroid;
    if (dataAndroid && signatureAndroid) {
      tenjin.send(() => Tenjin.transactionWithDataSignature(productId, sold.currency, 1, sold.price, dataAndroid, signatureAndroid));
    }
  }

  /** What the store charges this player, in their currency; the dollar price when the store does not answer. */
  private async priceOf(productId: string): Promise<{ price: number; currency: string } | null> {
    try {
      const p = (await fetchProducts({ skus: [productId], type: 'in-app' }))?.find((x) => x.id === productId);
      if (p?.price && p.currency) return { price: p.price, currency: p.currency };
    } catch {
      /* the dollar price below */
    }
    const usd = PRODUCTS.find((p) => p.id === productId)?.usd;
    return usd ? { price: usd, currency: 'USD' } : null;
  }

  private async finish(purchase: Purchase) {
    try {
      if (claimReport(purchase)) {
        // Apple drops coin packs from the receipt once they are finished: read it first
        const receipt = ios ? await appReceipt() : '';
        void this.report(purchase, receipt).catch(() => {});
      }
    } catch {
      /* attribution never holds up a purchase */
    }
    try {
      await finishTransaction({ purchase, isConsumable: isConsumable(purchase.productId) });
    } catch {
      /* the store redelivers unfinished purchases on the next start */
    }
  }

  async products() {
    const fallback = PRODUCTS.map((p) => ({ ...p, localizedPrice: p.price }));
    if (!(await this.connected())) return fallback;
    try {
      const store = (await fetchProducts({ skus: PRODUCTS.map((p) => p.id), type: 'in-app' })) ?? [];
      return PRODUCTS.map((p) => ({ ...p, localizedPrice: store.find((s) => s.id === p.id)?.displayPrice ?? p.price }));
    } catch {
      return fallback;
    }
  }

  async buy(productId: string): Promise<PurchaseResult> {
    if (!(await this.connected())) return { ok: false, productId };
    if (this.pending.has(productId)) return { ok: false, productId };
    return new Promise<PurchaseResult>((resolve) => {
      this.pending.set(productId, resolve);
      requestPurchase({ request: { apple: { sku: productId }, google: { skus: [productId] } }, type: 'in-app' }).catch(
        (e: Partial<PurchaseError>) => {
          if (!this.pending.has(productId)) return;
          this.pending.delete(productId);
          resolve({ ok: false, productId, cancelled: e?.code === ErrorCode.UserCancelled });
        },
      );
    });
  }

  async restore() {
    if (!(await this.connected())) return [];
    try {
      const owned = (await getAvailablePurchases()) ?? [];
      return [...new Set(owned.map((p) => p.productId))].filter((id) => id === 'remove_ads');
    } catch {
      return [];
    }
  }
}

let realAds = false;

export function installRealProviders() {
  // Firebase reads google-services.json / GoogleService-Info.plist from the native build
  try {
    setAnalyticsProvider(new FirebaseAnalyticsProvider());
  } catch {
    /* no Firebase config in this build: the fake stays */
  }
  const m = KEYS.max;
  const rewardedId = ios ? m.rewardedIos : m.rewardedAndroid;
  const interstitialId = ios ? m.interstitialIos : m.interstitialAndroid;
  if (m.sdkKey && rewardedId && interstitialId) {
    setAdsProvider(new MaxProvider(rewardedId, interstitialId));
    realAds = true;
  }
  setPurchasesProvider(new StorePurchases());
}

/** True when MAX serves the ads: its own consent flow replaces the in-game sheet. */
export function hasRealAds() {
  return realAds;
}

/** Settings > Privacy choices: Google's consent form again for players in consent regions. Returns false when the
 *  SDK has nothing to show (the caller then shows the in-game sheet). */
export async function showPrivacyChoices(): Promise<boolean> {
  if (!realAds || maxConfig?.consentFlowUserGeography !== ConsentFlowUserGeography.GDPR) return false;
  try {
    return (await AppLovinMAX.showCmpForExistingUser()) === null;
  } catch {
    return false;
  }
}
