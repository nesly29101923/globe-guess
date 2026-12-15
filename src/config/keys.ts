// Store and SDK keys. Empty = the fake services stay in place (see HANDOFF.md).
// Real IDs from StorePilot (ids.json). The AdMob app IDs live in app.json (the MAX Google adapter needs them).
export const KEYS = {
  max: {
    sdkKey: '4fIfaTwJychvFLeATFR91zrg1TQz1Ux_MHGB4KELH3ZBXsUxW_zn-oQJ_JbXTtFeXthXpLA8OXnbsXxmMsy60r',
    rewardedAndroid: '4ba6628735ada257',
    rewardedIos: 'b6cf0e3508547ad4',
    interstitialAndroid: '49a3f4bf06f45662',
    interstitialIos: 'df5c6ee15a3a8f6a',
  },
  // Tenjin attribution: one SDK key per app (Tenjin dashboard → app → SDK key)
  tenjin: {
    android: 'ZEDYGRAVYWWZSWNBKI5MFNZWSZUT6D8B',
    ios: 'VV1PVBM4NLVYPXRKCBMQ1NYFUWL8MYK3',
  },
  privacyPolicyUrl: 'https://candygaming.xyz/privacy-policy.html#article08-1l',
};
