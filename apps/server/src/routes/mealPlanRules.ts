/**
 * Recurring meal-plan rules, applying them to the plan, and a preview that shows the plan
 * with rule suggestions without writing anything.
 */
import { addDays, daysBetween, today as todayIso } from '@vigortally/core';
import {
  applyRulesInput,
  isoDate,
  mealPlanRuleInput,
  meals,
  type ApplyRulesResult,
  type MealPlanRule,
  type PlanItem,
} from '@vigortally/schema';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../context';
import type { Database } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { mealPlanEntries, mealPlanRules, recipes } from '../db/schema';
import { fail } from '../http/errors';
import { pathId } from '../http/params';
import { readBody, readQuery } from '../http/validate';
import {
  listPlanEntries,
  loadRuleRecipes,
  loadRules,
  ruleFromRow,
  unknownCategories,
} from '../lib/kitchenData';
import { lastDayBefore, planFromRules } from '../lib/mealRules';

/** Longest range preview and apply-rules accept, in days. */
const MAX_DAYS = 366;
const DEFAULT_DAYS = 28;

/** Ids from `ids` that aren't recipes of the household. */
async function unknownRecipes(db: Database, householdId: string, ids: readonly string[]) {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: recipes.id })
    .from(recipes)
    .where(and(eq(recipes.householdId, householdId), inArray(recipes.id, [...ids])));
  const known = new Set(rows.map((r) => r.id));
  return ids.filter((id) => !known.has(id));
}

/** The plan between `from` and `to` (inclusive): stored entries plus rule suggestions. */
async function virtualPlan(db: Database, householdId: string, from: string, to: string) {
  const [entries, rules, ruleRecipes] = await Promise.all([
    listPlanEntries(db, householdId, from, to),
    loadRules(db, householdId),
    loadRuleRecipes(db, householdId),
  ]);
  const plan = planFromRules({
    householdId,
    from,
    to,
    rules,
    recipes: ruleRecipes,
    occupied: new Set(entries.map((e) => `${e.date}|${e.meal}`)),
    mealOrder: meals,
  });
  return { entries, plan };
}

function checkRange(from: string, lastDay: string) {
  if (lastDay < from) fail(400, 'invalid_range', 'The end must be after the start');
  if (daysBetween(from, lastDay) + 1 > MAX_DAYS) {
    fail(400, 'range_too_long', `At most ${MAX_DAYS} days at a time`);
  }
}

