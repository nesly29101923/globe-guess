/// <reference types="react-native" />
import { ads, setAdsProvider, setFakeFill, type AdsProvider } from '../ads';
import { setAnalyticsProvider } from '../analytics';

const events: string[] = [];
beforeEach(() => {
  events.length = 0;
  setAnalyticsProvider({ log: (name, params) => events.push(`${name}:${params?.type}`), setUserProperty: () => {} });
});

/** A provider whose interstitial shows, or fails to. */
const provider = (shows: boolean): AdsProvider => ({
  init: async () => {},
  rewardedReady: () => false,
  showRewarded: async () => false,
  interstitialReady: () => shows,
  showInterstitial: async (_p, onStart) => {
    if (shows) onStart();
    return shows;
  },
});

describe('interstitials', () => {
  // first: uses the built-in fake, before a provider replaces it
  test('the fake is ready only while it has fill, and counts as shown', async () => {
    setFakeFill(false);
    expect(ads.interstitialReady()).toBe(false);
    setFakeFill(true);
    expect(ads.interstitialReady()).toBe(true);
    await ads.interstitial('between_rounds');
    expect(events).toEqual(['ad_started:interstitial', 'ad_completed:interstitial']);
  });
  test('a shown ad logs started and completed', async () => {
    setAdsProvider(provider(true));
    expect(ads.interstitialReady()).toBe(true);
    await ads.interstitial('between_rounds');
    expect(events).toEqual(['ad_started:interstitial', 'ad_completed:interstitial']);
  });
  test('an ad that does not show logs nothing', async () => {
    setAdsProvider(provider(false));
    expect(ads.interstitialReady()).toBe(false);
    await ads.interstitial('between_rounds');
    expect(events).toEqual([]);
  });
});
