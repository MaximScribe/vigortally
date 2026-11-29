import { describe, expect, test } from 'vitest';
import {
  ageFromBirthYear,
  calculateTargets,
  cmToFeetInches,
  feetInchesToCm,
  goalFor,
  restingEnergy,
} from './targets';
import { displayPace } from './units';

describe('calculateTargets', () => {
  test('losing weight at a moderate pace', () => {
    // BMR = 10·80 + 6.25·180 − 5·30 + 5 = 1780; TDEE = 1780 · 1.55 = 2759; −550 for 0.5 kg/week.
    const result = calculateTargets({
      sex: 'male',
      age: 30,
      heightCm: 180,
      weightKg: 80,
      activityLevel: 'moderate',
      goal: 'lose',
      targetWeightKg: 75,
      paceKgPerWeek: 0.5,
    });
    expect(result).toEqual({
      kcal: 2210,
      protein: 150, // 2.0 g × 75 kg goal weight
      fat: 61, // 25 % of 2210 kcal
      carbs: 265, // the rest: (2210 − 600 − 549) / 4
      waterMl: 2750,
      bmr: 1780,
      tdee: 2759,
      adjustment: -550,
      limitedByMinimum: false,
      weeksToGoal: 10,
    });
  });

  test('never goes below the resting energy', () => {
    // BMR = 600 + 1031.25 − 125 − 161 = 1345.25; 1 kg/week would leave 514 kcal.
    const result = calculateTargets({
      sex: 'female',
      age: 25,
      heightCm: 165,
      weightKg: 60,
      activityLevel: 'sedentary',
      goal: 'lose',
      targetWeightKg: 55,
      paceKgPerWeek: 1,
    });
    expect(result.kcal).toBe(1350);
    expect(result.limitedByMinimum).toBe(true);
    expect(result.protein * 4 + result.carbs * 4 + result.fat * 9).toBeCloseTo(1350, -1);
  });

  test('maintaining with unspecified sex uses the average constant', () => {
    const result = calculateTargets({
      sex: 'unspecified',
      age: 40,
      heightCm: 170,
      weightKg: 70,
      activityLevel: 'active',
      goal: 'maintain',
      targetWeightKg: null,
      paceKgPerWeek: 0.5, // ignored when maintaining
    });
    expect(result.bmr).toBe(1485); // 700 + 1062.5 − 200 − 78
    expect(result.kcal).toBe(2560); // 1484.5 · 1.725
    expect(result.adjustment).toBe(0);
    expect(result.protein).toBe(112); // 1.6 g × 70 kg
    expect(result.weeksToGoal).toBeNull();
  });

  test('gaining weight adds calories', () => {
    const result = calculateTargets({
      sex: 'male',
      age: 22,
      heightCm: 175,
      weightKg: 65,
      activityLevel: 'very_active',
      goal: 'gain',
      targetWeightKg: 70,
      paceKgPerWeek: 0.25,
    });
    expect(result.adjustment).toBe(275);
    expect(result.kcal).toBe(3390); // 1638.75 · 1.9 + 275
    expect(result.protein).toBe(117); // 1.8 g × 65 kg
    expect(result.weeksToGoal).toBe(20);
  });

  test('macros add up to the calories', () => {
    for (const weightKg of [50, 75, 110, 150]) {
      const r = calculateTargets({
        sex: 'female',
        age: 35,
        heightCm: 168,
        weightKg,
        activityLevel: 'light',
        goal: 'lose',
        targetWeightKg: weightKg - 10,
        paceKgPerWeek: 0.5,
      });
      expect(Math.abs(r.protein * 4 + r.carbs * 4 + r.fat * 9 - r.kcal)).toBeLessThan(10);
      expect(r.carbs).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('helpers', () => {
  test('resting energy follows Mifflin-St Jeor', () => {
    expect(restingEnergy({ sex: 'male', age: 30, heightCm: 180, weightKg: 80 })).toBe(1780);
  });

  test('age from birth year', () => {
    expect(ageFromBirthYear(1996, new Date('2026-11-29'))).toBe(30);
  });

  test('goal from current and target weight', () => {
    expect(goalFor(80, 75)).toBe('lose');
    expect(goalFor(80, 80.3)).toBe('maintain');
    expect(goalFor(65, 70)).toBe('gain');
  });

  test('paces keep quarter kilograms', () => {
    expect(displayPace(0.25, 'metric')).toEqual({ value: 0.25, unit: 'kg' });
    expect(displayPace(0.75, 'metric')).toEqual({ value: 0.75, unit: 'kg' });
    expect(displayPace(0.5, 'imperial')).toEqual({ value: 1.1, unit: 'lb' });
  });

  test('feet and inches round-trip', () => {
    expect(cmToFeetInches(180)).toEqual({ feet: 5, inches: 11 });
    expect(feetInchesToCm(5, 11)).toBe(180.3);
  });
});
