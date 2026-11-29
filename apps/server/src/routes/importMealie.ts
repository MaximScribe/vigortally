/**
 * POST /api/import/mealie: loads a converted Mealie export in one call.
 *
 * Every row is validated on its own (same rules as the single-item endpoints); a bad row is
 * reported and skipped. Each section is written in one transaction, so a database error
 * rolls back the whole section instead of leaving half a recipe behind. Ids come from the
 * client, so running the import again updates the same rows.
 */
import {
  categoryInput,
  importSections,
  mealieImportEnvelope,
  mealPlanEntryInput,
  mealPlanRuleInput,
  recipeInput,
  unitInput,
  type ImportCounts,
  type ImportSection,
  type MealieImportResult,
} from '@vigortally/schema';
import { eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { z } from 'zod';
import type { AppEnv } from '../context';
import type { Database } from '../db/client';
import { categories, mealPlanEntries, mealPlanRules, recipes, units } from '../db/schema';
import { readBody } from '../http/validate';
import { writeRecipe } from '../lib/recipes';

type OwnedTable =
  typeof units | typeof categories | typeof recipes | typeof mealPlanEntries | typeof mealPlanRules;

interface Row<T> {
  index: number;
  row: T;
  /** False when the id already exists in the household (an update). */
  isNew: boolean;
}

const CHUNK = 500;

function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const counts = (): ImportCounts => ({ units: 0, categories: 0, recipes: 0, mealPlan: 0, rules: 0 });

class ImportRun {
  readonly result: MealieImportResult;

  constructor(
    readonly db: Database,
    readonly householdId: string,
    readonly userId: string,
    readonly dryRun: boolean,
  ) {
    this.result = { dryRun, created: counts(), updated: counts(), skipped: counts(), errors: [] };
  }

  reject(section: ImportSection, index: number, id: string | null, message: string) {
    this.result.errors.push({ section, index, id, message });
    this.result.skipped[section]++;
  }

  /** Validates each row with `schema`; reports invalid rows and repeated ids. */
  parse<S extends z.ZodType<{ id: string }>>(
    section: ImportSection,
    rows: readonly unknown[],
    schema: S,
  ): { index: number; row: z.output<S> }[] {
    const seen = new Set<string>();
    const out: { index: number; row: z.output<S> }[] = [];
    rows.forEach((raw, index) => {
      const rawId =
        raw && typeof raw === 'object' && typeof (raw as { id?: unknown }).id === 'string'
          ? (raw as { id: string }).id
          : null;
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        const message = parsed.error.issues
          .map((i) => `${i.path.join('.') || 'row'}: ${i.message}`)
          .join('; ');
        this.reject(section, index, rawId, message);
        return;
      }
      if (seen.has(parsed.data.id)) {
        this.reject(section, index, parsed.data.id, 'The same id appears twice in this section');
        return;
      }
      seen.add(parsed.data.id);
      out.push({ index, row: parsed.data });
    });
    return out;
  }

  /** Household of each id that already exists in `table`. */
  async owners(table: OwnedTable, ids: readonly string[]): Promise<Map<string, string>> {
    const t = table as typeof units;
    const map = new Map<string, string>();
    for (const part of chunks([...new Set(ids)])) {
      const found = await this.db
        .select({ id: t.id, householdId: t.householdId })
        .from(t)
        .where(inArray(t.id, part));
      for (const f of found) map.set(f.id, f.householdId);
    }
    return map;
  }

  /** Ids of `table` that exist in this household. */
  async householdIds(table: OwnedTable, ids: readonly string[]): Promise<Set<string>> {
    const owners = await this.owners(table, ids);
    return new Set([...owners].filter(([, h]) => h === this.householdId).map(([id]) => id));
  }

  /** Marks rows as new or updates; rows whose id belongs to another household are skipped. */
  async classify<T extends { id: string }>(
    section: ImportSection,
    table: OwnedTable,
    rows: { index: number; row: T }[],
  ): Promise<Row<T>[]> {
    const owners = await this.owners(
      table,
      rows.map((r) => r.row.id),
    );
    return rows.flatMap(({ index, row }) => {
      const owner = owners.get(row.id);
      if (owner && owner !== this.householdId) {
        this.reject(section, index, row.id, 'This id is already used outside your household');
        return [];
      }
      return [{ index, row, isNew: !owner }];
    });
  }

  /**
   * Writes the rows in one transaction and counts them. On a database error nothing of the
   * section is kept and every row is reported. Returns the ids that are now available.
   */
  async commit<T extends { id: string }>(
    section: ImportSection,
    rows: Row<T>[],
    write: (tx: Database, rows: Row<T>[]) => Promise<void>,
  ): Promise<Set<string>> {
    if (rows.length === 0) return new Set();
    if (!this.dryRun) {
      try {
        await this.db.transaction((tx) => write(tx, rows));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        for (const r of rows) {
          this.reject(
            section,
            r.index,
            r.row.id,
            `Not saved, the section was rolled back: ${reason}`,
          );
        }
        return new Set();
      }
    }
    for (const r of rows) this.result[r.isNew ? 'created' : 'updated'][section]++;
    return new Set(rows.map((r) => r.row.id));
  }

  /** Units or categories: names are unique per household, ignoring case. */
  async named<T extends { id: string; name: string }>(
    section: 'units' | 'categories',
    table: typeof units | typeof categories,
    raw: readonly unknown[],
    schema: z.ZodType<T>,
    write: (tx: Database, row: T) => Promise<unknown>,
  ): Promise<Set<string>> {
    const t = table as typeof units;
    const parsed = this.parse(section, raw, schema);
    const existing = await this.db
      .select({ id: t.id, name: t.name })
      .from(t)
      .where(eq(t.householdId, this.householdId));
    const nameOwner = new Map(existing.map((e) => [e.name.trim().toLowerCase(), e.id]));
    const label = section === 'units' ? 'unit' : 'category';
    const unique = parsed.filter(({ index, row }) => {
      const key = row.name.trim().toLowerCase();
      const owner = nameOwner.get(key);
      if (owner && owner !== row.id) {
        this.reject(
          section,
          index,
          row.id,
          `There is already a ${label} "${row.name}" (id ${owner}); use that id`,
        );
        return false;
      }
      nameOwner.set(key, row.id);
      return true;
    });
    const rows = await this.classify(section, table, unique);
    return this.commit(section, rows, async (tx, list) => {
      for (const r of list) await write(tx, r.row);
    });
  }
}

