/** Recipe helpers shared by the kitchen and import routes. */
import { recipeNutrition, resolveGrams, type GramLookup } from '@vigortally/core';
import type { Recipe } from '@vigortally/schema';
import type { Database } from '../db/client';
import type { recipes } from '../db/schema';
import { loadFoodData } from './kitchenData';

export type RecipeRow = typeof recipes.$inferSelect;

/** Adds resolved grams and nutrition per serving, using the household's foods and units. */
export async function withNutrition(
  db: Database,
  householdId: string,
  rows: RecipeRow[],
): Promise<Recipe[]> {
  const foodIds = rows.flatMap((r) => r.ingredients.flatMap((i) => (i.foodId ? [i.foodId] : [])));
  const { per100g, grams } = await loadFoodData(db, householdId, foodIds);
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
      nutritionPerServing: nutrition.perServing,
      nutritionComplete: nutrition.complete,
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
