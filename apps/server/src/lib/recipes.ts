/** Recipe helpers shared by the kitchen and import routes. */
import { recipeNutrition, resolveGrams, type GramLookup } from '@vigortally/core';
import type { Recipe, recipeInput } from '@vigortally/schema';
import type { z } from 'zod';
import { eq } from 'drizzle-orm';
import type { Database } from '../db/client';
import { recipeCategories, recipes } from '../db/schema';
import { loadFoodData, loadRecipeCategories } from './kitchenData';

export type RecipeRow = typeof recipes.$inferSelect;

/** Adds resolved grams and nutrition per serving, using the household's foods and units. */
export async function withNutrition(
  db: Database,
  householdId: string,
  rows: RecipeRow[],
): Promise<Recipe[]> {
  const foodIds = rows.flatMap((r) => r.ingredients.flatMap((i) => (i.foodId ? [i.foodId] : [])));
  const [{ per100g, grams }, categoryIds] = await Promise.all([
    loadFoodData(db, householdId, foodIds),
    loadRecipeCategories(
      db,
      householdId,
      rows.map((r) => r.id),
    ),
  ]);
  return rows.map((row) => {
    const ingredients = row.ingredients.map((i) => ({
      ...i,
      resolvedGrams: resolveGrams(i, grams),
    }));
    const nutrition = recipeNutrition(
      ingredients.map((i) => ({
        per100g: i.foodId ? (per100g.get(i.foodId) ?? null) : null,
        grams: i.resolvedGrams,
      })),
      row.servings,
    );
    return {
      id: row.id,
      name: row.name,
      servings: row.servings,
      ingredients,
      instructions: row.instructions,
      tags: row.tags,
      sourceUrl: row.sourceUrl,
      nutritionOverride: row.nutritionOverride,
      description: row.description,
      prepMinutes: row.prepMinutes,
      cookMinutes: row.cookMinutes,
      totalMinutes: row.totalMinutes,
      categoryIds: categoryIds.get(row.id) ?? [],
      // A stated value wins: the recipe's nutrition is then known, whatever is linked.
      nutritionPerServing: row.nutritionOverride ?? nutrition.perServing,
      nutritionComplete: row.nutritionOverride != null || nutrition.complete,
    };
  });
}

/** Ingredient amounts for `servings` of a recipe (linked ingredients whose grams resolve). */
export function scaledIngredients(recipe: RecipeRow, servings: number, lookup: GramLookup) {
  const factor = servings / recipe.servings;
  return recipe.ingredients.flatMap((i) => {
    const grams = resolveGrams(i, lookup);
    return i.foodId && grams ? [{ foodId: i.foodId, grams: grams * factor }] : [];
  });
}

type ParsedRecipe = z.output<typeof recipeInput>;

/**
 * Columns to write for a recipe. Optional fields an older client leaves out are not part
 * of `update`, so saving from such a client keeps what is stored.
 */
export function recipeColumns(input: ParsedRecipe) {
  const always = {
    name: input.name,
    servings: input.servings,
    ingredients: input.ingredients,
    instructions: input.instructions,
    tags: input.tags,
    sourceUrl: input.sourceUrl,
  };
  const optional = {
    nutritionOverride: input.nutritionOverride,
    description: input.description,
    prepMinutes: input.prepMinutes,
    cookMinutes: input.cookMinutes,
    totalMinutes: input.totalMinutes,
  };
  const given = Object.fromEntries(
    Object.entries(optional).filter(([, value]) => value !== undefined),
  ) as Partial<{ [K in keyof typeof optional]: Exclude<(typeof optional)[K], undefined> }>;
  return {
    insert: {
      ...always,
      nutritionOverride: input.nutritionOverride ?? null,
      description: input.description ?? '',
      prepMinutes: input.prepMinutes ?? null,
      cookMinutes: input.cookMinutes ?? null,
      totalMinutes: input.totalMinutes ?? null,
    },
    update: { ...always, ...given },
  };
}

/**
 * Inserts or updates a recipe and, when `categoryIds` is given, replaces its categories.
 * Call inside a transaction. Returns undefined when the id belongs to another household.
 * Referenced units and categories must already be checked.
 */
export async function writeRecipe(
  tx: Database,
  householdId: string,
  userId: string,
  input: ParsedRecipe,
): Promise<RecipeRow | undefined> {
  const columns = recipeColumns(input);
  const [row] = await tx
    .insert(recipes)
    .values({ id: input.id, householdId, createdBy: userId, ...columns.insert })
    .onConflictDoUpdate({
      target: recipes.id,
      set: { ...columns.update, updatedAt: new Date() },
      setWhere: eq(recipes.householdId, householdId),
    })
    .returning();
  if (!row) return undefined;
  if (input.categoryIds !== undefined) {
    await tx.delete(recipeCategories).where(eq(recipeCategories.recipeId, row.id));
    const unique = [...new Set(input.categoryIds)];
    if (unique.length > 0) {
      await tx
        .insert(recipeCategories)
        .values(unique.map((categoryId) => ({ recipeId: row.id, categoryId })));
    }
  }
  return row;
}
