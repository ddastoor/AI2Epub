import { Capacitor } from '@capacitor/core';
import type {
  CredentialVaultAdapter,
  EpubDeliveryAdapter,
  GoogleAuthAdapter,
  PlatformStorageAdapter,
  TextToSpeechAdapter,
  VoiceDictationAdapter,
} from '@/platform/storage-types';
import {
  AndroidEpubDelivery,
  AndroidGoogleAuth,
  AndroidKeystoreVault,
  AndroidSqliteStorage,
  AndroidTextToSpeech,
  AndroidVoiceDictation,
} from '@/platform/android/capacitor-plugins';
import { WebEpubDelivery } from '@/platform/web/web-delivery';
import { WebGoogleAuth } from '@/platform/web/web-google-auth';
import { WebVoiceDictation } from '@/platform/web/web-dictation';
import { WebIndexedDbStorage } from '@/platform/web/web-storage';
import { WebTextToSpeech } from '@/platform/web/web-tts';
import { WebCredentialVault } from '@/platform/web/web-vault';

export interface PlatformServices {
  readonly isAndroidNative: boolean;
  readonly storage: PlatformStorageAdapter;
  readonly vault: CredentialVaultAdapter;
  readonly delivery: EpubDeliveryAdapter;
  readonly dictation: VoiceDictationAdapter;
  readonly tts: TextToSpeechAdapter;
  readonly googleAuth: GoogleAuthAdapter;
}

let cachedServices: PlatformServices | null = null;

export function getPlatformServices(): PlatformServices {
  if (cachedServices) return cachedServices;

  const isAndroidNative =
    typeof window !== 'undefined' &&
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() === 'android';

  cachedServices = isAndroidNative
    ? {
        isAndroidNative: true,
        storage: new AndroidSqliteStorage(),
        vault: new AndroidKeystoreVault(),
        delivery: new AndroidEpubDelivery(),
        dictation: new AndroidVoiceDictation(),
        tts: new AndroidTextToSpeech(),
        googleAuth: new AndroidGoogleAuth(),
      }
    : {
        isAndroidNative: false,
        storage: new WebIndexedDbStorage(),
        vault: new WebCredentialVault(),
        delivery: new WebEpubDelivery(),
        dictation: new WebVoiceDictation(),
        tts: new WebTextToSpeech(),
        googleAuth: new WebGoogleAuth(),
      };

  return cachedServices;
}
