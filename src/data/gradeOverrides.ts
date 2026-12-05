// Trail grades taken from the Trailforks colours. The GPX files do not contain a grade, so this list
// sets it. Key = the trail name in lower case with only letters and numbers (no apostrophes or symbols).
// Colours: green = easy, blue = moderate, red = difficult, black = severe.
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

function keyOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/['\u2019`]s\b/g, '')
    .replace(/['\u2019`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function applyGradeOverrides(trails: Trail[]): Trail[] {
  return trails.map((t) => {
    const grade = GRADE_OVERRIDES[keyOf(t.name)];
    return grade && grade !== t.grade ? { ...t, grade, gradeLabel: GRADE_LABELS[grade] } : t;
  });
}
