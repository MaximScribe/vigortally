import { z } from 'zod';
import { id } from './common';

export const role = z.enum(['admin', 'member']);
export type Role = z.infer<typeof role>;

export const unitSystem = z.enum(['metric', 'imperial']);
export type UnitSystem = z.infer<typeof unitSystem>;

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const password = z.string().min(8, 'Use at least 8 characters').max(200);
const name = z.string().trim().min(1).max(80);

export const user = z.object({
  id,
  name,
  email: z.string(),
  role,
  householdId: id,
});
export type User = z.infer<typeof user>;

/** First-run setup: creates the server's admin account and household. */
export const setupInput = z.object({
  name,
  email,
  password,
  householdName: z.string().trim().min(1).max(80).default('Home'),
});
export type SetupInput = z.input<typeof setupInput>;

export const loginInput = z.object({
  email,
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginInput>;

/** Admin creates another account in the same household. */
export const createUserInput = z.object({
  name,
  email,
  password,
  role: role.default('member'),
});
export type CreateUserInput = z.input<typeof createUserInput>;

export const changePasswordInput = z.object({
  currentPassword: z.string().min(1),
  newPassword: password,
});
export type ChangePasswordInput = z.infer<typeof changePasswordInput>;

export const setupStatus = z.object({ setupRequired: z.boolean() });
export type SetupStatus = z.infer<typeof setupStatus>;

const targetFields = {
  kcal: z.number().int().min(0).max(10000),
  protein: z.number().min(0).max(1000),
  carbs: z.number().min(0).max(2000),
  fat: z.number().min(0).max(1000),
  waterMl: z.number().int().min(0).max(10000),
};
const shoppingDay = z.number().int().min(0).max(6);

/** Sex for the energy formula; `unspecified` uses the average of both. */
export const sex = z.enum(['female', 'male', 'unspecified']);
export type Sex = z.infer<typeof sex>;

export const activityLevel = z.enum(['sedentary', 'light', 'moderate', 'active', 'very_active']);
export type ActivityLevel = z.infer<typeof activityLevel>;

export const weightGoal = z.enum(['lose', 'maintain', 'gain']);
export type WeightGoal = z.infer<typeof weightGoal>;

/** Answers from onboarding, used to calculate the daily targets. */
export const bodyProfile = z.object({
  sex,
  birthYear: z.number().int().min(1900).max(2100),
  heightCm: z.number().min(100).max(250),
  activityLevel,
  goal: weightGoal,
  /** Null when maintaining. */
  targetWeightKg: z.number().min(20).max(400).nullable(),
  /** Planned change per week; 0 when maintaining. */
  paceKgPerWeek: z.number().min(0).max(1),
});
export type BodyProfile = z.infer<typeof bodyProfile>;

/** `pending` shows onboarding after sign-in; `skipped` and `done` don't. */
export const onboardingState = z.enum(['pending', 'skipped', 'done']);
export type OnboardingState = z.infer<typeof onboardingState>;

/** Personal settings stored with the user. */
export const profile = z.object({
  units: unitSystem.default('metric'),
  /** 0 = Sunday … 6 = Saturday. The shopping list plans up to this day. */
  shoppingDay: shoppingDay.default(6),
  targets: z
    .object({
      kcal: targetFields.kcal.default(2200),
      protein: targetFields.protein.default(140),
      carbs: targetFields.carbs.default(250),
      fat: targetFields.fat.default(70),
      waterMl: targetFields.waterMl.default(2500),
    })
    .prefault({}),
  body: bodyProfile.nullable().default(null),
  onboarding: onboardingState.default('pending'),
});
export type Profile = z.infer<typeof profile>;

/**
 * A partial profile update. Unlike `profile.partial()`, it has no defaults, so fields the
 * update doesn't mention stay as they are.
 */
export const profileInput = z.object({
  units: unitSystem.optional(),
  shoppingDay: shoppingDay.optional(),
  targets: z.object(targetFields).partial().optional(),
  /** Replaces the stored answers as a whole. */
  body: bodyProfile.nullable().optional(),
  onboarding: onboardingState.optional(),
});
export type ProfileInput = z.input<typeof profileInput>;

export const device = z.object({
  id,
  name: z.string(),
  /** `web` for browser sessions, `device` for paired companion apps. */
  kind: z.enum(['web', 'device']),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  current: z.boolean(),
});
export type Device = z.infer<typeof device>;

export const pairingCode = z.object({
  code: z.string(),
  expiresAt: z.string(),
  /** Deep link encoded in the QR code. */
  link: z.string(),
  serverUrl: z.string(),
});
export type PairingCode = z.infer<typeof pairingCode>;

export const pairInput = z.object({
  code: z.string().trim().min(6).max(32),
  deviceName: z.string().trim().min(1).max(80),
});
export type PairInput = z.infer<typeof pairInput>;

export const pairResult = z.object({ token: z.string(), user });
export type PairResult = z.infer<typeof pairResult>;
