// Trails imported from GPX files on the device. They are stored in this phone's own storage
// (never uploaded) and merged into the forest the app is showing.
import type { NavPin, Trail, TrailGrade } from '../types/trail';

interface TrackPoint {
  lat: number;
  lng: number;
  ele: number;
}

export interface ParsedTrack {
  name: string;
  points: TrackPoint[];
}

const KEY_PREFIX = 'mtb.importedTrails.';

export function loadImportedTrails(forestId: string): Trail[] {
  try {
    const raw = window.localStorage.getItem(KEY_PREFIX + forestId);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Trail[]) : [];
  } catch {
    return [];
  }
}

function saveImportedTrails(forestId: string, trails: Trail[]): void {
  window.localStorage.setItem(KEY_PREFIX + forestId, JSON.stringify(trails));
}

export function clearImportedTrails(forestId: string): void {
  try {
    window.localStorage.removeItem(KEY_PREFIX + forestId);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function readPoints(block: string, tag: 'trkpt' | 'rtept'): TrackPoint[] {
  const points: TrackPoint[] = [];
  const pattern = new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(block)) !== null) {
    const attrs = match[1] ?? '';
    const lat = parseFloat(/lat="([^"]+)"/.exec(attrs)?.[1] ?? '');
    const lng = parseFloat(/lon="([^"]+)"/.exec(attrs)?.[1] ?? '');
    const ele = parseFloat(/<ele>\s*([^<\s]+)\s*<\/ele>/.exec(match[2] ?? '')?.[1] ?? '');
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      points.push({ lat, lng, ele: Number.isFinite(ele) ? ele : 0 });
    }
  }
  return points;
}

export function parseGpxTracks(xml: string, fallbackName: string): ParsedTrack[] {
  const tracks: ParsedTrack[] = [];
  const collect = (tag: 'trk' | 'rte', pointTag: 'trkpt' | 'rtept') => {
    const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'g');
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(xml)) !== null) {
      const body = match[1] ?? '';
      const head = body.split(/<trkseg\b|<rtept\b/)[0] ?? '';
      const rawName = /<name>([\s\S]*?)<\/name>/.exec(head)?.[1];
      const points = readPoints(body, pointTag);
      if (points.length >= 2) {
        const name = rawName ? decodeXml(rawName) : '';
        tracks.push({
          name: name || `${fallbackName}${tracks.length ? ` ${tracks.length + 1}` : ''}`,
          points,
        });
      }
    }
  };
  collect('trk', 'trkpt');
  if (tracks.length === 0) collect('rte', 'rtept');
  return tracks;
}

