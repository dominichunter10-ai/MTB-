// Which forest the app is showing. The choice is remembered on the device.
// Switching forests reloads the app so every screen picks up the new data.
export type ForestId = 'hamsterley' | 'guisborough' | 'kielder';

export interface ForestOption {
  id: ForestId;
  name: string;
  area: string;
}

export const FOREST_OPTIONS: ForestOption[] = [
  { id: 'hamsterley', name: 'Hamsterley', area: 'County Durham' },
  { id: 'guisborough', name: 'Guisborough', area: 'North Yorkshire' },
  { id: 'kielder', name: 'Kielder', area: 'Northumberland' },
];

const STORAGE_KEY = 'mtb.activeForest';

function readStoredForest(): ForestId {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'hamsterley' || stored === 'guisborough' || stored === 'kielder') {
      return stored;
    }
  } catch {
    // Storage can be unavailable; fall back to Hamsterley.
  }
  return 'hamsterley';
}

export const ACTIVE_FOREST_ID: ForestId = readStoredForest();

export const ACTIVE_FOREST: ForestOption =
  FOREST_OPTIONS.find((f) => f.id === ACTIVE_FOREST_ID) ?? FOREST_OPTIONS[0];

export function switchForest(id: ForestId): void {
  if (id === ACTIVE_FOREST_ID) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // If storage is blocked the switch cannot be remembered.
  }
  window.location.reload();
}
