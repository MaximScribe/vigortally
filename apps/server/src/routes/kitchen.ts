import { randomUUID } from 'node:crypto';
import {
  addDays,
  computeShoppingList,
  nextWeekday,
  resolveGrams,
  stockFromEvents,
  today as todayIso,
  type StockEvent,
} from '@vigortally/core';
import {
  importRecipeInput,
  isoDate,
  mealPlanEntryInput,
  purchaseInput,
  recipeInput,
  shoppingExtraInput,
  type MealPlanEntry,
  type ShoppingList,
} from '@vigortally/schema';
import { and, eq, gte, inArray, isNotNull, lte } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../context';
import {
  diaryEntries,
  foods,
  mealPlanEntries,
  purchases,
  recipes,
  shoppingExtras,
  users,
} from '../db/schema';
import { fail, notFound } from '../http/errors';
import { pathId } from '../http/params';
import { readBody, readQuery } from '../http/validate';
import { listPlanEntries, loadFoodData, unknownCategories, unknownUnits } from '../lib/kitchenData';
import { scaledIngredients, withNutrition, writeRecipe } from '../lib/recipes';
import { fetchRecipe, isAllowedUrl } from '../lib/recipeImport';
import type { RecipeResolver } from './nutrition';

/** Lets the diary log recipes by serving. */
export const resolveRecipe: RecipeResolver = async (db, householdId, recipeId) => {
  const [row] = await db
    .select()
    .from(recipes)
    .where(and(eq(recipes.id, recipeId), eq(recipes.householdId, householdId)));
  if (!row) return null;
  const [recipe] = await withNutrition(db, householdId, [row]);
  return { name: recipe!.name, perServing: recipe!.nutritionPerServing };
};

