// Roles already used in EH exercise catalogs, including reviewed legacy mappings.
export const MUSCLE_ROLES = [
  ['primary','Primary'],
  ['secondary','Secondary'],
  ['stabilizer','Stabilizer'],
] as const;
export type MuscleRole = typeof MUSCLE_ROLES[number][0];
export function muscleRole(value:unknown):MuscleRole|null {
  const code=typeof value==='string'?value.trim().toLowerCase():'';
  return MUSCLE_ROLES.find(([role])=>role===code)?.[0]??null;
}
