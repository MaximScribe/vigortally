import type { ActivityLevel, Sex, WeightGoal } from '@vigortally/schema';

/**
 * Daily targets from body data, activity and goal.
 *
 * - Resting energy (BMR): Mifflin-St Jeor. `unspecified` sex uses the midpoint of the two
 *   sex constants.
 * - Daily energy (TDEE): BMR times a common activity factor.
 * - Goal: about 7700 kcal per kg of body weight, spread over the week. Calories never go
 *   below the BMR or 1200 kcal, whichever is higher.
 * - Protein per kg: 2.0 g when losing (of the goal weight, which keeps it sensible for
 *   high body weights), 1.8 g when gaining, 1.6 g when maintaining.
 * - Fat: 25 % of calories, at least 0.6 g per kg. Carbs fill the rest.
 * - Water: 35 ml per kg, rounded to 250 ml.
 *
 * These are starting points, not medical advice; the README says so too.
 */

export const activityFactors: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

export const KCAL_PER_KG = 7700;
export const MIN_KCAL = 1200;

/** Sensible weekly paces offered in the UI, in kg per week. */
export const paceOptions: Record<Exclude<WeightGoal, 'maintain'>, readonly number[]> = {
  lose: [0.25, 0.5, 0.75, 1],
  gain: [0.1, 0.25, 0.5],
};

const sexConstant: Record<Sex, number> = { male: 5, female: -161, unspecified: -78 };

const proteinPerKg: Record<WeightGoal, number> = { lose: 2.0, maintain: 1.6, gain: 1.8 };

export interface TargetInput {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  activityLevel: ActivityLevel;
  goal: WeightGoal;
  targetWeightKg: number | null;
  paceKgPerWeek: number;
}

export interface TargetResult {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  waterMl: number;
  /** Resting energy, kcal per day. */
  bmr: number;
  /** Energy burnt per day including activity. */
  tdee: number;
  /** kcal added (gain) or removed (lose) per day for the chosen pace. */
  adjustment: number;
  /** True when the minimum kept calories higher than the pace asked for. */
  limitedByMinimum: boolean;
  /** Weeks until the goal weight at this pace, or null without one. */
  weeksToGoal: number | null;
}

/** Age in whole years for someone born in `birthYear` (assumes the birthday has passed). */
export function ageFromBirthYear(birthYear: number, now: Date = new Date()): number {
  return Math.max(0, now.getFullYear() - birthYear);
}

export function restingEnergy(input: Pick<TargetInput, 'sex' | 'age' | 'heightCm' | 'weightKg'>) {
  return 10 * input.weightKg + 6.25 * input.heightCm - 5 * input.age + sexConstant[input.sex];
}

export function calculateTargets(input: TargetInput): TargetResult {
  const bmr = restingEnergy(input);
  const tdee = bmr * activityFactors[input.activityLevel];
  const pace = input.goal === 'maintain' ? 0 : input.paceKgPerWeek;
  const adjustment = ((input.goal === 'lose' ? -1 : 1) * pace * KCAL_PER_KG) / 7;

  const minimum = Math.max(MIN_KCAL, bmr);
  const wanted = tdee + adjustment;
  const limitedByMinimum = wanted < minimum;
  let kcal = roundTo(Math.max(wanted, minimum), 10);

  const referenceWeight =
    input.goal === 'lose' && input.targetWeightKg !== null
      ? Math.min(input.weightKg, input.targetWeightKg)
      : input.weightKg;
  const protein = Math.round(proteinPerKg[input.goal] * referenceWeight);
  const fat = Math.round(Math.max((kcal * 0.25) / 9, 0.6 * input.weightKg));
  let carbs = Math.round((kcal - protein * 4 - fat * 9) / 4);
  if (carbs < 0) {
    // Only at very low calories: keep protein and fat, and let calories follow them.
    carbs = 0;
    kcal = roundTo(protein * 4 + fat * 9, 10);
  }

  const waterMl = Math.min(5000, Math.max(1500, roundTo(input.weightKg * 35, 250)));

  const distance =
    input.targetWeightKg === null ? null : Math.abs(input.weightKg - input.targetWeightKg);
  const weeksToGoal = pace > 0 && distance !== null ? Math.ceil(distance / pace) : null;

  return {
    kcal,
    protein,
    carbs,
    fat,
    waterMl,
    bmr: Math.round(bmr),
    tdee: Math.round(tdee),
    adjustment: Math.round(adjustment),
    limitedByMinimum,
    weeksToGoal,
  };
}

/** The goal implied by the current and target weight (within 0.5 kg counts as maintaining). */
export function goalFor(currentKg: number, targetKg: number): WeightGoal {
  if (targetKg < currentKg - 0.5) return 'lose';
  if (targetKg > currentKg + 0.5) return 'gain';
  return 'maintain';
}

/** cm to feet and inches, for imperial forms. */
export function cmToFeetInches(cm: number): { feet: number; inches: number } {
  const totalInches = Math.round(cm / 2.54);
  return { feet: Math.floor(totalInches / 12), inches: totalInches % 12 };
}

export function feetInchesToCm(feet: number, inches: number): number {
  return Math.round((feet * 12 + inches) * 2.54 * 10) / 10;
}

function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}
