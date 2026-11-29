import { randomUUID } from 'node:crypto';
import type {
  Category,
  MealieImport,
  MealieImportResult,
  MealPlanEntry,
  MealPlanRule,
  Recipe,
  Unit,
} from '@vigortally/schema';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createTestApp } from '../test/app';
import { setUpAdmin, type TestClient } from '../test/client';

let ctx: Awaited<ReturnType<typeof createTestApp>>;
let client: TestClient;

beforeEach(async () => {
  ctx = await createTestApp();
  client = await setUpAdmin(ctx.app);
});
afterEach(() => ctx.close());

const ids = {
  mealprep: randomUUID(),
  beef: randomUUID(),
  scoop: randomUUID(),
  tacoRice: randomUUID(),
  oats: randomUUID(),
  planDinner: randomUUID(),
  planLeftovers: randomUUID(),
  ruleLunch: randomUUID(),
  ruleLunchAgain: randomUUID(),
};

function payload(overrides: Partial<MealieImport> = {}): MealieImport {
  return {
    dryRun: false,
    units: [{ id: ids.scoop, name: 'scoop', gramsDefault: 30 }],
    categories: [
      { id: ids.mealprep, name: 'Mealprep', colour: '#3a95e9' },
      { id: ids.beef, name: 'Beef', colour: null },
    ],
    recipes: [
      {
        id: ids.tacoRice,
        name: 'Taco Rice',
        servings: 2,
        ingredients: [
          { foodId: null, text: '250 g ground beef', grams: null, quantity: null, unitId: null },
        ],
        instructions: 'step 1\nstep 2',
        tags: ['Beef', 'Mealprep'],
        categoryIds: [ids.mealprep, ids.beef],
        sourceUrl: null,
        description: 'Okinawan comfort food',
        prepMinutes: 10,
        cookMinutes: 20,
        totalMinutes: 30,
        nutritionOverride: { kcal: 620, protein: 42, carbs: 60, fat: 21 },
      },
      {
        id: ids.oats,
        name: 'Overnight oats',
        servings: 1,
        ingredients: [
          { foodId: null, text: '1 scoop protein', grams: null, quantity: 1, unitId: ids.scoop },
        ],
        instructions: '',
        tags: ['Breakfast'],
        categoryIds: [],
        sourceUrl: null,
      },
    ],
    mealPlan: [
      {
        id: ids.planDinner,
        date: '2026-11-29',
        meal: 'dinner',
        recipeId: ids.tacoRice,
        label: '',
        servings: 1,
      },
      {
        id: ids.planLeftovers,
        date: '2026-11-30',
        meal: 'lunch',
        recipeId: null,
        label: 'Leftovers',
        servings: 1,
      },
    ],
    rules: [
      {
        id: ids.ruleLunch,
        dayOfWeek: 7,
        meal: 'lunch',
        kind: 'filter',
        tagFilter: { all: ['Mealprep'], any: [], none: [] },
        categoryIds: [],
        recipeIds: [],
        servings: null,
        active: true,
      },
    ],
    ...overrides,
  };
}

const importMealie = (body: unknown) => client.post<MealieImportResult>('/api/import/mealie', body);

