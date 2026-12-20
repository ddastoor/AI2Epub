import { Capacitor } from '@capacitor/core';
import type {
  CredentialVaultAdapter,
  EpubDeliveryAdapter,
  PlatformStorageAdapter,
} from '@/platform/storage-types';
import {
  AndroidEpubDelivery,
  AndroidKeystoreVault,
  AndroidSqliteStorage,
} from '@/platform/android/capacitor-plugins';
import { WebEpubDelivery } from '@/platform/web/web-delivery';
import { WebIndexedDbStorage } from '@/platform/web/web-storage';
import { WebCredentialVault } from '@/platform/web/web-vault';

export interface PlatformServices {
  readonly isAndroidNative: boolean;
  readonly storage: PlatformStorageAdapter;
  readonly vault: CredentialVaultAdapter;
  readonly delivery: EpubDeliveryAdapter;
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
      }
    : {
        isAndroidNative: false,
        storage: new WebIndexedDbStorage(),
        vault: new WebCredentialVault(),
        delivery: new WebEpubDelivery(),
      };

  return cachedServices;
}
