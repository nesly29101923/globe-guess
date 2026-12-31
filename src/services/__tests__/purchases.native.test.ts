// The real purchase code on Android, with the store and the other SDKs faked.
type P = Record<string, unknown>;
const mockStore = { owned: [] as P[], update: (_: P) => {}, finished: [] as string[], onActive: () => {} };
const mockGranted: string[] = [];
const mockDisk = new Map<string, string>();

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { addEventListener: (_: string, f: (s: string) => void) => { mockStore.onActive = () => f('active'); } },
}), { virtual: true });
jest.mock('@react-native-firebase/analytics', () => ({ getAnalytics: () => ({}), logEvent: async () => {}, setUserProperty: async () => {} }));
jest.mock('react-native-applovin-max', () => ({ __esModule: true, default: {}, ConsentFlowUserGeography: {}, InterstitialAd: {}, RewardedAd: {} }));
jest.mock('expo-iap', () => ({
  ErrorCode: { UserCancelled: 'user-cancelled' },
  initConnection: async () => true,
  fetchProducts: async () => [{ id: 'coins_s', price: 1.99, currency: 'USD', displayPrice: '$1.99' }],
  finishTransaction: async ({ purchase }: { purchase: P }) => { mockStore.finished.push(String(purchase.purchaseToken)); mockStore.owned = mockStore.owned.filter((p) => p !== purchase); },
  getAvailablePurchases: async () => mockStore.owned,
  getReceiptDataIOS: async () => '',
  purchaseErrorListener: () => {},
  purchaseUpdatedListener: (f: (p: P) => void) => { mockStore.update = f; },
  requestPurchase: async () => null,
}));
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: (k: string) => mockDisk.get(k), set: (k: string, v: string) => mockDisk.set(k, v) }) }));
jest.mock('expo-tracking-transparency', () => ({ getTrackingPermissionsAsync: async () => ({}), PermissionStatus: {} }));
jest.mock('react-native-tenjin', () => ({ __esModule: true, default: {} }));
jest.mock('../../../modules/consent-record', () => ({ tcfGdprApplies: () => 0 }));
jest.mock('../../feedback/sfx', () => ({ restoreAudioSession: async () => {} }));
jest.mock('../../logic/economy', () => ({ grantProduct: (_s: unknown, id: string) => mockGranted.push(id) }));
jest.mock('../../store/store', () => ({ useGame: { getState: () => ({ now: () => 0, update: (f: (s: object) => void) => f({}) }) } }));

import { installRealProviders } from '../real.native';
import { purchases } from '../purchases';

const settle = () => new Promise((r) => setTimeout(r, 20));
const coins = (purchaseState: string, purchaseToken = 'tok1'): P => ({ productId: 'coins_s', purchaseState, purchaseToken, transactionDate: Date.now(), isAcknowledgedAndroid: false });
/** What the shop screen does: gives the item when buy() says ok. */
const buyInShop = async () => { const r = await purchases.buy('coins_s'); if (r.ok) mockGranted.push('coins_s'); return r; };

beforeEach(async () => {
  mockStore.owned = []; mockStore.finished = []; mockGranted.length = 0; mockDisk.clear();
  installRealProviders();
  await purchases.init();
  await settle();
});

test('a paid purchase gives the item once and is finished', async () => {
  const r = buyInShop();
  await settle();
  mockStore.update(coins('purchased'));
  expect((await r).ok).toBe(true);
  await settle();
  expect(mockGranted).toEqual(['coins_s']);
  expect(mockStore.finished).toContain('tok1');
});
test('a pending payment gives nothing until it is paid, then the item once', async () => {
  const r = buyInShop();
  await settle();
  mockStore.update(coins('pending'));
  const result = await r;
  await settle();
  expect(mockGranted).toEqual([]);
  expect(result.ok).toBe(false);
  expect(mockStore.finished).toEqual([]);
  mockStore.update(coins('purchased'));
  await settle();
  expect(mockGranted).toEqual(['coins_s']);
  expect(mockStore.finished).toEqual(['tok1']);
});
test('a payment that came through while the game was closed is found on the next open or return', async () => {
  const p = coins('purchased', 'tok2');
  mockStore.owned = [p, coins('pending', 'tok3')];
  mockStore.onActive();
  await settle();
  mockStore.update(p); // the store's own delivery on top
  await settle();
  expect(mockGranted).toEqual(['coins_s']);
  expect(mockStore.finished).toContain('tok2');
  expect(mockStore.finished).not.toContain('tok3');
});