export function importRoutes() {
  const app = new Hono<AppEnv>();

  app.post('/import/mealie', async (c) => {
    const body = await readBody(c, mealieImportEnvelope);
    const householdId = c.var.user.householdId;
    const run = new ImportRun(c.var.db, householdId, c.var.user.id, body.dryRun);

    // ---- units and categories ------------------------------------------------------------
    const newUnits = await run.named('units', units, body.units, unitInput, (tx, u) =>
      tx
        .insert(units)
        .values({ id: u.id, householdId, name: u.name, gramsDefault: u.gramsDefault })
        .onConflictDoUpdate({
          target: units.id,
          set: { name: u.name, gramsDefault: u.gramsDefault },
          setWhere: eq(units.householdId, householdId),
        }),
    );
    const newCategories = await run.named(
      'categories',
      categories,
      body.categories,
      categoryInput,
      (tx, cat) =>
        tx
          .insert(categories)
          .values({ id: cat.id, householdId, name: cat.name, colour: cat.colour })
          .onConflictDoUpdate({
            target: categories.id,
            set: { name: cat.name, colour: cat.colour },
            setWhere: eq(categories.householdId, householdId),
          }),
    );

    // ---- recipes --------------------------------------------------------------------------
    const parsedRecipes = run.parse('recipes', body.recipes, recipeInput);
    const unitRefs = parsedRecipes.flatMap(({ row }) =>
      row.ingredients.flatMap((i) => (i.unitId ? [i.unitId] : [])),
    );
    const categoryRefs = parsedRecipes.flatMap(({ row }) => row.categoryIds ?? []);
    const knownUnits = new Set([...(await run.householdIds(units, unitRefs)), ...newUnits]);
    const knownCategories = new Set([
      ...(await run.householdIds(categories, categoryRefs)),
      ...newCategories,
    ]);
    const validRecipes = parsedRecipes.filter(({ index, row }) => {
      const badUnit = row.ingredients.find((i) => i.unitId && !knownUnits.has(i.unitId));
      if (badUnit) {
        run.reject('recipes', index, row.id, `Unit not found: ${badUnit.unitId}`);
        return false;
      }
      const badCategory = (row.categoryIds ?? []).find((id) => !knownCategories.has(id));
      if (badCategory) {
        run.reject('recipes', index, row.id, `Category not found: ${badCategory}`);
        return false;
      }
      return true;
    });
    const recipeRows = await run.classify('recipes', recipes, validRecipes);
    const newRecipes = await run.commit('recipes', recipeRows, async (tx, list) => {
      for (const r of list) {
        const row = await writeRecipe(tx, householdId, run.userId, r.row);
        if (!row) throw new Error(`Recipe ${r.row.id} belongs to another household`);
      }
    });

    // ---- meal plan --------------------------------------------------------------------------
    const parsedPlan = run.parse('mealPlan', body.mealPlan, mealPlanEntryInput);
    const planRecipeRefs = parsedPlan.flatMap(({ row }) => (row.recipeId ? [row.recipeId] : []));
    const knownRecipes = new Set([
      ...(await run.householdIds(recipes, planRecipeRefs)),
      ...newRecipes,
    ]);
    const validPlan = parsedPlan.filter(({ index, row }) => {
      if (row.recipeId && !knownRecipes.has(row.recipeId)) {
        run.reject('mealPlan', index, row.id, `Recipe not found: ${row.recipeId}`);
        return false;
      }
      return true;
    });
    const planRows = await run.classify('mealPlan', mealPlanEntries, validPlan);
    await run.commit('mealPlan', planRows, async (tx, list) => {
      for (const part of chunks(list)) {
        await tx
          .insert(mealPlanEntries)
          .values(
            part.map(({ row }) => ({
              id: row.id,
              householdId,
              date: row.date,
              meal: row.meal,
              recipeId: row.recipeId ?? null,
              label: row.label,
              servings: row.servings,
            })),
          )
          .onConflictDoUpdate({
            target: mealPlanEntries.id,
            set: {
              date: sql`excluded.date`,
              meal: sql`excluded.meal`,
              recipeId: sql`excluded.recipe_id`,
              label: sql`excluded.label`,
              servings: sql`excluded.servings`,
            },
            setWhere: eq(mealPlanEntries.householdId, householdId),
          });
      }
    });

    // ---- rules -----------------------------------------------------------------------------
    const parsedRules = run.parse('rules', body.rules, mealPlanRuleInput);
    const rulesKnownRecipes = new Set([
      ...knownRecipes,
      ...(await run.householdIds(
        recipes,
        parsedRules.flatMap(({ row }) => row.recipeIds),
      )),
    ]);
    const rulesKnownCategories = new Set([
      ...knownCategories,
      ...(await run.householdIds(
        categories,
        parsedRules.flatMap(({ row }) => row.categoryIds),
      )),
    ]);
    const existingRules = await c.var.db
      .select({
        id: mealPlanRules.id,
        dayOfWeek: mealPlanRules.dayOfWeek,
        meal: mealPlanRules.meal,
      })
      .from(mealPlanRules)
      .where(eq(mealPlanRules.householdId, householdId));
    const slotOwner = new Map(existingRules.map((r) => [`${r.dayOfWeek}|${r.meal}`, r.id]));
    const validRules = parsedRules.filter(({ index, row }) => {
      const badRecipe = row.recipeIds.find((id) => !rulesKnownRecipes.has(id));
      if (badRecipe) {
        run.reject('rules', index, row.id, `Recipe not found: ${badRecipe}`);
        return false;
      }
      const badCategory = row.categoryIds.find((id) => !rulesKnownCategories.has(id));
      if (badCategory) {
        run.reject('rules', index, row.id, `Category not found: ${badCategory}`);
        return false;
      }
      const slot = `${row.dayOfWeek}|${row.meal}`;
      const owner = slotOwner.get(slot);
      if (owner && owner !== row.id) {
        run.reject('rules', index, row.id, `Another rule already plans this slot (id ${owner})`);
        return false;
      }
      // The rule moves: its old slot is free again.
      for (const [key, id] of slotOwner) if (id === row.id) slotOwner.delete(key);
      slotOwner.set(slot, row.id);
      return true;
    });
    const ruleRows = await run.classify('rules', mealPlanRules, validRules);
    await run.commit('rules', ruleRows, async (tx, list) => {
      for (const { row } of list) {
        const fields = {
          dayOfWeek: row.dayOfWeek,
          meal: row.meal,
          kind: row.kind,
          tagFilter: row.tagFilter,
          categoryIds: row.categoryIds,
          recipeIds: row.recipeIds,
          servings: row.servings,
          active: row.active,
        };
        await tx
          .insert(mealPlanRules)
          .values({ id: row.id, householdId, ...fields })
          .onConflictDoUpdate({
            target: mealPlanRules.id,
            set: { ...fields, updatedAt: new Date() },
            setWhere: eq(mealPlanRules.householdId, householdId),
          });
      }
    });

    // Keep the section order stable in the response for readers diffing two runs.
    run.result.errors.sort(
      (a, b) =>
        importSections.indexOf(a.section) - importSections.indexOf(b.section) || a.index - b.index,
    );
    return c.json(run.result);
  });

  return app;
}
