import { randomUUID } from 'node:crypto';
import type { Category, MealPlanRule, PlanItem, Recipe } from '@vigortally/schema';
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

async function category(name: string, colour: string | null = null) {
  const id = randomUUID();
  const res = await client.put<Category>(`/api/categories/${id}`, { id, name, colour });
  expect(res.status).toBe(200);
  return res.body;
}

async function recipe(name: string, categoryIds?: string[], id: string = randomUUID()) {
  return client.put<Recipe>(`/api/recipes/${id}`, {
    id,
    name,
    servings: 2,
    ingredients: [],
    ...(categoryIds ? { categoryIds } : {}),
  });
}

describe('categories', () => {
  test('add, list, rename and delete', async () => {
    const prep = await category('Mealprep', '#3a95e9');
    await category('Breakfast');
    expect(prep).toMatchObject({ name: 'Mealprep', colour: '#3a95e9' });
    await client.put(`/api/categories/${prep.id}`, { id: prep.id, name: 'Meal prep' });
    const list = await client.get<Category[]>('/api/categories');
    expect(list.body.map((c) => [c.name, c.colour])).toEqual([
      ['Breakfast', null],
      ['Meal prep', null],
    ]);
    expect((await client.delete(`/api/categories/${prep.id}`)).status).toBe(204);
    expect((await client.get<Category[]>('/api/categories')).body).toHaveLength(1);
  });

  test('names are unique ignoring case; colours are hex', async () => {
    await category('Dinner');
    const id = randomUUID();
    const clash = await client.put(`/api/categories/${id}`, { id, name: 'dinner' });
    expect(clash.status).toBe(409);
    expect(clash.body).toMatchObject({ error: 'name_taken' });
    const bad = await client.put(`/api/categories/${id}`, { id, name: 'Lunch', colour: 'blue' });
    expect(bad.status).toBe(400);
  });
});

describe('recipe categories', () => {
  test('set, keep when left out, clear with an empty list', async () => {
    const a = await category('Mealprep');
    const b = await category('Beef');
    const created = await recipe('Taco rice', [a.id, b.id, a.id]);
    expect(created.status).toBe(200);
    expect(new Set(created.body.categoryIds)).toEqual(new Set([a.id, b.id]));

    const kept = await recipe('Taco rice 2', undefined, created.body.id);
    expect(kept.body.categoryIds).toHaveLength(2);
    const fetched = await client.get<Recipe>(`/api/recipes/${created.body.id}`);
    expect(fetched.body.categoryIds).toHaveLength(2);

    const cleared = await recipe('Taco rice', [], created.body.id);
    expect(cleared.body.categoryIds).toEqual([]);
    expect((await recipe('Plain')).body.categoryIds).toEqual([]);
  });

  test('rejects categories that do not exist in the household', async () => {
    const res = await recipe('X', [randomUUID()]);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'unknown_category' });
  });

  test('deleting a category removes it from recipes', async () => {
    const a = await category('Mealprep');
    const r = await recipe('Taco rice', [a.id]);
    await client.delete(`/api/categories/${a.id}`);
    expect((await client.get<Recipe>(`/api/recipes/${r.body.id}`)).body.categoryIds).toEqual([]);
  });
});

describe('rules filter on categories', () => {
  test('only recipes in one of the categories are picked', async () => {
    const prep = await category('Mealprep');
    const soup = await category('Soup');
    const inPrep = (await recipe('Taco rice', [prep.id])).body;
    const inSoup = (await recipe('Miso soup', [soup.id])).body;
    await recipe('Pancakes');
    const ruleId = randomUUID();
    const res = await client.put<MealPlanRule>(`/api/meal-plan/rules/${ruleId}`, {
      id: ruleId,
      dayOfWeek: 1,
      meal: 'lunch',
      categoryIds: [prep.id, soup.id],
    });
    expect(res.status).toBe(200);

    // Six Mondays: only the two categorised recipes may appear.
    const preview = await client.get<PlanItem[]>(
      '/api/meal-plan/preview?from=2026-11-30&to=2027-01-04',
    );
    expect(preview.body).toHaveLength(6);
    for (const item of preview.body) expect([inPrep.id, inSoup.id]).toContain(item.recipeId);
  });

  test('unknown categories are rejected', async () => {
    const id = randomUUID();
    const res = await client.put(`/api/meal-plan/rules/${id}`, {
      id,
      dayOfWeek: 1,
      meal: 'lunch',
      categoryIds: [randomUUID()],
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'unknown_category' });
  });

  test('deleting a category updates rules; a rule left without categories is switched off', async () => {
    const prep = await category('Mealprep');
    const soup = await category('Soup');
    const only = randomUUID();
    const both = randomUUID();
    await client.put(`/api/meal-plan/rules/${only}`, {
      id: only,
      dayOfWeek: 1,
      meal: 'lunch',
      categoryIds: [prep.id],
    });
    await client.put(`/api/meal-plan/rules/${both}`, {
      id: both,
      dayOfWeek: 2,
      meal: 'lunch',
      categoryIds: [prep.id, soup.id],
    });
    await client.delete(`/api/categories/${prep.id}`);
    const rules = (await client.get<MealPlanRule[]>('/api/meal-plan/rules')).body;
    expect(rules.find((r) => r.id === only)).toMatchObject({ categoryIds: [], active: false });
    expect(rules.find((r) => r.id === both)).toMatchObject({
      categoryIds: [soup.id],
      active: true,
    });
  });
});
