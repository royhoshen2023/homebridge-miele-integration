// The server half of the plugin's settings page: runs the Miele sign-in and saves the tokens
// where the plugin reads them. It uses the compiled plugin code in ../dist.
import { HomebridgePluginUiServer, RequestError } from '@homebridge/plugin-ui-utils';

import { MieleApi } from '../dist/lib/miele/api.js';
import { loadTokens, saveTokens, tokenPath } from '../dist/lib/miele/auth.js';
import { parseInfo } from '../dist/lib/miele/device.js';
import { buildAuthorizeUrl, exchangeCode, extractCode, newState } from '../dist/lib/miele/oauth.js';

const DEFAULT_REDIRECT = 'https://localhost/miele-callback';

function settings(payload) {
  const clientId = String(payload?.clientId ?? '').trim();
  const clientSecret = String(payload?.clientSecret ?? '').trim();
  const provider = payload?.provider === 'legacy' ? 'legacy' : 'miele-iot';
  const redirectUri = String(payload?.redirectUri ?? '').trim() || DEFAULT_REDIRECT;
  if (!clientId) {
    throw new RequestError('Enter the Client ID first.', { status: 400 });
  }
  return { clientId, clientSecret, provider, redirectUri };
}

class UiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    /** The state of the sign-in in progress, checked when the user pastes the redirect. */
    this.pendingState = null;

    this.onRequest('/status', async payload => {
      const tokens = await loadTokens(this.tokenFile()).catch(() => null);
      const clientId = String(payload?.clientId ?? '').trim();
      return {
        signedIn: Boolean(tokens && (!clientId || tokens.clientId === clientId)),
        savedAt: tokens?.savedAt ?? null,
      };
    });

    this.onRequest('/start', async payload => {
      const s = settings(payload);
      this.pendingState = newState();
      return { url: buildAuthorizeUrl({ ...s, state: this.pendingState }), redirectUri: s.redirectUri };
    });

    this.onRequest('/finish', async payload => {
      const s = settings(payload);
      if (!s.clientSecret) {
        throw new RequestError('Enter the Client Secret first.', { status: 400 });
      }
      let tokens;
      try {
        const code = extractCode(String(payload?.pasted ?? ''), this.pendingState ?? undefined);
        tokens = await exchangeCode(s, code, s.redirectUri);
      } catch (error) {
        throw new RequestError(error.message, { status: 400 });
      }
      this.pendingState = null;
      await saveTokens(this.tokenFile(), { ...tokens, clientId: s.clientId, provider: s.provider });

      // Show which appliances the sign-in gave access to.
      const api = new MieleApi({
        getAccessToken: async () => tokens.accessToken,
        refresh: async () => tokens.accessToken,
      }, { language: payload?.language || 'en' });
      try {
        const devices = await api.getDevices();
        return {
          appliances: Object.entries(devices).map(([id, raw]) => {
            const info = parseInfo(id, raw);
            return { id, name: info.name, type: info.typeName };
          }),
        };
      } catch (error) {
        return { appliances: null, warning: `Signed in, but listing appliances failed: ${error.message}` };
      }
    });

    this.ready();
  }

  tokenFile() {
    if (!this.homebridgeStoragePath) {
      throw new RequestError('Homebridge did not say where its storage folder is.', { status: 500 });
    }
    return tokenPath(this.homebridgeStoragePath);
  }
}

(() => new UiServer())();
