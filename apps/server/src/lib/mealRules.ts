/**
 * Turns recurring plan rules into plan entries.
 *
 * Everything here is deterministic: the same household, day, meal and rule always pick the
 * same recipe (as long as the set of matching recipes doesn't change), so two devices
 * previewing the same week see the same plan, and applying rules twice writes nothing new.
 */
import { createHash } from 'node:crypto';
import { daysBetween, eachDay, weekday, addDays } from '@vigortally/core';
import type { MealPlanRule, PlanItem } from '@vigortally/schema';

export interface RuleRecipe {
  id: string;
  name: string;
  servings: number;
  tags: readonly string[];
  categoryIds: readonly string[];
}

export interface PlanSlot {
  date: string;
  meal: string;
}

export interface RulePlan {
  /** Suggested entries for free slots, ordered by day and meal. */
  suggestions: PlanItem[];
  /** Slots with an active rule that already have an entry. */
  skipped: PlanSlot[];
  /** Slots with an active rule but no matching recipe. */
  unfilled: (PlanSlot & { ruleId: string })[];
}

/** 1 = Monday … 7 = Sunday. */
export function isoDayOfWeek(date: string): number {
  return ((weekday(date) + 6) % 7) + 1;
}

/** Weeks since Monday 1970-01-05; increases by one every Monday, also across new year. */
export function weekIndex(date: string): number {
  return Math.floor(daysBetween('1970-01-05', date) / 7);
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** The seed of a filter rule's pick: sha256(householdId|date|meal|ruleId) as hex. */
export function pickSeed(householdId: string, date: string, meal: string, ruleId: string): string {
  return sha256(`${householdId}|${date}|${meal}|${ruleId}`);
}

/**
 * The id an entry created from a rule gets. Derived from the slot, so two devices applying
 * rules at the same moment write the same row instead of two.
 */
export function ruleEntryId(householdId: string, date: string, meal: string, ruleId: string) {
  const h = sha256(`entry|${householdId}|${date}|${meal}|${ruleId}`);
  // Shaped as an RFC 9562 version 8 (custom) UUID.
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const lower = (values: readonly string[]) => new Set(values.map((v) => v.trim().toLowerCase()));

/** Whether a recipe satisfies a filter rule's tag and category conditions. */
export function matchesRule(rule: MealPlanRule, recipe: RuleRecipe): boolean {
  const tags = lower(recipe.tags);
  const { all, any, none } = rule.tagFilter;
  if (![...lower(all)].every((t) => tags.has(t))) return false;
  if ([...lower(none)].some((t) => tags.has(t))) return false;
  if (any.length > 0 && ![...lower(any)].some((t) => tags.has(t))) return false;
  if (rule.categoryIds.length > 0 && !rule.categoryIds.some((c) => recipe.categoryIds.includes(c)))
    return false;
  return true;
}

/** The recipe a rule puts on `date`, or null when nothing fits. */
export function pickRecipe(
  householdId: string,
  rule: MealPlanRule,
  date: string,
  recipes: readonly RuleRecipe[],
  byId: ReadonlyMap<string, RuleRecipe>,
): RuleRecipe | null {
  if (rule.kind === 'fixed') {
    // Deleted recipes drop out of the rotation.
    const rotation = rule.recipeIds.flatMap((id) => byId.get(id) ?? []);
    if (rotation.length === 0) return null;
    const n = rotation.length;
    return rotation[((weekIndex(date) % n) + n) % n]!;
  }
  // Sorted by id so the pool's order doesn't depend on how the database returns rows.
  const pool = recipes.filter((r) => matchesRule(rule, r)).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (pool.length === 0) return null;
  const seed = pickSeed(householdId, date, rule.meal, rule.id);
  return pool[parseInt(seed.slice(0, 8), 16) % pool.length]!;
}

export interface PlanFromRulesInput {
  householdId: string;
  /** First day, inclusive. */
  from: string;
  /** Last day, inclusive. */
  to: string;
  rules: readonly MealPlanRule[];
  recipes: readonly RuleRecipe[];
  /** `date|meal` of every slot that already has an entry. */
  occupied: ReadonlySet<string>;
  /** Order of meals within a day. */
  mealOrder: readonly string[];
}

/** Suggestions for every free slot covered by an active rule between `from` and `to`. */
export function planFromRules(input: PlanFromRulesInput): RulePlan {
  const byId = new Map(input.recipes.map((r) => [r.id, r]));
  const rulesByDay = new Map<number, MealPlanRule[]>();
  for (const rule of input.rules) {
    if (!rule.active) continue;
    const list = rulesByDay.get(rule.dayOfWeek) ?? [];
    list.push(rule);
    rulesByDay.set(rule.dayOfWeek, list);
  }
  const mealRank = (meal: string) => input.mealOrder.indexOf(meal);

  const result: RulePlan = { suggestions: [], skipped: [], unfilled: [] };
  if (input.to < input.from) return result;
  for (const date of eachDay(input.from, input.to)) {
    const rules = [...(rulesByDay.get(isoDayOfWeek(date)) ?? [])].sort(
      (a, b) => mealRank(a.meal) - mealRank(b.meal),
    );
    for (const rule of rules) {
      if (input.occupied.has(`${date}|${rule.meal}`)) {
        result.skipped.push({ date, meal: rule.meal });
        continue;
      }
      const recipe = pickRecipe(input.householdId, rule, date, input.recipes, byId);
      if (!recipe) {
        result.unfilled.push({ date, meal: rule.meal, ruleId: rule.id });
        continue;
      }
      result.suggestions.push({
        id: ruleEntryId(input.householdId, date, rule.meal, rule.id),
        date,
        meal: rule.meal as PlanItem['meal'],
        recipeId: recipe.id,
        label: '',
        servings: rule.servings ?? recipe.servings,
        recipeName: recipe.name,
        source: 'rule',
        ruleId: rule.id,
      });
    }
  }
  return result;
}

/** Last day (inclusive) for an exclusive `until`. */
export function lastDayBefore(until: string): string {
  return addDays(until, -1);
}
