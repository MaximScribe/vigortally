import { randomUUID } from 'node:crypto';
import type {
  ApplyRulesResult,
  MealPlanEntry,
  MealPlanRule,
  MealPlanRuleInput,
  PlanItem,
  Recipe,
} from '@vigortally/schema';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { mealPlanRules } from '../db/schema';
import { matchesRule, pickRecipe, ruleEntryId, weekIndex, type RuleRecipe } from '../lib/mealRules';
import { createTestApp } from '../test/app';
import { setUpAdmin, type TestClient } from '../test/client';

let ctx: Awaited<ReturnType<typeof createTestApp>>;
let client: TestClient;

beforeEach(async () => {
  ctx = await createTestApp();
  client = await setUpAdmin(ctx.app);
});
afterEach(() => ctx.close());

// 2026-11-30 is a Monday; four weeks later is 2026-12-28.
const FROM = '2026-11-30';
const UNTIL = '2026-12-28';

async function recipe(name: string, tags: string[], servings = 2) {
  const id = randomUUID();
  const res = await client.put<Recipe>(`/api/recipes/${id}`, {
    id,
    name,
    servings,
    ingredients: [],
    tags,
  });
  expect(res.status).toBe(200);
  return res.body;
}

async function rule(input: Partial<MealPlanRuleInput> & Pick<MealPlanRuleInput, 'dayOfWeek'>) {
  const id = input.id ?? randomUUID();
  return client.put<MealPlanRule>(`/api/meal-plan/rules/${id}`, { id, meal: 'lunch', ...input });
}

/** Breakfast tagged "Breakfast" and lunch tagged "Mealprep", every day of the week. */
async function weeklyRules() {
  for (let day = 1; day <= 7; day++) {
    expect(
      (await rule({ dayOfWeek: day, meal: 'breakfast', tagFilter: { all: ['Breakfast'] } })).status,
    ).toBe(200);
    expect(
      (await rule({ dayOfWeek: day, meal: 'lunch', tagFilter: { all: ['Mealprep'] } })).status,
    ).toBe(200);
  }
}

describe('rules', () => {
  test('upsert, list and delete', async () => {
    const id = randomUUID();
    const created = await rule({ id, dayOfWeek: 1, tagFilter: { all: ['Mealprep'] } });
    expect(created.status).toBe(200);
    expect(created.body).toEqual({
      id,
      dayOfWeek: 1,
      meal: 'lunch',
      kind: 'filter',
      tagFilter: { all: ['Mealprep'], any: [], none: [] },
      categoryIds: [],
      recipeIds: [],
      servings: null,
      active: true,
    });
    // Same id updates in place.
    await rule({ id, dayOfWeek: 1, servings: 3, active: false });
    const list = await client.get<MealPlanRule[]>('/api/meal-plan/rules');
    expect(list.body).toEqual([expect.objectContaining({ id, servings: 3, active: false })]);

    expect((await client.delete(`/api/meal-plan/rules/${id}`)).status).toBe(204);
    expect((await client.get<MealPlanRule[]>('/api/meal-plan/rules')).body).toEqual([]);
  });

  test('only one rule per weekday and meal', async () => {
    const first = await rule({ dayOfWeek: 7, meal: 'lunch' });
    const second = await rule({ dayOfWeek: 7, meal: 'lunch' });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ error: 'slot_taken' });
    // Another meal on the same day is fine.
    expect((await rule({ dayOfWeek: 7, meal: 'dinner' })).status).toBe(200);

    // The database enforces it too.
    const [household] = await ctx.db.select({ id: mealPlanRules.householdId }).from(mealPlanRules);
    await expect(
      ctx.db.insert(mealPlanRules).values({
        id: randomUUID(),
        householdId: household!.id,
        dayOfWeek: 7,
        meal: 'lunch',
      }),
    ).rejects.toThrow();
    expect(first.status).toBe(200);
  });

  test('validates the rule', async () => {
    expect((await rule({ dayOfWeek: 8 })).status).toBe(400);
    expect((await rule({ dayOfWeek: 1, kind: 'fixed', recipeIds: [] })).status).toBe(400);
    const res = await rule({ dayOfWeek: 1, kind: 'fixed', recipeIds: [randomUUID()] });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'unknown_recipe' });
  });
});

