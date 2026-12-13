// Trail grades taken from the Trailforks colours. The GPX files do not contain a grade, so these lists
// set it. Key = the trail name in lower case with only letters and numbers (no apostrophes or symbols).
// Colours: green = easy, blue = moderate, red = difficult, black = severe, yellow = ungraded off-piste.
// Grades you set on your phone (tap a trail, then a colour) are saved on the phone and win over this list.
import type { Trail, TrailGrade } from '../types/trail';

export const GRADE_OVERRIDES: Record<string, TrailGrade> = {
  machete: 'red',
  'brown panther': 'red',
  'clown shoes': 'blue',
};

const GRADE_LABELS: Record<TrailGrade, string> = {
  green: 'Easy',
  blue: 'Moderate',
  red: 'Difficult',
  black: 'Severe',
  'double-black': 'Extreme',
  orange: 'Bike Park',
  yellow: 'Off-Piste',
};

const LOCAL_KEY = 'mtb.gradeOverrides';

function keyOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/['\u2019`]s\b/g, '')
    .replace(/['\u2019`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function loadLocalGrades(): Record<string, TrailGrade> {
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, TrailGrade>) : {};
  } catch {
    return {};
  }
}

export function setLocalGrade(trailName: string, grade: TrailGrade): void {
  try {
    const all = loadLocalGrades();
    all[keyOf(trailName)] = grade;
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(all));
  } catch {
    // The colour just won't be remembered if storage is unavailable.
  }
}

export function applyGradeOverrides(trails: Trail[]): Trail[] {
  const local = loadLocalGrades();
  return trails.map((t) => {
    const key = keyOf(t.name);
    const grade = local[key] ?? GRADE_OVERRIDES[key];
    return grade && grade !== t.grade ? { ...t, grade, gradeLabel: GRADE_LABELS[grade] } : t;
  });
}