export function mealPlanRuleRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/meal-plan/rules', async (c) => {
    return c.json(await loadRules(c.var.db, c.var.user.householdId));
  });

  app.put('/meal-plan/rules/:id', async (c) => {
    const id = pathId(c);
    const input = await readBody(c, mealPlanRuleInput);
    if (input.id !== id) fail(400, 'id_mismatch');
    const db = c.var.db;
    const householdId = c.var.user.householdId;

    const missing = await unknownRecipes(db, householdId, input.recipeIds);
    if (missing.length > 0) fail(400, 'unknown_recipe', `Recipe not found: ${missing.join(', ')}`);
    const missingCategories = await unknownCategories(db, householdId, input.categoryIds);
    if (missingCategories.length > 0) {
      fail(400, 'unknown_category', `Category not found: ${missingCategories.join(', ')}`);
    }
    const [other] = await db
      .select({ id: mealPlanRules.id })
      .from(mealPlanRules)
      .where(
        and(
          eq(mealPlanRules.householdId, householdId),
          eq(mealPlanRules.dayOfWeek, input.dayOfWeek),
          eq(mealPlanRules.meal, input.meal),
          ne(mealPlanRules.id, id),
        ),
      );
    if (other) slotTaken(other.id);

    const fields = {
      dayOfWeek: input.dayOfWeek,
      meal: input.meal,
      kind: input.kind,
      tagFilter: input.tagFilter,
      categoryIds: input.categoryIds,
      recipeIds: input.recipeIds,
      servings: input.servings,
      active: input.active,
    };
    let row;
    try {
      [row] = await db
        .insert(mealPlanRules)
        .values({ id, householdId, ...fields })
        .onConflictDoUpdate({
          target: mealPlanRules.id,
          set: { ...fields, updatedAt: new Date() },
          setWhere: eq(mealPlanRules.householdId, householdId),
        })
        .returning();
    } catch (error) {
      // Another rule took the slot between the check and the write.
      if (isUniqueViolation(error)) slotTaken();
      throw error;
    }
    if (!row) fail(409, 'id_conflict');
    return c.json(ruleFromRow(row) satisfies MealPlanRule);
  });

  app.delete('/meal-plan/rules/:id', async (c) => {
    const id = pathId(c);
    await c.var.db
      .delete(mealPlanRules)
      .where(and(eq(mealPlanRules.id, id), eq(mealPlanRules.householdId, c.var.user.householdId)));
    return c.body(null, 204);
  });

  /**
   * Writes rule suggestions into the plan from `from` (default today) up to, not including,
   * `until` (default 28 days later). Slots that already have an entry are left alone and
   * nothing is ever deleted, so running it again only fills what is still free.
   */
  app.post('/meal-plan/apply-rules', async (c) => {
    const input = await readBody(c, applyRulesInput);
    const db = c.var.db;
    const householdId = c.var.user.householdId;
    const from = input.from ?? todayIso();
    const until = input.until ?? addDays(from, DEFAULT_DAYS);
    const lastDay = lastDayBefore(until);
    checkRange(from, lastDay);

    const { plan } = await virtualPlan(db, householdId, from, lastDay);
    let written: PlanItem[] = plan.suggestions;
    if (!input.dryRun && plan.suggestions.length > 0) {
      const insertedIds = new Set<string>();
      for (let i = 0; i < plan.suggestions.length; i += 500) {
        const chunk = plan.suggestions.slice(i, i + 500);
        const rows = await db
          .insert(mealPlanEntries)
          .values(
            chunk.map((s) => ({
              id: s.id,
              householdId,
              date: s.date,
              meal: s.meal,
              recipeId: s.recipeId,
              servings: s.servings,
            })),
          )
          // Same slot-derived id as a concurrent run: that run already wrote it.
          .onConflictDoNothing({ target: mealPlanEntries.id })
          .returning({ id: mealPlanEntries.id });
        for (const r of rows) insertedIds.add(r.id);
      }
      written = plan.suggestions.filter((s) => insertedIds.has(s.id));
    }

    const days = new Map<string, PlanItem[]>();
    for (const item of written) days.set(item.date, [...(days.get(item.date) ?? []), item]);
    const result: ApplyRulesResult = {
      from,
      until,
      dryRun: input.dryRun,
      created: written.length,
      skipped: plan.skipped.length,
      unfilled: plan.unfilled.map((u) => ({
        date: u.date,
        meal: u.meal as ApplyRulesResult['unfilled'][number]['meal'],
        ruleId: u.ruleId,
      })),
      days: [...days].map(([date, entries]) => ({ date, entries })),
    };
    return c.json(result);
  });

  /** The plan between `from` and `to` (inclusive) with rule suggestions; writes nothing. */
  app.get('/meal-plan/preview', async (c) => {
    const q = readQuery(c, z.object({ from: isoDate, to: isoDate }));
    checkRange(q.from, q.to);
    const { entries, plan } = await virtualPlan(c.var.db, c.var.user.householdId, q.from, q.to);
    const mealRank = (meal: string) => meals.indexOf(meal as never);
    const items: PlanItem[] = [
      ...entries.map((e) => ({ ...e, source: 'entry' as const, ruleId: null })),
      ...plan.suggestions,
    ].sort((a, b) => a.date.localeCompare(b.date) || mealRank(a.meal) - mealRank(b.meal));
    return c.json(items);
  });

  return app;
}

function slotTaken(otherId?: string): never {
  fail(
    409,
    'slot_taken',
    `Another rule already plans this meal on this day${otherId ? ` (${otherId})` : ''}`,
  );
}
