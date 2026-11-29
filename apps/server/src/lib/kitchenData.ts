/** Kitchen queries shared by the kitchen, plan rule and import routes. */
import { randomUUID } from 'node:crypto';
import { defaultUnits, type GramLookup } from '@vigortally/core';
import {
  tagFilter,
  type MealPlanEntry,
  type MealPlanRule,
  type Nutrients,
  type Unit,
} from '@vigortally/schema';
import { and, count, eq, gte, inArray, lte } from 'drizzle-orm';
import type { Database } from '../db/client';
import {
  categories,
  foods,
  mealPlanEntries,
  mealPlanRules,
  recipeCategories,
  recipes,
  units,
} from '../db/schema';
import type { RuleRecipe } from './mealRules';

type RuleRow = typeof mealPlanRules.$inferSelect;

export function ruleFromRow(row: RuleRow): MealPlanRule {
  return {
    id: row.id,
    dayOfWeek: row.dayOfWeek,
    meal: row.meal,
    kind: row.kind,
    tagFilter: tagFilter.parse(row.tagFilter ?? {}),
    categoryIds: row.categoryIds,
    recipeIds: row.recipeIds,
    servings: row.servings,
    active: row.active,
  };
}

export async function loadRules(db: Database, householdId: string): Promise<MealPlanRule[]> {
  const rows = await db
    .select()
    .from(mealPlanRules)
    .where(eq(mealPlanRules.householdId, householdId))
    .orderBy(mealPlanRules.dayOfWeek, mealPlanRules.meal);
  return rows.map(ruleFromRow);
}

/** The household's recipes with what rules filter on. */
export async function loadRuleRecipes(db: Database, householdId: string): Promise<RuleRecipe[]> {
  const rows = await db
    .select({
      id: recipes.id,
      name: recipes.name,
      servings: recipes.servings,
      tags: recipes.tags,
    })
    .from(recipes)
    .where(eq(recipes.householdId, householdId));
  const byRecipe = await loadRecipeCategories(db, householdId);
  return rows.map((r) => ({ ...r, categoryIds: byRecipe.get(r.id) ?? [] }));
}

/** Category ids per recipe, for `recipeIds` or (without it) every recipe of the household. */
export async function loadRecipeCategories(
  db: Database,
  householdId: string,
  recipeIds?: readonly string[],
): Promise<Map<string, string[]>> {
  if (recipeIds && recipeIds.length === 0) return new Map();
  const rows = await db
    .select({ recipeId: recipeCategories.recipeId, categoryId: recipeCategories.categoryId })
    .from(recipeCategories)
    .innerJoin(categories, eq(categories.id, recipeCategories.categoryId))
    .where(
      and(
        eq(categories.householdId, householdId),
        recipeIds ? inArray(recipeCategories.recipeId, [...recipeIds]) : undefined,
      ),
    )
    .orderBy(categories.name);
  const map = new Map<string, string[]>();
  for (const r of rows) map.set(r.recipeId, [...(map.get(r.recipeId) ?? []), r.categoryId]);
  return map;
}

/** Ids from `ids` that aren't categories of the household. */
export async function unknownCategories(db: Database, householdId: string, ids: readonly string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.householdId, householdId), inArray(categories.id, unique)));
  const known = new Set(rows.map((r) => r.id));
  return unique.filter((id) => !known.has(id));
}

/** Stored plan entries between `from` and `to` (inclusive), with the recipe name (or label). */
export async function listPlanEntries(
  db: Database,
  householdId: string,
  from: string,
  to: string,
): Promise<MealPlanEntry[]> {
  const rows = await db
    .select({ entry: mealPlanEntries, recipeName: recipes.name })
    .from(mealPlanEntries)
    .leftJoin(recipes, eq(recipes.id, mealPlanEntries.recipeId))
    .where(
      and(
        eq(mealPlanEntries.householdId, householdId),
        gte(mealPlanEntries.date, from),
        lte(mealPlanEntries.date, to),
      ),
    )
    .orderBy(mealPlanEntries.date, mealPlanEntries.createdAt);
  return rows.map(({ entry, recipeName }) => ({
    id: entry.id,
    date: entry.date,
    meal: entry.meal,
    recipeId: entry.recipeId,
    label: entry.label,
    servings: entry.servings,
    recipeName: recipeName ?? entry.label,
  }));
}

/**
 * Gives a household the default units the first time it needs units. Only runs while the
 * household has none, so units someone deleted on purpose don't come back.
 */
export async function ensureUnits(db: Database, householdId: string): Promise<void> {
  const [row] = await db
    .select({ n: count() })
    .from(units)
    .where(eq(units.householdId, householdId));
  if ((row?.n ?? 0) > 0) return;
  await db
    .insert(units)
    .values(defaultUnits.map((u) => ({ id: randomUUID(), householdId, ...u })))
    // A parallel request seeded first; the unique name index keeps one of each.
    .onConflictDoNothing();
}

export async function loadUnits(db: Database, householdId: string): Promise<Unit[]> {
  return db
    .select({ id: units.id, name: units.name, gramsDefault: units.gramsDefault })
    .from(units)
    .where(eq(units.householdId, householdId))
    .orderBy(units.createdAt, units.name);
}

export interface FoodData {
  per100g: Map<string, Nutrients>;
  /** Everything needed to turn quantity + unit into grams. */
  grams: GramLookup;
}

/** Nutrients and serving sizes of the household's foods in `foodIds`, and its units. */
export async function loadFoodData(
  db: Database,
  householdId: string,
  foodIds: readonly string[],
): Promise<FoodData> {
  const unique = [...new Set(foodIds)];
  const [foodRows, unitRows] = await Promise.all([
    unique.length
      ? db
          .select({ id: foods.id, per100g: foods.per100g, servings: foods.servings })
          .from(foods)
          .where(and(eq(foods.householdId, householdId), inArray(foods.id, unique)))
      : Promise.resolve([]),
    loadUnits(db, householdId),
  ]);
  return {
    per100g: new Map(foodRows.map((f) => [f.id, f.per100g])),
    grams: {
      units: new Map(unitRows.map((u) => [u.id, u])),
      servings: new Map(foodRows.map((f) => [f.id, f.servings])),
    },
  };
}

/** Ids from `ids` that aren't units of the household. */
export async function unknownUnits(db: Database, householdId: string, ids: readonly string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await db
    .select({ id: units.id })
    .from(units)
    .where(and(eq(units.householdId, householdId), inArray(units.id, unique)));
  const known = new Set(rows.map((r) => r.id));
  return unique.filter((id) => !known.has(id));
}
