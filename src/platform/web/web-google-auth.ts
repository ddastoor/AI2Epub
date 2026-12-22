import type { GoogleAuthAdapter, GoogleAuthSignInOptions, GoogleAuthTokenResult } from '@/platform/storage-types';
import {
  requestGoogleDriveAccessToken,
  revokeGoogleDriveAccessToken,
} from '@/core/sync/google-drive-sync';
import { GOOGLE_UNIFIED_SCOPES } from '@/core/sync/kobo-drive-export';

export class WebGoogleAuth implements GoogleAuthAdapter {
  readonly platform = 'web' as const;

  async signIn(options: GoogleAuthSignInOptions): Promise<GoogleAuthTokenResult> {
    const clientId = (options.webClientId || '').trim();
    if (!clientId) {
      throw new Error(
        'Google OAuth Web Client ID is not configured yet. Add your Google Cloud Web Client ID in Settings → Google Account & Drive (or src/config/google-oauth.json).',
      );
    }
    const scopes =
      options.scopes && options.scopes.length > 0 ? options.scopes : GOOGLE_UNIFIED_SCOPES;
    const prompt = options.forceAccountChooser ? 'select_account' : 'consent';
    const res = await requestGoogleDriveAccessToken(clientId, prompt, scopes);
    return {
      accessToken: res.accessToken,
      expiresAt: res.expiresAt,
      method: 'web_gis',
    };
  }

  async signOut(accessToken?: string): Promise<void> {
    if (accessToken) {
      revokeGoogleDriveAccessToken(accessToken);
    }
  }
}