export function kitchenRoutes() {
  const app = new Hono<AppEnv>();

  // ---- recipes ----------------------------------------------------------------------

  app.get('/recipes', async (c) => {
    const rows = await c.var.db
      .select()
      .from(recipes)
      .where(eq(recipes.householdId, c.var.user.householdId))
      .orderBy(recipes.name);
    return c.json(await withNutrition(c.var.db, c.var.user.householdId, rows));
  });

  app.get('/recipes/:id', async (c) => {
    const id = pathId(c);
    const [row] = await c.var.db
      .select()
      .from(recipes)
      .where(and(eq(recipes.id, id), eq(recipes.householdId, c.var.user.householdId)));
    if (!row) notFound('Recipe not found');
    const [recipe] = await withNutrition(c.var.db, c.var.user.householdId, [row]);
    return c.json(recipe);
  });

  app.put('/recipes/:id', async (c) => {
    const id = pathId(c);
    const input = await readBody(c, recipeInput);
    if (input.id !== id) fail(400, 'id_mismatch');
    const householdId = c.var.user.householdId;
    const unitIds = input.ingredients.flatMap((i) => (i.unitId ? [i.unitId] : []));
    const missingUnits = await unknownUnits(c.var.db, householdId, unitIds);
    if (missingUnits.length > 0) {
      fail(400, 'unknown_unit', `Unit not found: ${missingUnits.join(', ')}`);
    }
    const missingCategories = await unknownCategories(
      c.var.db,
      householdId,
      input.categoryIds ?? [],
    );
    if (missingCategories.length > 0) {
      fail(400, 'unknown_category', `Category not found: ${missingCategories.join(', ')}`);
    }
    const row = await c.var.db.transaction((tx) =>
      writeRecipe(tx, householdId, c.var.user.id, input),
    );
    if (!row) fail(409, 'id_conflict');
    const [recipe] = await withNutrition(c.var.db, c.var.user.householdId, [row]);
    return c.json(recipe);
  });

  app.delete('/recipes/:id', async (c) => {
    const id = pathId(c);
    await c.var.db
      .delete(recipes)
      .where(and(eq(recipes.id, id), eq(recipes.householdId, c.var.user.householdId)));
    return c.body(null, 204);
  });

  /** Reads a recipe from a web page. Returns a draft; nothing is saved. */
  app.post('/recipes/import', async (c) => {
    const { url } = await readBody(c, importRecipeInput);
    const parsed = new URL(url);
    if (!isAllowedUrl(parsed)) fail(400, 'url_not_allowed', 'Only public web addresses work');
    let imported;
    try {
      imported = await fetchRecipe(parsed.toString(), c.var.deps.fetch);
    } catch (error) {
      fail(502, 'import_failed', `Couldn't load the page: ${(error as Error).message}`);
    }
    if (!imported) {
      fail(422, 'no_recipe_found', "That page doesn't contain recipe data we can read");
    }
    return c.json({
      id: randomUUID(),
      name: imported.name,
      servings: imported.servings,
      ingredients: imported.ingredients.map((i) => ({ foodId: null, ...i })),
      instructions: imported.instructions,
      tags: imported.tags,
      sourceUrl: parsed.toString(),
    });
  });

  // ---- meal plan ----------------------------------------------------------------------

  app.get('/meal-plan', async (c) => {
    const q = readQuery(c, z.object({ from: isoDate, to: isoDate }));
    return c.json(await listPlanEntries(c.var.db, c.var.user.householdId, q.from, q.to));
  });

  app.put('/meal-plan/:id', async (c) => {
    const id = pathId(c);
    const input = await readBody(c, mealPlanEntryInput);
    if (input.id !== id) fail(400, 'id_mismatch');
    const householdId = c.var.user.householdId;
    const recipeId = input.recipeId ?? null;
    let recipeName = input.label;
    if (recipeId) {
      const [recipe] = await c.var.db
        .select({ name: recipes.name })
        .from(recipes)
        .where(and(eq(recipes.id, recipeId), eq(recipes.householdId, householdId)));
      if (!recipe) fail(400, 'unknown_recipe', 'Recipe not found');
      recipeName = recipe.name;
    }
    const fields = {
      date: input.date,
      meal: input.meal,
      recipeId,
      label: input.label,
      servings: input.servings,
    };
    const [row] = await c.var.db
      .insert(mealPlanEntries)
      .values({ id, householdId, ...fields })
      .onConflictDoUpdate({
        target: mealPlanEntries.id,
        set: fields,
        setWhere: eq(mealPlanEntries.householdId, householdId),
      })
      .returning();
    if (!row) fail(409, 'id_conflict');
    return c.json({ ...input, recipeId, recipeName } satisfies MealPlanEntry);
  });

  app.delete('/meal-plan/:id', async (c) => {
    const id = pathId(c);
    await c.var.db
      .delete(mealPlanEntries)
      .where(
        and(eq(mealPlanEntries.id, id), eq(mealPlanEntries.householdId, c.var.user.householdId)),
      );
    return c.body(null, 204);
  });

  // ---- shopping list -----------------------------------------------------------------------

  app.get('/shopping-list', async (c) => {
    const q = readQuery(c, z.object({ today: isoDate.optional() }));
    const db = c.var.db;
    const householdId = c.var.user.householdId;
    const today = q.today ?? todayIso();
    // Plan from today up to the next shopping day after today.
    const until = nextWeekday(addDays(today, 1), c.var.user.profile.shoppingDay);

    const [allRecipes, plan, bought, eaten, extras] = await Promise.all([
      db.select().from(recipes).where(eq(recipes.householdId, householdId)),
      db
        .select()
        .from(mealPlanEntries)
        .where(
          and(
            eq(mealPlanEntries.householdId, householdId),
            gte(mealPlanEntries.date, today),
            lte(mealPlanEntries.date, until),
          ),
        ),
      db.select().from(purchases).where(eq(purchases.householdId, householdId)),
      db
        .select({
          date: diaryEntries.date,
          foodId: diaryEntries.foodId,
          recipeId: diaryEntries.recipeId,
          grams: diaryEntries.grams,
          servings: diaryEntries.servings,
          createdAt: diaryEntries.createdAt,
        })
        .from(diaryEntries)
        .innerJoin(users, eq(users.id, diaryEntries.userId))
        .where(eq(users.householdId, householdId)),
      db
        .select()
        .from(shoppingExtras)
        .where(eq(shoppingExtras.householdId, householdId))
        .orderBy(shoppingExtras.createdAt),
    ]);
    const recipesById = new Map(allRecipes.map((r) => [r.id, r]));
    const { grams: lookup } = await loadFoodData(
      db,
      householdId,
      allRecipes.flatMap((r) => r.ingredients.flatMap((i) => (i.foodId ? [i.foodId] : []))),
    );

    // Stock: purchases minus what the household logged eating, as a running balance.
    const events: StockEvent[] = bought.map((p) => ({
      foodId: p.foodId,
      grams: p.grams,
      at: p.purchasedAt.toISOString(),
    }));
    for (const entry of eaten) {
      const at = entry.createdAt.toISOString();
      if (entry.foodId && entry.grams) {
        events.push({ foodId: entry.foodId, grams: -entry.grams, at });
      } else if (entry.recipeId) {
        const recipe = recipesById.get(entry.recipeId);
        if (!recipe) continue;
        for (const i of scaledIngredients(recipe, entry.servings ?? 1, lookup)) {
          events.push({ foodId: i.foodId, grams: -i.grams, at });
        }
      }
    }

    // Planned meals already logged that day are eaten, not still needed.
    const loggedMeals = new Set(
      eaten.filter((e) => e.recipeId).map((e) => `${e.date}|${e.recipeId}`),
    );
    const stillPlanned = plan.filter((p) => !loggedMeals.has(`${p.date}|${p.recipeId}`));
    const plannedMeals = stillPlanned.flatMap((p) => {
      // Label-only entries ("leftovers") need nothing from the shop.
      const recipe = p.recipeId ? recipesById.get(p.recipeId) : undefined;
      return recipe
        ? [{ date: p.date, ingredients: scaledIngredients(recipe, p.servings, lookup) }]
        : [];
    });

    // What the list can't cover: unlinked ingredients or amounts that don't resolve to grams.
    const unresolved = new Map<string, ShoppingList['unresolved'][number]>();
    for (const p of stillPlanned) {
      const recipe = p.recipeId ? recipesById.get(p.recipeId) : undefined;
      if (!recipe) continue;
      for (const i of recipe.ingredients) {
        if (i.foodId && resolveGrams(i, lookup)) continue;
        const key = `${recipe.id}|${i.text}`;
        if (!unresolved.has(key)) {
          unresolved.set(key, { recipeId: recipe.id, recipeName: recipe.name, text: i.text });
        }
      }
    }

    const result = computeShoppingList({
      today,
      until,
      plannedMeals,
      purchasedGrams: stockFromEvents(events),
      consumedGrams: new Map(),
    });

    const foodIds = result.items.map((i) => i.foodId);
    const names = foodIds.length
      ? await db
          .select({ id: foods.id, name: foods.name })
          .from(foods)
          .where(and(eq(foods.householdId, householdId), inArray(foods.id, foodIds)))
      : [];
    const nameById = new Map(names.map((n) => [n.id, n.name]));

    const list: ShoppingList = {
      from: today,
      until,
      items: result.items
        .map((i) => ({
          foodId: i.foodId,
          name: nameById.get(i.foodId) ?? 'Unknown food',
          gramsToBuy: i.gramsToBuy,
          gramsNeeded: Math.round(i.gramsNeeded),
          gramsInStock: Math.round(i.gramsInStock),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      extras: extras.map((e) => ({ id: e.id, text: e.text, done: e.done })),
      coveredUntil: result.coveredUntil,
      daysUntilShopping: result.daysUntilShopping,
      unresolved: [...unresolved.values()].sort(
        (a, b) => a.recipeName.localeCompare(b.recipeName) || a.text.localeCompare(b.text),
      ),
    };
    return c.json(list);
  });

  /** Ticking an item off the list records that it was bought. */
  app.put('/purchases/:id', async (c) => {
    const id = pathId(c);
    const input = await readBody(c, purchaseInput);
    if (input.id !== id) fail(400, 'id_mismatch');
    const householdId = c.var.user.householdId;
    const [food] = await c.var.db
      .select({ id: foods.id })
      .from(foods)
      .where(and(eq(foods.id, input.foodId), eq(foods.householdId, householdId)));
    if (!food) fail(400, 'unknown_food', 'Food not found');
    await c.var.db
      .insert(purchases)
      .values({ id, householdId, foodId: input.foodId, grams: input.grams })
      .onConflictDoNothing();
    return c.json(input);
  });

  app.delete('/purchases/:id', async (c) => {
    const id = pathId(c);
    await c.var.db
      .delete(purchases)
      .where(and(eq(purchases.id, id), eq(purchases.householdId, c.var.user.householdId)));
    return c.body(null, 204);
  });

  app.put('/shopping-extras/:id', async (c) => {
    const id = pathId(c);
    const input = await readBody(c, shoppingExtraInput);
    if (input.id !== id) fail(400, 'id_mismatch');
    const householdId = c.var.user.householdId;
    const [row] = await c.var.db
      .insert(shoppingExtras)
      .values({ id, householdId, text: input.text, done: input.done })
      .onConflictDoUpdate({
        target: shoppingExtras.id,
        set: { text: input.text, done: input.done },
        setWhere: eq(shoppingExtras.householdId, householdId),
      })
      .returning();
    if (!row) fail(409, 'id_conflict');
    return c.json(input);
  });

  /** Clears ticked-off extras. */
  app.delete('/shopping-extras', async (c) => {
    await c.var.db
      .delete(shoppingExtras)
      .where(
        and(
          eq(shoppingExtras.householdId, c.var.user.householdId),
          eq(shoppingExtras.done, true),
          isNotNull(shoppingExtras.id),
        ),
      );
    return c.body(null, 204);
  });

  app.delete('/shopping-extras/:id', async (c) => {
    const id = pathId(c);
    await c.var.db
      .delete(shoppingExtras)
      .where(
        and(eq(shoppingExtras.id, id), eq(shoppingExtras.householdId, c.var.user.householdId)),
      );
    return c.body(null, 204);
  });

  return app;
}
