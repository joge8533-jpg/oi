import { useSyncExternalStore } from 'react';

const LOW_CPU_KEY = 'vox_low_cpu_v1';
const LOCAL_ONLY_KEY = 'vox_local_only_v1';

export interface PerformancePrefsState {
  lowCpuMode: boolean;
  localOnlyMode: boolean;
  detectedCores: number;
}

const listeners = new Set<() => void>();

function detectHardwareCores(): number {
  if (typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number') {
    return Math.max(1, navigator.hardwareConcurrency);
  }
  return 4;
}

function readInitialLowCpu(): boolean {
  try {
    const saved = localStorage.getItem(LOW_CPU_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch {
    // Ignore storage read failure
  }
  return detectHardwareCores() <= 4;
}

function readInitialLocalOnly(): boolean {
  try {
    return localStorage.getItem(LOCAL_ONLY_KEY) === '1';
  } catch {
    return false;
  }
}

let state: PerformancePrefsState = {
  lowCpuMode: readInitialLowCpu(),
  localOnlyMode: readInitialLocalOnly(),
  detectedCores: detectHardwareCores(),
};

function notify(): void {
  listeners.forEach((fn) => fn());
}

export function getPerformancePrefs(): PerformancePrefsState {
  return state;
}

export function setLowCpuMode(enabled: boolean): void {
  if (state.lowCpuMode === enabled) return;
  state = { ...state, lowCpuMode: enabled };
  try {
    localStorage.setItem(LOW_CPU_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore
  }
  notify();
}

export function setLocalOnlyMode(enabled: boolean): void {
  if (state.localOnlyMode === enabled) return;
  state = { ...state, localOnlyMode: enabled };
  try {
    localStorage.setItem(LOCAL_ONLY_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore
  }
  notify();
}

export function getStudioRequestHeaders(
  extra: Record<string, string> = {},
): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (state.localOnlyMode) {
    headers['x-vox-local-only'] = '1';
  }
  return headers;
}

export function usePerformancePrefs(): PerformancePrefsState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