describe('applying rules', () => {
  test('fills 28 days, and a second run creates nothing', async () => {
    for (const n of [1, 2, 3]) await recipe(`Oats ${n}`, ['Breakfast']);
    for (const n of [1, 2, 3]) await recipe(`Taco rice ${n}`, ['mealprep', 'Beef']);
    await weeklyRules();

    const first = await client.post<ApplyRulesResult>('/api/meal-plan/apply-rules', {
      from: FROM,
      until: UNTIL,
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ from: FROM, until: UNTIL, created: 56, skipped: 0 });
    expect(first.body.days).toHaveLength(28);
    expect(first.body.unfilled).toEqual([]);

    const second = await client.post<ApplyRulesResult>('/api/meal-plan/apply-rules', {
      from: FROM,
      until: UNTIL,
    });
    expect(second.body).toMatchObject({ created: 0, skipped: 56, days: [] });

    const plan = await client.get<MealPlanEntry[]>(`/api/meal-plan?from=${FROM}&to=2026-12-27`);
    expect(plan.body).toHaveLength(56);
    expect(
      plan.body.filter((e) => e.meal === 'lunch').every((e) => /Taco/.test(e.recipeName)),
    ).toBe(true);
  });

  test('leaves slots with an entry alone and never deletes', async () => {
    const oats = await recipe('Oats', ['Breakfast']);
    const pancakes = await recipe('Pancakes', ['Weekend']);
    await rule({ dayOfWeek: 1, meal: 'breakfast', tagFilter: { all: ['Breakfast'] } });
    const manual = randomUUID();
    await client.put(`/api/meal-plan/${manual}`, {
      id: manual,
      date: FROM,
      meal: 'breakfast',
      recipeId: pancakes.id,
      servings: 1,
    });

    const res = await client.post<ApplyRulesResult>('/api/meal-plan/apply-rules', {
      from: FROM,
      until: '2026-12-14',
    });
    expect(res.body).toMatchObject({ created: 1, skipped: 1 });
    expect(res.body.days[0]!.entries[0]).toMatchObject({
      date: '2026-12-07',
      recipeId: oats.id,
      servings: 2,
      source: 'rule',
    });
    const plan = await client.get<MealPlanEntry[]>(`/api/meal-plan?from=${FROM}&to=${FROM}`);
    expect(plan.body).toEqual([expect.objectContaining({ id: manual, recipeId: pancakes.id })]);
  });

  test('a dry run writes nothing', async () => {
    await recipe('Oats', ['Breakfast']);
    await rule({ dayOfWeek: 1, meal: 'breakfast', tagFilter: { all: ['Breakfast'] } });
    const dry = await client.post<ApplyRulesResult>('/api/meal-plan/apply-rules', {
      from: FROM,
      until: UNTIL,
      dryRun: true,
    });
    expect(dry.body).toMatchObject({ dryRun: true, created: 4 });
    const plan = await client.get<MealPlanEntry[]>(`/api/meal-plan?from=${FROM}&to=${UNTIL}`);
    expect(plan.body).toEqual([]);
  });

  test('reports slots no recipe matches, and skips inactive rules', async () => {
    const ruleId = randomUUID();
    await rule({ id: ruleId, dayOfWeek: 2, meal: 'dinner', tagFilter: { all: ['Fish'] } });
    await rule({ dayOfWeek: 3, meal: 'dinner', active: false });
    const res = await client.post<ApplyRulesResult>('/api/meal-plan/apply-rules', {
      from: FROM,
      until: '2026-12-07',
    });
    expect(res.body).toMatchObject({ created: 0, skipped: 0 });
    expect(res.body.unfilled).toEqual([{ date: '2026-12-01', meal: 'dinner', ruleId }]);
  });

  test('defaults to 28 days from today and limits the range', async () => {
    const res = await client.post<ApplyRulesResult>('/api/meal-plan/apply-rules', {});
    expect(res.status).toBe(200);
    const days = (Date.parse(res.body.until) - Date.parse(res.body.from)) / 86_400_000;
    expect(days).toBe(28);
    const tooLong = await client.post('/api/meal-plan/apply-rules', {
      from: '2026-01-01',
      until: '2028-01-01',
    });
    expect(tooLong.status).toBe(400);
  });
});

