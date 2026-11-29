import { z } from 'zod';
import {
  categoryInput,
  mealPlanEntryInput,
  mealPlanRuleInput,
  recipeInput,
  unitInput,
} from './kitchen';

/**
 * Bulk import of a Mealie export (POST /api/import/mealie). Ids are client-generated UUIDs,
 * so calling it again updates the same rows instead of adding new ones.
 *
 * Every row has the same shape as the single-item endpoint (PUT /recipes/:id and so on).
 * Rows are checked one by one: a bad row is reported in `errors` and skipped, the rest is
 * written. Sections are processed in the order units, categories, recipes, mealPlan,
 * rules, so later sections can refer to rows of earlier ones.
 */
export const mealieImport = z.object({
  /** Check everything and report the counts without writing. */
  dryRun: z.boolean().default(false),
  units: z.array(unitInput).max(500).default([]),
  categories: z.array(categoryInput).max(500).default([]),
  recipes: z.array(recipeInput).max(5000).default([]),
  mealPlan: z.array(mealPlanEntryInput).max(20000).default([]),
  rules: z.array(mealPlanRuleInput).max(500).default([]),
});
export type MealieImport = z.input<typeof mealieImport>;

/** The envelope the server parses first; rows are then validated one by one. */
export const mealieImportEnvelope = z.object({
  dryRun: z.boolean().default(false),
  units: z.array(z.unknown()).max(500).default([]),
  categories: z.array(z.unknown()).max(500).default([]),
  recipes: z.array(z.unknown()).max(5000).default([]),
  mealPlan: z.array(z.unknown()).max(20000).default([]),
  rules: z.array(z.unknown()).max(500).default([]),
});

export const importSections = ['units', 'categories', 'recipes', 'mealPlan', 'rules'] as const;
export const importSection = z.enum(importSections);
export type ImportSection = z.infer<typeof importSection>;

const sectionCounts = z.object({
  units: z.number().int(),
  categories: z.number().int(),
  recipes: z.number().int(),
  mealPlan: z.number().int(),
  rules: z.number().int(),
});
export type ImportCounts = z.infer<typeof sectionCounts>;

export const mealieImportResult = z.object({
  dryRun: z.boolean(),
  /** New rows (or rows that would be new on a dry run). */
  created: sectionCounts,
  /** Rows that already existed and were overwritten. */
  updated: sectionCounts,
  /** Rows not written; each one is listed in `errors`. */
  skipped: sectionCounts,
  errors: z.array(
    z.object({
      section: importSection,
      /** Position of the row in its section. */
      index: z.number().int(),
      id: z.string().nullable(),
      message: z.string(),
    }),
  ),
});
export type MealieImportResult = z.infer<typeof mealieImportResult>;
export type ImportError = MealieImportResult['errors'][number];