function haversineKm(a: TrackPoint, b: TrackPoint): number {
  const R = 6371.0088;
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dLat = p2 - p1;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function pathLengthKm(points: TrackPoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineKm(points[i - 1], points[i]);
  return total;
}

function elevationChange(points: TrackPoint[]): { gain: number; loss: number } {
  const window = 5;
  const smooth = points.map((_, i) => {
    const from = Math.max(0, i - 2);
    const to = Math.min(points.length - 1, i + 2);
    let sum = 0;
    for (let j = from; j <= to; j++) sum += points[j].ele;
    return sum / (to - from + 1);
  });
  void window;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < smooth.length; i++) {
    const d = smooth[i] - smooth[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  return { gain: Math.round(gain), loss: Math.round(loss) };
}

function thin(points: TrackPoint[], maxPoints = 1200): TrackPoint[] {
  if (points.length <= maxPoints) return points;
  const step = Math.ceil(points.length / maxPoints);
  const thinned = points.filter((_, i) => i % step === 0);
  const last = points[points.length - 1];
  if (thinned[thinned.length - 1] !== last) thinned.push(last);
  return thinned;
}

function normaliseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function slug(name: string): string {
  return normaliseName(name).replace(/\s+/g, '-') || 'trail';
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function buildImportedTrail(track: ParsedTrack, currentTrails: Trail[]): Trail {
  const points = thin(track.points);
  const distanceKm = Math.round(pathLengthKm(points) * 100) / 100;
  const { gain, loss } = elevationChange(points);
  const coordinates = points.map((p) => ({ lat: round6(p.lat), lng: round6(p.lng), ele: Math.round(p.ele) }));
  const first = coordinates[0];
  const last = coordinates[coordinates.length - 1];
  const waypoints = [
    { name: 'Start', lat: first.lat, lng: first.lng, instruction: 'Start of trail (from your GPX file).', distFromStartKm: 0 },
    { name: 'End', lat: last.lat, lng: last.lng, instruction: 'End of trail (from your GPX file).', distFromStartKm: distanceKm },
  ];

  const match = currentTrails.find((t) => normaliseName(t.name) === normaliseName(track.name));
  if (match) {
    const hasElevation = gain > 0 || loss > 0;
    return {
      ...match,
      distanceKm,
      elevationGainM: hasElevation ? gain : match.elevationGainM,
      elevationLossM: hasElevation ? loss : match.elevationLossM,
      coordinates,
      waypoints,
    };
  }

  const yellow = 'yellow' as TrailGrade;
  return {
    id: `imp-${slug(track.name)}`,
    name: track.name,
    sector: 'Imported GPX',
    category: 'off-piste',
    grade: yellow,
    gradeLabel: 'Off-Piste',
    skillTier: 'intermediate',
    baseDifficulty: 2.4,
    distanceKm,
    elevationGainM: gain,
    elevationLossM: loss,
    estimatedMinutes: Math.max(1, Math.round((distanceKm / 10) * 60)),
    surface: 'Unrecorded',
    summary: 'Imported from your own GPX file. The grade is a placeholder until you set it.',
    highlights: ['Imported from your GPX file (personal use)'],
    direction: 'two-way',
    trailType: 'Imported trail',
    coordinates,
    waypoints,
  };
}

export async function importGpxFiles(
  files: File[],
  forestId: string,
  currentTrails: Trail[]
): Promise<number> {
  const stored = loadImportedTrails(forestId);
  let working = [...currentTrails];
  let count = 0;
  for (const file of files) {
    const text = await file.text();
    const tracks = parseGpxTracks(text, file.name.replace(/\.gpx$/i, ''));
    for (const track of tracks) {
      const trail = buildImportedTrail(track, working);
      working = working.some((t) => t.id === trail.id)
        ? working.map((t) => (t.id === trail.id ? trail : t))
        : [...working, trail];
      const index = stored.findIndex((t) => t.id === trail.id);
      if (index >= 0) stored[index] = trail;
      else stored.push(trail);
      count++;
    }
  }
  if (count > 0) saveImportedTrails(forestId, stored);
  return count;
}

export function mergeImportedTrails(base: Trail[], imported: Trail[]): Trail[] {
  if (imported.length === 0) return base;
  const importedById = new Map(imported.map((t) => [t.id, t] as const));
  const baseIds = new Set(base.map((t) => t.id));
  return [
    ...base.map((t) => importedById.get(t.id) ?? t),
    ...imported.filter((t) => !baseIds.has(t.id)),
  ];
}

export function mergeImportedPins(base: NavPin[], imported: Trail[]): NavPin[] {
  if (imported.length === 0) return base;
  const importedIds = new Set(imported.map((t) => t.id));
  const kept = base.filter((p) => !(p.pinKind === 'drop_in' && importedIds.has(p.trailId)));
  const added: NavPin[] = imported.map((t) => ({
    id: `imp-start-${t.id}`,
    authorId: 'import',
    authorName: 'Imported GPX',
    name: `${t.name} start`,
    pinKind: 'drop_in',
    trailId: t.id,
    lat: t.coordinates[0].lat,
    lng: t.coordinates[0].lng,
    visibility: 'public',
    createdAtMs: 0,
    isBuiltIn: true,
  }));
  return [...kept, ...added];
}

export function extentOf(trails: Trail[]): {
  center: { lat: number; lng: number };
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number };
} | null {
  const lats: number[] = [];
  const lngs: number[] = [];
  for (const t of trails) {
    for (const c of t.coordinates) {
      lats.push(c.lat);
      lngs.push(c.lng);
    }
  }
  if (lats.length === 0) return null;
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  return {
    center: { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 },
    bounds: { minLat: minLat - 0.01, maxLat: maxLat + 0.01, minLng: minLng - 0.015, maxLng: maxLng + 0.015 },
  };
}
