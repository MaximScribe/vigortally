import { z } from 'zod';
import { id, isoDate } from './common';
import { nutrients, planMeal } from './nutrition';

export const ingredient = z.object({
  /** Linked food. Unlinked ingredients still show in the recipe but can't be tracked. */
  foodId: id.nullable().default(null),
  /** Free text as written in the recipe ("2 onions, diced"). */
  text: z.string().trim().min(1).max(200),
  /** Amount in grams, needed for nutrition and the shopping list. */
  grams: z.number().positive().max(100000).nullable().default(null),
  /**
   * Structured amount ("1" + tbsp). Used for grams when `grams` is null: through the food's
   * serving of the same name, else the unit's default. Optional; older clients omit it.
   */
  quantity: z.number().positive().max(100000).nullable().optional(),
  unitId: id.nullable().optional(),
});
export type Ingredient = z.infer<typeof ingredient>;

/** An ingredient as returned with a recipe. */
export const recipeIngredient = ingredient.extend({
  /** `grams`, or the grams worked out from quantity and unit; null when untracked. */
  resolvedGrams: z.number().nullable(),
});
export type RecipeIngredient = z.infer<typeof recipeIngredient>;

/** A recipe category, shared by the household. Plan rules can filter on categories. */
export const categoryInput = z.object({
  id,
  name: z.string().trim().min(1).max(60),
  colour: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #3a95e9')
    .nullable()
    .default(null),
});
export type CategoryInput = z.input<typeof categoryInput>;
export const category = categoryInput;
export type Category = z.infer<typeof category>;

/** A unit for ingredient amounts, shared by the household. */
export const unitInput = z.object({
  id,
  name: z.string().trim().min(1).max(30),
  /** Grams per unit when the food has no serving of this name; null = no default. */
  gramsDefault: z.number().positive().max(100000).nullable().default(null),
});
export type UnitInput = z.input<typeof unitInput>;
export const unit = unitInput;
export type Unit = z.infer<typeof unit>;

/** Up to two days. */
const minutes = z.number().int().min(0).max(2880);

export const recipeInput = z.object({
  id,
  name: z.string().trim().min(1).max(120),
  servings: z.number().positive().max(100),
  ingredients: z.array(ingredient).max(100),
  instructions: z.string().max(20000).default(''),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).default([]),
  sourceUrl: z.url().nullable().default(null),
  /**
   * Nutrition per serving stated directly (an import from a source without a food
   * database). Takes precedence over the values from linked ingredients; null clears it.
   * Left out, the stored value stays as it is.
   */
  nutritionOverride: nutrients.nullable().optional(),
  // Metadata. Optional and without defaults: left out, the stored values stay.
  description: z.string().trim().max(2000).optional(),
  prepMinutes: minutes.nullable().optional(),
  cookMinutes: minutes.nullable().optional(),
  totalMinutes: minutes.nullable().optional(),
  /** Categories of the household. Left out, the stored ones stay; [] removes all. */
  categoryIds: z.array(id).max(50).optional(),
});
export type RecipeInput = z.input<typeof recipeInput>;

export const recipe = recipeInput.extend({
  ingredients: z.array(recipeIngredient),
  nutritionOverride: nutrients.nullable(),
  description: z.string(),
  prepMinutes: minutes.nullable(),
  cookMinutes: minutes.nullable(),
  totalMinutes: minutes.nullable(),
  categoryIds: z.array(id),
  /** Per serving: the override if set, else from linked ingredients. */
  nutritionPerServing: nutrients,
  /** False when some ingredients are not linked to a food or have no amount (and no override). */
  nutritionComplete: z.boolean(),
});
export type Recipe = z.infer<typeof recipe>;

export const importRecipeInput = z.object({ url: z.url() });

const mealPlanEntryFields = z.object({
  id,
  date: isoDate,
  meal: planMeal,
  /** The recipe to cook. Leave out (or null) for a note such as "leftovers". */
  recipeId: id.nullable().optional(),
  /** Free text for entries without a recipe. */
  label: z.string().trim().max(120).default(''),
  servings: z.number().positive().max(100),
});

/** A plan entry: either a recipe or a label, never both. */
export const mealPlanEntryInput = mealPlanEntryFields.refine(
  (entry) => Boolean(entry.recipeId) !== Boolean(entry.label),
  { message: 'Give exactly one of recipeId or label', path: ['recipeId'] },
);
export type MealPlanEntryInput = z.input<typeof mealPlanEntryInput>;
export const mealPlanEntry = mealPlanEntryFields.extend({
  recipeId: id.nullable(),
  label: z.string(),
  /** The recipe's name, or the label for entries without a recipe. */
  recipeName: z.string(),
});
export type MealPlanEntry = z.infer<typeof mealPlanEntry>;

// ---- recurring plan rules ---------------------------------------------------------------

const ruleTag = z.string().trim().min(1).max(30);

