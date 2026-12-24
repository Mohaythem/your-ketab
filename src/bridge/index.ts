import { TauriBridge } from './tauri-adapter';
import { WebBridge } from './web-adapter';
import type { PlatformBridge } from './types';

export * from './types';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && typeof window.__TAURI_INTERNALS__ !== 'undefined';
}

let cachedBridge: PlatformBridge | null = null;

export function getBridge(): PlatformBridge {
  if (!cachedBridge) {
    cachedBridge = isTauriRuntime() ? new TauriBridge() : new WebBridge();
  }
  return cachedBridge;
}
