export interface ReferenceExerciseMuscle {
  muscleName: string;
  bodyRegion: string;
  role: 'primary' | 'secondary';
}

const muscleGroups = {
  Pectorals: 'Chest',
  'Anterior deltoids': 'Shoulders',
  'Lateral deltoids': 'Shoulders',
  'Posterior deltoids': 'Shoulders',
  Triceps: 'Arms',
  Biceps: 'Arms',
  'Latissimus dorsi': 'Back',
  Rhomboids: 'Back',
  Trapezius: 'Back',
  'Spinal erectors': 'Back',
  Quadriceps: 'Legs',
  Hamstrings: 'Legs',
  Calves: 'Legs',
  Glutes: 'Hips',
  Abdominals: 'Core',
} as const;

type MuscleGroup = keyof typeof muscleGroups;

function exercise(
  name: string,
  aliases: readonly string[],
  primary: readonly MuscleGroup[],
  secondary: readonly MuscleGroup[],
) {
  const withRole = (groups: readonly MuscleGroup[], role: ReferenceExerciseMuscle['role']) =>
    groups.map(muscleName => ({ muscleName, bodyRegion: muscleGroups[muscleName], role }));
  return { name, aliases, muscles: [...withRole(primary, 'primary'), ...withRole(secondary, 'secondary')] };
}

/**
 * Broad training groups for the conventional form of each exercise, not a medical assessment.
 * Only explicit, unambiguous aliases qualify; do not infer equipment, grip, angle, or stance.
 */
export const STARTER_EXERCISES = [
  exercise('Barbell Back Squat', ['Barbell Back Squats', 'Back Squat', 'Back Squats'], ['Quadriceps', 'Glutes'], ['Hamstrings', 'Spinal erectors']),
  exercise('Conventional Barbell Deadlift', ['Conventional Deadlift', 'Conventional Deadlifts'], ['Glutes', 'Hamstrings', 'Spinal erectors'], ['Quadriceps', 'Trapezius']),
  exercise('Flat Barbell Bench Press', ['Flat Barbell Bench', 'Barbell Flat Bench Press'], ['Pectorals'], ['Triceps', 'Anterior deltoids']),
  exercise('Barbell Overhead Press', ['Standing Barbell Overhead Press'], ['Anterior deltoids', 'Lateral deltoids'], ['Triceps']),
  exercise('Lat Pulldown', ['Lat Pull-down', 'Lat Pull Down', 'Lat Pulldowns'], ['Latissimus dorsi'], ['Biceps', 'Rhomboids']),
  exercise('Seated Cable Row', ['Seated Cable Rows'], ['Latissimus dorsi', 'Rhomboids'], ['Biceps', 'Trapezius', 'Posterior deltoids']),
  exercise('Push-up', ['Push-ups', 'Push Up', 'Push Ups', 'Pushup', 'Pushups'], ['Pectorals'], ['Triceps', 'Anterior deltoids', 'Abdominals']),
  exercise('Pull-up', ['Pull-ups', 'Pull Up', 'Pull Ups', 'Pullup', 'Pullups'], ['Latissimus dorsi'], ['Biceps', 'Trapezius', 'Rhomboids']),
  exercise('Front Plank', ['Forearm Plank', 'Front Forearm Plank'], ['Abdominals'], ['Glutes']),
  exercise('Standing Calf Raise', ['Standing Calf Raises'], ['Calves'], []),
] as const;

function normalizeExerciseName(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
}

const referenceByName = new Map(STARTER_EXERCISES.flatMap(({ name, aliases, muscles }) =>
  [name, ...aliases].map(label => [normalizeExerciseName(label), muscles] as const),
));

export function findReferenceExerciseMuscles(name: string): readonly ReferenceExerciseMuscle[] {
  return referenceByName.get(normalizeExerciseName(name)) ?? [];
}

// Approximate generic foods per 100 g edible portion, adapted from USDA FoodData Central
// SR Legacy (https://fdc.nal.usda.gov/). Sodium mg converted to salt-equivalent g (× 2.5 / 1000).
// Fields: name, category, kcal, protein, carbohydrate, fat, salt equivalent, fiber, cholesterol mg.
export const STARTER_FOODS = [
  ['Apple with skin (raw)', 'Fruit', 52, 0.26, 13.81, 0.17, 0.0025, 2.4, 0],
  ['Banana (raw)', 'Fruit', 89, 1.09, 22.84, 0.33, 0.0025, 2.6, 0],
  ['White long-grain rice (cooked)', 'Grains', 130, 2.69, 28.17, 0.28, 0.0025, 0.4, 0],
  ['Lentils (boiled, unsalted)', 'Legumes', 116, 9.02, 20.13, 0.38, 0.005, 7.9, 0],
  ['Chicken breast, meat only (roasted)', 'Meat', 165, 31.02, 0, 3.57, 0.185, 0, 85],
  ['Whole egg (hard-boiled)', 'Eggs', 155, 12.58, 1.12, 10.61, 0.31, 0, 373],
  ['Whole milk (3.25% milkfat)', 'Dairy', 61, 3.15, 4.8, 3.25, 0.1075, 0, 10],
  ['Olive oil', 'Fats and oils', 884, 0, 0, 100, 0.005, 0, 0],
] as const;
