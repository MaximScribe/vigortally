/** Kitchen queries shared by the kitchen, plan rule and import routes. */
import { tagFilter, type MealPlanEntry, type MealPlanRule } from '@vigortally/schema';
import { and, eq, gte, lte } from 'drizzle-orm';
import type { Database } from '../db/client';
import { mealPlanEntries, mealPlanRules, recipes } from '../db/schema';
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
  return rows.map((r) => ({ ...r, categoryIds: [] }));
}

/** Stored plan entries between `from` and `to` (inclusive), with the recipe name. */
export async function listPlanEntries(
  db: Database,
  householdId: string,
  from: string,
  to: string,
): Promise<MealPlanEntry[]> {
  const rows = await db
    .select({ entry: mealPlanEntries, recipeName: recipes.name })
    .from(mealPlanEntries)
    .innerJoin(recipes, eq(recipes.id, mealPlanEntries.recipeId))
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
    servings: entry.servings,
    recipeName,
  }));
}