describe('preview', () => {
  test('the same slot gets the same recipe on every call, and apply writes exactly that', async () => {
    for (const n of [1, 2, 3, 4, 5]) await recipe(`Prep ${n}`, ['Mealprep']);
    await weeklyRules();
    const url = `/api/meal-plan/preview?from=${FROM}&to=2026-12-27`;

    const first = await client.get<PlanItem[]>(url);
    const second = await client.get<PlanItem[]>(url);
    expect(first.body).toHaveLength(28); // no breakfast recipes: only lunches
    expect(second.body).toEqual(first.body);
    expect(first.body.every((i) => i.source === 'rule' && i.ruleId)).toBe(true);
    // More than one recipe is used over four weeks.
    expect(new Set(first.body.map((i) => i.recipeId)).size).toBeGreaterThan(1);

    await client.post('/api/meal-plan/apply-rules', { from: FROM, until: UNTIL });
    const after = await client.get<PlanItem[]>(url);
    expect(after.body.map((i) => [i.date, i.meal, i.recipeId, i.source])).toEqual(
      first.body.map((i) => [i.date, i.meal, i.recipeId, 'entry']),
    );
  });

  test('shows stored entries and suggestions side by side without writing', async () => {
    const oats = await recipe('Oats', ['Breakfast']);
    const soup = await recipe('Soup', []);
    await rule({ dayOfWeek: 1, meal: 'breakfast', tagFilter: { all: ['breakfast'] } });
    const id = randomUUID();
    await client.put(`/api/meal-plan/${id}`, {
      id,
      date: FROM,
      meal: 'dinner',
      recipeId: soup.id,
      servings: 2,
    });
    const res = await client.get<PlanItem[]>(`/api/meal-plan/preview?from=${FROM}&to=${FROM}`);
    expect(res.body).toEqual([
      expect.objectContaining({ meal: 'breakfast', recipeId: oats.id, source: 'rule' }),
      expect.objectContaining({ id, meal: 'dinner', source: 'entry', ruleId: null }),
    ]);
    const stored = await client.get<MealPlanEntry[]>(`/api/meal-plan?from=${FROM}&to=${FROM}`);
    expect(stored.body).toHaveLength(1);
  });
});

describe('rule logic', () => {
  const base: MealPlanRule = {
    id: '0190d0a8-1c2b-7cde-8f00-123456789abc',
    dayOfWeek: 1,
    meal: 'lunch',
    kind: 'filter',
    tagFilter: { all: [], any: [], none: [] },
    categoryIds: [],
    recipeIds: [],
    servings: null,
    active: true,
  };
  const r = (id: string, tags: string[], categoryIds: string[] = []): RuleRecipe => ({
    id,
    name: id,
    servings: 1,
    tags,
    categoryIds,
  });

  test('tag filter: all, any and none, ignoring case', () => {
    const rule = {
      ...base,
      tagFilter: { all: ['Mealprep'], any: ['beef', 'chicken'], none: ['spicy'] },
    };
    expect(matchesRule(rule, r('a', ['mealprep', 'Beef']))).toBe(true);
    expect(matchesRule(rule, r('b', ['Mealprep']))).toBe(false); // no "any" tag
    expect(matchesRule(rule, r('c', ['Mealprep', 'Chicken', 'Spicy']))).toBe(false);
    expect(matchesRule(rule, r('d', ['Beef']))).toBe(false);
  });

  test('categories: empty means any, otherwise at least one', () => {
    expect(matchesRule(base, r('a', [], ['c1']))).toBe(true);
    const rule = { ...base, categoryIds: ['c1', 'c2'] };
    expect(matchesRule(rule, r('a', [], ['c2']))).toBe(true);
    expect(matchesRule(rule, r('b', [], ['c3']))).toBe(false);
  });

  test('the pick does not depend on the order recipes come in', () => {
    const pool = ['r1', 'r2', 'r3', 'r4'].map((id) => r(id, []));
    const pick = (list: RuleRecipe[]) =>
      pickRecipe('h1', base, '2026-12-01', list, new Map(list.map((x) => [x.id, x])))?.id;
    expect(pick(pool)).toBe(pick([...pool].reverse()));
  });

  test('fixed rules rotate week by week', () => {
    const pool = ['r1', 'r2', 'r3'].map((id) => r(id, []));
    const byId = new Map(pool.map((x) => [x.id, x]));
    const rule = { ...base, kind: 'fixed' as const, recipeIds: ['r1', 'r2', 'r3'] };
    const picks = ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'].map(
      (d) => pickRecipe('h1', rule, d, pool, byId)!.id,
    );
    expect(new Set(picks.slice(0, 3)).size).toBe(3);
    expect(picks[3]).toBe(picks[0]);
    expect(weekIndex('2026-12-06')).toBe(weekIndex('2026-11-30')); // Sunday ends the week
  });

  test('entry ids are valid UUIDs derived from the slot', () => {
    const a = ruleEntryId('h1', '2026-12-01', 'lunch', 'rule');
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(ruleEntryId('h1', '2026-12-01', 'lunch', 'rule')).toBe(a);
    expect(ruleEntryId('h1', '2026-12-02', 'lunch', 'rule')).not.toBe(a);
  });
});
