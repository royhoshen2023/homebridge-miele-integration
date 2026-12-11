/**
 * Loaded with `node --import` into the settings-page server during tests: sends every
 * Miele request to the fake server named in FAKE_MIELE_URL.
 */
const target = process.env.FAKE_MIELE_URL;
const realFetch = globalThis.fetch;
if (target) {
  globalThis.fetch = (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.endsWith('/token') ? '/token' : `${url.pathname}${url.search}`;
    return realFetch(`${target}${path}`, init);
  };
}
export {};
