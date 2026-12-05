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
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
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

function plainName(name: string): string {
  return name
    .toLowerCase()
    .replace(/['\u2019`]s\b/g, '')
    .replace(/['\u2019`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Name without any bracketed words, e.g. "Area 51 (Off-Piste)" becomes "area 51".
function normaliseName(name: string): string {
  return plainName(name.replace(/\([^)]*\)/g, ''));
}

// Matching order: exact name (brackets included), then exact name ignoring brackets, then a single
// trail whose name contains this one as whole words (for example "Pike's Teeth" and
// "Climb to Pike's Teeth"). More than one possible trail means no match.
function findMatchingTrail(name: string, trails: Trail[]): Trail | undefined {
  const full = plainName(name);
  const exactFull = trails.find((t) => plainName(t.name) === full);
  if (exactFull) return exactFull;
  const core = normaliseName(name);
  const exactCore = trails.find((t) => normaliseName(t.name) === core);
  if (exactCore || core.length < 7) return exactCore;
  const padded = ` ${core} `;
  const partial = trails.filter((t) => ` ${normaliseName(t.name)} `.includes(padded));
  return partial.length === 1 ? partial[0] : undefined;
}

function slug(name: string): string {
  return plainName(name).replace(/\s+/g, '-') || 'trail';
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

  const match = findMatchingTrail(track.name, currentTrails);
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
  const allTracks: ParsedTrack[] = [];
  for (const file of files) {
    const text = await file.text();
    allTracks.push(...parseGpxTracks(text, file.name.replace(/\.gpx$/i, '')));
  }
  // Two files with the same name are different trails: the longest keeps the name, the rest are numbered.
  const seen = new Map<string, number>();
  const ordered = [...allTracks].sort((a, b) => pathLengthKm(b.points) - pathLengthKm(a.points));
  const renamed = ordered.map((track) => {
    const key = plainName(track.name);
    const times = (seen.get(key) ?? 0) + 1;
    seen.set(key, times);
    return times === 1 ? track : { ...track, name: `${track.name} ${times}` };
  });
  {
    for (const track of renamed) {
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

// ---------------------------------------------------------------------------
// Recorded rides: turn a GPS recording into a corrected or new trail line.
// ---------------------------------------------------------------------------

export interface RecordedPoint {
  lat: number;
  lng: number;
  ele: number | null;
}

export interface RecordingAnalysis {
  eligible: boolean;
  points: RecordedPoint[];
  onTrailPct: number;
  coveragePct: number;
  lengthKm: number;
  oldLengthKm: number;
  avgOffsetM: number;
}

type XY = [number, number];

function project(lat0: number) {
  const mPerDegLng = 111320 * Math.cos((lat0 * Math.PI) / 180);
  return (p: { lat: number; lng: number }): XY => [p.lng * mPerDegLng, p.lat * 110574];
}

function distToSegment(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function distToLine(p: XY, line: XY[]): number {
  if (line.length === 1) return Math.hypot(p[0] - line[0][0], p[1] - line[0][1]);
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const d = distToSegment(p, line[i], line[i + 1]);
    if (d < best) best = d;
  }
  return best;
}

function simplify(points: RecordedPoint[], toXY: (p: RecordedPoint) => XY, toleranceM: number): RecordedPoint[] {
  if (points.length < 3) return points;
  const xy = points.map(toXY);
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop() as [number, number];
    let worst = -1;
    let worstDist = toleranceM;
    for (let i = from + 1; i < to; i++) {
      const d = distToSegment(xy[i], xy[from], xy[to]);
      if (d > worstDist) {
        worstDist = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = true;
      stack.push([from, worst], [worst, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

// Averages neighbouring GPS fixes so jitter does not add false length to the line.
function smooth(points: RecordedPoint[], radius = 3): RecordedPoint[] {
  return points.map((p, i) => {
    if (i === 0 || i === points.length - 1) return p;
    const from = Math.max(0, i - radius);
    const to = Math.min(points.length - 1, i + radius);
    let lat = 0;
    let lng = 0;
    for (let j = from; j <= to; j++) {
      lat += points[j].lat;
      lng += points[j].lng;
    }
    const n = to - from + 1;
    return { lat: lat / n, lng: lng / n, ele: p.ele };
  });
}

function lengthKmOf(points: { lat: number; lng: number }[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineKm(
      { lat: points[i - 1].lat, lng: points[i - 1].lng, ele: 0 },
      { lat: points[i].lat, lng: points[i].lng, ele: 0 }
    );
  }
  return total;
}

const ON_TRAIL_M = 40;

export function analyseRecording(raw: RecordedPoint[], trail: Trail): RecordingAnalysis {
  const empty: RecordingAnalysis = {
    eligible: false,
    points: [],
    onTrailPct: 0,
    coveragePct: 0,
    lengthKm: 0,
    oldLengthKm: trail.distanceKm,
    avgOffsetM: 0,
  };
  if (trail.coordinates.length < 2 || raw.length < 8) return empty;

  const toXY = project(trail.coordinates[0].lat);
  const trailXY = trail.coordinates.map(toXY);

  // Keep only the stretch of the ride that is on the trail (drops the ride to and from it).
  // Use the longest stretch of the ride that follows the trail, so a return leg on another track is dropped.
  const near = raw.map((p) => distToLine(toXY(p), trailXY) <= ON_TRAIL_M);
  let bestFrom = -1;
  let bestTo = -1;
  let runFrom = -1;
  let gap = 0;
  for (let i = 0; i <= near.length; i++) {
    const isNear = i < near.length && near[i];
    if (isNear) {
      if (runFrom < 0) runFrom = i;
      gap = 0;
    } else if (runFrom >= 0) {
      gap++;
      if (gap > 3 || i === near.length) {
        const runTo = i - gap;
        if (runTo - runFrom > bestTo - bestFrom) {
          bestFrom = runFrom;
          bestTo = runTo;
        }
        runFrom = -1;
        gap = 0;
      }
    }
  }
  if (bestFrom < 0 || bestTo - bestFrom < 5) return empty;
  let pts = raw.slice(bestFrom, bestTo + 1);

  // Match the direction of the saved trail.
  const startXY = trailXY[0];
  const endXY = trailXY[trailXY.length - 1];
  const headXY = toXY(pts[0]);
  const dToStart = Math.hypot(headXY[0] - startXY[0], headXY[1] - startXY[1]);
  const dToEnd = Math.hypot(headXY[0] - endXY[0], headXY[1] - endXY[1]);
  if (dToEnd < dToStart) pts = [...pts].reverse();

  pts = simplify(smooth(pts), toXY, 3);
  const ptsXY = pts.map(toXY);

  const onTrailCount = ptsXY.filter((p) => distToLine(p, trailXY) <= ON_TRAIL_M).length;
  const coveredCount = trailXY.filter((p) => distToLine(p, ptsXY) <= ON_TRAIL_M).length;
  const onTrailPct = onTrailCount / ptsXY.length;
  const coveragePct = coveredCount / trailXY.length;
  const avgOffsetM =
    ptsXY.reduce((sum, p) => sum + distToLine(p, trailXY), 0) / Math.max(1, ptsXY.length);

  return {
    eligible: onTrailPct >= 0.8 && coveragePct >= 0.7,
    points: pts,
    onTrailPct,
    coveragePct,
    lengthKm: Math.round(lengthKmOf(pts) * 100) / 100,
    oldLengthKm: trail.distanceKm,
    avgOffsetM: Math.round(avgOffsetM),
  };
}

function upsertImported(forestId: string, trail: Trail): void {
  const stored = loadImportedTrails(forestId);
  const index = stored.findIndex((t) => t.id === trail.id);
  if (index >= 0) stored[index] = trail;
  else stored.push(trail);
  saveImportedTrails(forestId, stored);
}

export function saveRecordedTrail(
  forestId: string,
  points: RecordedPoint[],
  base: Trail | null,
  newName: string,
  existing: Trail[]
): Trail {
  if (!base) {
    const track: ParsedTrack = {
      name: newName,
      points: points.map((p) => ({ lat: p.lat, lng: p.lng, ele: p.ele ?? 0 })),
    };
    const trail = buildImportedTrail(track, existing);
    upsertImported(forestId, trail);
    return trail;
  }
  const nearestEle = (p: RecordedPoint): number => {
    let best = Infinity;
    let ele = 0;
    for (const c of base.coordinates) {
      const d = (c.lat - p.lat) ** 2 + (c.lng - p.lng) ** 2;
      if (d < best) {
        best = d;
        ele = c.ele;
      }
    }
    return ele;
  };
  const coordinates = points.map((p) => ({ lat: round6(p.lat), lng: round6(p.lng), ele: nearestEle(p) }));
  const distanceKm = Math.round(lengthKmOf(coordinates) * 100) / 100;
  const first = coordinates[0];
  const last = coordinates[coordinates.length - 1];
  const trail: Trail = {
    ...base,
    distanceKm,
    coordinates,
    waypoints: [
      { name: 'Start', lat: first.lat, lng: first.lng, instruction: 'Start of trail (from your recorded ride).', distFromStartKm: 0 },
      { name: 'End', lat: last.lat, lng: last.lng, instruction: 'End of trail (from your recorded ride).', distFromStartKm: distanceKm },
    ],
  };
  upsertImported(forestId, trail);
  return trail;
}

export function removeImportedTrail(forestId: string, trailId: string): void {
  try {
    const remaining = loadImportedTrails(forestId).filter((t) => t.id !== trailId);
    if (remaining.length === 0) clearImportedTrails(forestId);
    else saveImportedTrails(forestId, remaining);
  } catch {
    // Nothing to remove if storage is unavailable.
  }
}
