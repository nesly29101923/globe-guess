// Web / tests: no native SDKs; the fake services stay in place.
export function installRealProviders() {}
export function hasRealAds() {
  return false;
}
export async function showPrivacyChoices(): Promise<boolean> {
  return false;
}
