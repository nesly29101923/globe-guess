import { purchaseKey, shouldReport, tenjinImpression, whenReady, type StorePurchase } from '../attribution';

const NOW = Date.UTC(2026, 11, 31);
const bought = (over: Partial<StorePurchase> = {}): StorePurchase => ({
  productId: 'coins_s', purchaseState: 'purchased', transactionDate: NOW - 1000, transactionId: 't1', purchaseToken: 'tok1', ...over,
});

describe('ad revenue for Tenjin', () => {
  const ad = { adUnitId: 'u1', adFormat: 'INTER', networkName: 'AppLovin', networkPlacement: 'np', placement: 'between_rounds', creativeId: null, revenue: 0.012, revenuePrecision: 'exact' };
  test("uses Tenjin's field names", () => {
    expect(tenjinImpression(ad, 'US')).toEqual({
      revenue: 0.012, ad_revenue_currency: 'USD', country: 'US', network_name: 'AppLovin', ad_unit_id: 'u1', format: 'INTER',
      placement: 'between_rounds', network_placement: 'np', creative_id: '', revenue_precision: 'exact',
    });
  });
  test('unknown revenue is 0, never negative', () => {
    expect(tenjinImpression({ ...ad, revenue: -1 }).revenue).toBe(0);
  });
});

describe('purchases for Tenjin', () => {
  test('a new paid purchase is reported on both stores', () => {
    expect(shouldReport(bought(), false, [], NOW)).toBe(true);
    expect(shouldReport(bought({ environmentIOS: 'Production', ownershipTypeIOS: 'PURCHASED' }), true, [], NOW)).toBe(true);
  });
  test('a redelivered purchase is not reported twice', () => {
    for (const ios of [true, false]) expect(shouldReport(bought(), ios, [purchaseKey(bought(), ios)!], NOW)).toBe(false);
  });
  test('pending, old, test and family purchases are left out', () => {
    expect(shouldReport(bought({ purchaseState: 'pending' }), false, [], NOW)).toBe(false);
    expect(shouldReport(bought({ transactionDate: NOW - 30 * 86_400_000 }), true, [], NOW)).toBe(false);
    expect(shouldReport(bought({ environmentIOS: 'Sandbox' }), true, [], NOW)).toBe(false);
    expect(shouldReport(bought({ ownershipTypeIOS: 'FAMILY_SHARED' }), true, [], NOW)).toBe(false);
    expect(shouldReport(bought({ purchaseToken: null }), false, [], NOW)).toBe(false);
  });
});

test('calls wait for connect, then run once in order; a failing one stops nothing', () => {
  const seen: string[] = [];
  const gate = whenReady();
  gate.send(() => { seen.push('a'); });
  gate.send(() => { throw new Error('no module'); });
  gate.send(() => { seen.push('b'); });
  expect(seen).toEqual([]);
  gate.open();
  gate.send(() => { seen.push('c'); });
  gate.open();
  expect(seen).toEqual(['a', 'b', 'c']);
});
