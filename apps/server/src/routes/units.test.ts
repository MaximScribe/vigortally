import { randomUUID } from 'node:crypto';
import type { Recipe, ShoppingList, Unit } from '@vigortally/schema';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createTestApp } from '../test/app';
import { setUpAdmin, type TestClient } from '../test/client';

let ctx: Awaited<ReturnType<typeof createTestApp>>;
let client: TestClient;

beforeEach(async () => {
  ctx = await createTestApp();
  client = await setUpAdmin(ctx.app);
});
afterEach(() => ctx.close());

async function units() {
  const res = await client.get<Unit[]>('/api/units');
  expect(res.status).toBe(200);
  return res.body;
}
const byName = (list: Unit[], name: string) => list.find((u) => u.name === name)!;

async function oats(servings: { label: string; grams: number }[] = []) {
  const id = randomUUID();
  await client.put(`/api/foods/${id}`, {
    id,
    name: 'Oats',
    per100g: { kcal: 400, protein: 12, carbs: 60, fat: 8 },
    servings,
  });
  return id;
}

async function recipe(ingredients: unknown[], servings = 1) {
  const id = randomUUID();
  const res = await client.put<Recipe>(`/api/recipes/${id}`, {
    id,
    name: 'Porridge',
    servings,
    ingredients,
  });
  return res;
}

describe('units', () => {
  test('a household starts with the usual units', async () => {
    const list = await units();
    expect(list.map((u) => u.name).sort()).toEqual([
      'can',
      'clove',
      'cup',
      'g',
      'kg',
      'l',
      'ml',
      'piece',
      'pinch',
      'slice',
      'tbsp',
      'tsp',
    ]);
    expect(byName(list, 'tbsp').gramsDefault).toBe(15);
    expect(byName(list, 'piece').gramsDefault).toBeNull();
    // Asking again doesn't add them twice.
    expect(await units()).toHaveLength(12);
  });

  test('add, rename and delete; names are unique ignoring case', async () => {
    const id = randomUUID();
    const created = await client.put<Unit>(`/api/units/${id}`, {
      id,
      name: 'scoop',
      gramsDefault: 30,
    });
    expect(created.body).toEqual({ id, name: 'scoop', gramsDefault: 30 });
    expect(await units()).toHaveLength(13); // the defaults were added first

    const clash = randomUUID();
    const res = await client.put(`/api/units/${clash}`, { id: clash, name: 'TBSP' });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'name_taken' });

    await client.put(`/api/units/${id}`, { id, name: 'Scoop', gramsDefault: 25 });
    expect(byName(await units(), 'Scoop').gramsDefault).toBe(25);
    expect((await client.delete(`/api/units/${id}`)).status).toBe(204);
    expect(await units()).toHaveLength(12);
  });

  test('deleted defaults stay deleted', async () => {
    const pinch = byName(await units(), 'pinch');
    await client.delete(`/api/units/${pinch.id}`);
    expect((await units()).map((u) => u.name)).not.toContain('pinch');
  });
});

describe('ingredient amounts', () => {
  test("the food's serving of the same name wins over the unit default", async () => {
    const tbsp = byName(await units(), 'tbsp');
    const food = await oats([{ label: 'tbsp', grams: 8 }]);
    const res = await recipe([{ foodId: food, text: '1 tbsp oats', quantity: 1, unitId: tbsp.id }]);
    expect(res.status).toBe(200);
    expect(res.body.ingredients[0]).toMatchObject({
      grams: null,
      quantity: 1,
      unitId: tbsp.id,
      resolvedGrams: 8,
    });
    expect(res.body.nutritionPerServing.kcal).toBe(32); // 8 g × 4 kcal
    expect(res.body.nutritionComplete).toBe(true);
  });

  test('falls back to the unit default, and stays untracked without one', async () => {
    const list = await units();
    const food = await oats();
    const res = await recipe(
      [
        { foodId: food, text: '2 tbsp oats', quantity: 2, unitId: byName(list, 'tbsp').id },
        { foodId: food, text: '1 piece oat bar', quantity: 1, unitId: byName(list, 'piece').id },
      ],
      2,
    );
    expect(res.body.ingredients.map((i) => i.resolvedGrams)).toEqual([30, null]);
    expect(res.body.nutritionPerServing.kcal).toBe(60); // 30 g × 4 kcal / 2 servings
    expect(res.body.nutritionComplete).toBe(false);
  });

  test('explicit grams still win, and old payloads behave as before', async () => {
    const food = await oats([{ label: 'tbsp', grams: 8 }]);
    const tbsp = byName(await units(), 'tbsp');
    const withGrams = await recipe([
      { foodId: food, text: 'oats', grams: 50, quantity: 1, unitId: tbsp.id },
    ]);
    expect(withGrams.body.ingredients[0]!.resolvedGrams).toBe(50);

    const old = await recipe([{ foodId: food, text: '50 g oats', grams: 50 }]);
    expect(old.status).toBe(200);
    expect(old.body.ingredients[0]).toEqual({
      foodId: food,
      text: '50 g oats',
      grams: 50,
      resolvedGrams: 50,
    });
    expect(old.body.nutritionPerServing.kcal).toBe(200);
  });

  test('rejects units of another household or that do not exist', async () => {
    const res = await recipe([{ foodId: null, text: 'x', quantity: 1, unitId: randomUUID() }]);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'unknown_unit' });
  });

  test('the shopping list uses resolved grams', async () => {
    await client.patch('/api/me/profile', { shoppingDay: 6 });
    const cup = byName(await units(), 'cup');
    const food = await oats([{ label: 'cup', grams: 90 }]);
    const r = await recipe([{ foodId: food, text: '1 cup oats', quantity: 1, unitId: cup.id }]);
    const planId = randomUUID();
    await client.put(`/api/meal-plan/${planId}`, {
      id: planId,
      date: '2026-11-23',
      meal: 'breakfast',
      recipeId: r.body.id,
      servings: 2,
    });
    const list = await client.get<ShoppingList>('/api/shopping-list?today=2026-11-23');
    expect(list.body.items).toEqual([expect.objectContaining({ foodId: food, gramsNeeded: 180 })]);
  });
});
