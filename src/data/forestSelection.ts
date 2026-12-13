// Which forest the app is showing. The choice is remembered on the device.
// Switching forests reloads the app so every screen picks up the new data.
// Forests you add yourself are kept on this device too.
import { clearImportedTrails } from './importedTrails';

export type ForestId = string;

export interface ForestOption {
  id: ForestId;
  name: string;
  area: string;
  custom?: boolean;
}

const BUILT_IN_FORESTS: ForestOption[] = [
  { id: 'hamsterley', name: 'Hamsterley', area: 'County Durham' },
  { id: 'guisborough', name: 'Guisborough', area: 'North Yorkshire' },
  { id: 'kielder', name: 'Kielder', area: 'Northumberland' },
  { id: 'killburn', name: 'Killburn', area: 'North Yorkshire' },
];

const ACTIVE_KEY = 'mtb.activeForest';
const CUSTOM_KEY = 'mtb.customForests';

function loadCustomForests(): ForestOption[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (f): f is ForestOption =>
          !!f && typeof f.id === 'string' && typeof f.name === 'string' && typeof f.area === 'string'
      )
      .map((f) => ({ id: f.id, name: f.name, area: f.area, custom: true }));
  } catch {
    return [];
  }
}

export const FOREST_OPTIONS: ForestOption[] = [...BUILT_IN_FORESTS, ...loadCustomForests()];

function readStoredForest(): ForestId {
  try {
    const stored = window.localStorage.getItem(ACTIVE_KEY);
    if (stored && FOREST_OPTIONS.some((f) => f.id === stored)) {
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

export const ACTIVE_FOREST_IS_CUSTOM: boolean = !!ACTIVE_FOREST.custom;

export function switchForest(id: ForestId): void {
  if (id === ACTIVE_FOREST_ID) return;
  try {
    window.localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    // If storage is blocked the switch cannot be remembered.
  }
  window.location.reload();
}

export function addForest(name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  const slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'forest';
  let id = `custom-${slug}`;
  let n = 2;
  while (FOREST_OPTIONS.some((f) => f.id === id)) {
    id = `custom-${slug}-${n}`;
    n++;
  }
  const customs = [...loadCustomForests(), { id, name: trimmed, area: 'Added by you', custom: true }];
  try {
    window.localStorage.setItem(CUSTOM_KEY, JSON.stringify(customs));
    window.localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    // If storage is blocked the forest cannot be saved.
  }
  window.location.reload();
}

export function deleteActiveForest(): void {
  if (!ACTIVE_FOREST.custom) return;
  const customs = loadCustomForests().filter((f) => f.id !== ACTIVE_FOREST_ID);
  clearImportedTrails(ACTIVE_FOREST_ID);
  try {
    window.localStorage.setItem(CUSTOM_KEY, JSON.stringify(customs));
    window.localStorage.setItem(ACTIVE_KEY, 'hamsterley');
  } catch {
    // Nothing more to do if storage is blocked.
  }
  window.location.reload();
}