describe('POST /api/import/mealie', () => {
  test('imports every section in one call', async () => {
    const res = await importMealie(payload());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      dryRun: false,
      created: { units: 1, categories: 2, recipes: 2, mealPlan: 2, rules: 1 },
      updated: { units: 0, categories: 0, recipes: 0, mealPlan: 0, rules: 0 },
      skipped: { units: 0, categories: 0, recipes: 0, mealPlan: 0, rules: 0 },
      errors: [],
    });

    const taco = (await client.get<Recipe>(`/api/recipes/${ids.tacoRice}`)).body;
    expect(taco).toMatchObject({
      name: 'Taco Rice',
      description: 'Okinawan comfort food',
      totalMinutes: 30,
      nutritionPerServing: { kcal: 620, protein: 42 },
      nutritionComplete: true,
    });
    expect(new Set(taco.categoryIds)).toEqual(new Set([ids.mealprep, ids.beef]));
    const oats = (await client.get<Recipe>(`/api/recipes/${ids.oats}`)).body;
    expect(oats.ingredients[0]!.resolvedGrams).toBe(30);

    const plan = await client.get<MealPlanEntry[]>('/api/meal-plan?from=2026-11-29&to=2026-11-30');
    expect(plan.body.map((e) => e.recipeName)).toEqual(['Taco Rice', 'Leftovers']);
    expect((await client.get<MealPlanRule[]>('/api/meal-plan/rules')).body).toHaveLength(1);
  });

  test('a dry run reports the counts and writes nothing', async () => {
    const res = await importMealie(payload({ dryRun: true }));
    expect(res.body).toMatchObject({
      dryRun: true,
      created: { units: 1, categories: 2, recipes: 2, mealPlan: 2, rules: 1 },
      errors: [],
    });
    expect((await client.get<Recipe[]>('/api/recipes')).body).toEqual([]);
    expect((await client.get<Category[]>('/api/categories')).body).toEqual([]);
    expect((await client.get<MealPlanRule[]>('/api/meal-plan/rules')).body).toEqual([]);
    const plan = await client.get<MealPlanEntry[]>('/api/meal-plan?from=2026-11-29&to=2026-11-30');
    expect(plan.body).toEqual([]);
  });

  test('running it again updates instead of duplicating', async () => {
    await importMealie(payload());
    const second = await importMealie(payload());
    expect(second.body).toMatchObject({
      created: { units: 0, categories: 0, recipes: 0, mealPlan: 0, rules: 0 },
      updated: { units: 1, categories: 2, recipes: 2, mealPlan: 2, rules: 1 },
      errors: [],
    });
    expect((await client.get<Recipe[]>('/api/recipes')).body).toHaveLength(2);
    const plan = await client.get<MealPlanEntry[]>('/api/meal-plan?from=2026-11-29&to=2026-11-30');
    expect(plan.body).toHaveLength(2);
  });

  test('bad rows are reported and skipped; the rest is written', async () => {
    const missingRecipe = randomUUID();
    const res = await importMealie(
      payload({
        recipes: [
          ...payload().recipes!,
          { id: randomUUID(), name: '', servings: 1, ingredients: [] },
          {
            id: randomUUID(),
            name: 'Ghost category',
            servings: 1,
            ingredients: [],
            categoryIds: [randomUUID()],
          },
        ],
        mealPlan: [
          ...payload().mealPlan!,
          {
            id: randomUUID(),
            date: '2026-12-01',
            meal: 'dinner',
            recipeId: missingRecipe,
            servings: 1,
          },
        ],
        rules: [
          ...payload().rules!,
          // Mealie exports can contain a second rule for the same slot.
          { id: ids.ruleLunchAgain, dayOfWeek: 7, meal: 'lunch' },
        ],
      }),
    );
    expect(res.body.created).toEqual({
      units: 1,
      categories: 2,
      recipes: 2,
      mealPlan: 2,
      rules: 1,
    });
    expect(res.body.skipped).toEqual({
      units: 0,
      categories: 0,
      recipes: 2,
      mealPlan: 1,
      rules: 1,
    });
    expect(res.body.errors).toEqual([
      expect.objectContaining({
        section: 'recipes',
        index: 2,
        message: expect.stringContaining('name'),
      }),
      expect.objectContaining({
        section: 'recipes',
        index: 3,
        message: expect.stringContaining('Category not found'),
      }),
      expect.objectContaining({
        section: 'mealPlan',
        index: 2,
        message: `Recipe not found: ${missingRecipe}`,
      }),
      expect.objectContaining({
        section: 'rules',
        id: ids.ruleLunchAgain,
        message: expect.stringContaining(ids.ruleLunch),
      }),
    ]);
    expect((await client.get<Recipe[]>('/api/recipes')).body).toHaveLength(2);
  });

  test('units whose name exists already point to the existing unit', async () => {
    const existing = (await client.get<Unit[]>('/api/units')).body.find((u) => u.name === 'tbsp')!;
    const res = await importMealie({
      units: [{ id: randomUUID(), name: 'TBSP', gramsDefault: 15 }],
    });
    expect(res.body.errors).toEqual([
      expect.objectContaining({ section: 'units', message: expect.stringContaining(existing.id) }),
    ]);
  });

  test('a database error rolls back the whole section', async () => {
    const original = ctx.db.transaction.bind(ctx.db);
    let calls = 0;
    vi.spyOn(ctx.db, 'transaction').mockImplementation(((fn, config) =>
      original(async (tx) => {
        await fn(tx);
        // Fail the first section after its rows were written.
        if (++calls === 1) throw new Error('disk full');
      }, config)) as typeof ctx.db.transaction);

    const taco = { ...payload().recipes![0]!, categoryIds: [] };
    const res = await importMealie(
      payload({ units: [], categories: [], recipes: [taco], rules: [] }),
    );
    vi.restoreAllMocks();
    expect(res.body.created.recipes).toBe(0);
    expect(res.body.skipped.recipes).toBe(1);
    expect(res.body.errors.filter((e) => e.section === 'recipes')).toEqual([
      expect.objectContaining({
        id: ids.tacoRice,
        message: expect.stringContaining('rolled back: disk full'),
      }),
    ]);
    expect((await client.get<Recipe[]>('/api/recipes')).body).toEqual([]);
    // The plan entry pointing at the rolled-back recipe is skipped too.
    expect(res.body.errors.some((e) => e.section === 'mealPlan' && e.id === ids.planDinner)).toBe(
      true,
    );
  });

  test('rejects a body that is not an import', async () => {
    expect((await importMealie({ recipes: 'nope' })).status).toBe(400);
  });
});