/**
 * Tag conditions of a `filter` rule, compared case-insensitively: the recipe has every tag
 * in `all`, at least one in `any` (when `any` isn't empty) and none in `none`.
 */
export const tagFilter = z.object({
  all: z.array(ruleTag).max(20).default([]),
  any: z.array(ruleTag).max(20).default([]),
  none: z.array(ruleTag).max(20).default([]),
});
export type TagFilter = z.infer<typeof tagFilter>;

export const mealPlanRuleKind = z.enum(['filter', 'fixed']);
export type MealPlanRuleKind = z.infer<typeof mealPlanRuleKind>;

const mealPlanRuleFields = z.object({
  id,
  /** 1 = Monday … 7 = Sunday. */
  dayOfWeek: z.number().int().min(1).max(7),
  meal: planMeal,
  /** `filter` picks a matching recipe; `fixed` rotates through `recipeIds` week by week. */
  kind: mealPlanRuleKind.default('filter'),
  tagFilter: tagFilter.prefault({}),
  /** Recipe must be in at least one of these categories (empty = any category). */
  categoryIds: z.array(id).max(50).default([]),
  /** The rotation for `fixed` rules, in order. */
  recipeIds: z.array(id).max(50).default([]),
  /** Servings to plan; null uses the recipe's own servings. */
  servings: z.number().positive().max(100).nullable().default(null),
  active: z.boolean().default(true),
});

export const mealPlanRuleInput = mealPlanRuleFields.refine(
  (rule) => rule.kind !== 'fixed' || rule.recipeIds.length > 0,
  { message: 'A fixed rule needs at least one recipe', path: ['recipeIds'] },
);
export type MealPlanRuleInput = z.input<typeof mealPlanRuleInput>;
export const mealPlanRule = mealPlanRuleFields;
export type MealPlanRule = z.infer<typeof mealPlanRule>;

/** An item of the virtual plan: a stored entry or a suggestion from a rule. */
export const planItem = mealPlanEntry.extend({
  source: z.enum(['entry', 'rule']),
  /** The rule that suggested it; null for stored entries. */
  ruleId: id.nullable(),
});
export type PlanItem = z.infer<typeof planItem>;

export const applyRulesInput = z.object({
  /** First day to fill; defaults to today. */
  from: isoDate.optional(),
  /** Day after the last one to fill (exclusive); defaults to 28 days after `from`. */
  until: isoDate.optional(),
  /** Report what would be created without writing anything. */
  dryRun: z.boolean().default(false),
});
export type ApplyRulesInput = z.input<typeof applyRulesInput>;

export const applyRulesResult = z.object({
  from: isoDate,
  until: isoDate,
  dryRun: z.boolean(),
  /** Entries written (or that would be written on a dry run). */
  created: z.number().int(),
  /** Slots left alone because they already have an entry. */
  skipped: z.number().int(),
  /** Slots with an active rule but no matching recipe. */
  unfilled: z.array(z.object({ date: isoDate, meal: planMeal, ruleId: id })),
  /** The new entries, grouped by day. */
  days: z.array(z.object({ date: isoDate, entries: z.array(planItem) })),
});
export type ApplyRulesResult = z.infer<typeof applyRulesResult>;

/** Ticking an item off the shopping list records a purchase. */
export const purchaseInput = z.object({
  id,
  foodId: id,
  grams: z.number().positive().max(100000),
});
export type PurchaseInput = z.infer<typeof purchaseInput>;

/** Things to buy that aren't in any recipe (added by hand). */
export const shoppingExtraInput = z.object({
  id,
  text: z.string().trim().min(1).max(120),
  done: z.boolean().default(false),
});
export type ShoppingExtraInput = z.input<typeof shoppingExtraInput>;
export const shoppingExtra = shoppingExtraInput;
export type ShoppingExtra = z.infer<typeof shoppingExtra>;

export const shoppingItem = z.object({
  foodId: id,
  name: z.string(),
  /** Still needed for the planned meals up to the shopping day. */
  gramsToBuy: z.number(),
  /** Needed in total in the planning window. */
  gramsNeeded: z.number(),
  /** Assumed to be at home (bought minus eaten). */
  gramsInStock: z.number(),
});
export type ShoppingItem = z.infer<typeof shoppingItem>;

export const shoppingList = z.object({
  from: isoDate,
  until: isoDate,
  items: z.array(shoppingItem),
  extras: z.array(shoppingExtra),
  /** Last day the planned meals are covered by what's at home; null if nothing is planned. */
  coveredUntil: isoDate.nullable(),
  /** Days from today until something runs out (0 = shop today). */
  daysUntilShopping: z.number().int().nullable(),
  /**
   * Ingredients of planned meals that can't be on the list: no linked food, or no amount
   * that turns into grams. Shown so they can be bought by hand.
   */
  unresolved: z.array(z.object({ recipeId: id, recipeName: z.string(), text: z.string() })),
});
export type ShoppingList = z.infer<typeof shoppingList>;
