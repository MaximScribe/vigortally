/** Recipe categories. */
import { categoryInput, type Category } from '@vigortally/schema';
import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppEnv } from '../context';
import { isUniqueViolation } from '../db/errors';
import { categories, mealPlanRules } from '../db/schema';
import { fail } from '../http/errors';
import { pathId } from '../http/params';
import { readBody } from '../http/validate';

export function categoryRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/categories', async (c) => {
    const rows: Category[] = await c.var.db
      .select({ id: categories.id, name: categories.name, colour: categories.colour })
      .from(categories)
      .where(eq(categories.householdId, c.var.user.householdId))
      .orderBy(categories.name);
    return c.json(rows);
  });

  app.put('/categories/:id', async (c) => {
    const id = pathId(c);
    const input = await readBody(c, categoryInput);
    if (input.id !== id) fail(400, 'id_mismatch');
    const householdId = c.var.user.householdId;
    const fields = { name: input.name, colour: input.colour };
    let row;
    try {
      [row] = await c.var.db
        .insert(categories)
        .values({ id, householdId, ...fields })
        .onConflictDoUpdate({
          target: categories.id,
          set: fields,
          setWhere: eq(categories.householdId, householdId),
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) {
        fail(409, 'name_taken', `There is already a category "${input.name}"`);
      }
      throw error;
    }
    if (!row) fail(409, 'id_conflict');
    return c.json({ id: row.id, name: row.name, colour: row.colour } satisfies Category);
  });

  /**
   * Removes the category from its recipes and from plan rules. A rule that filtered only on
   * this category is switched off rather than left to match every recipe.
   */
  app.delete('/categories/:id', async (c) => {
    const id = pathId(c);
    const householdId = c.var.user.householdId;
    await c.var.db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(categories)
        .where(and(eq(categories.id, id), eq(categories.householdId, householdId)))
        .returning({ id: categories.id });
      if (!deleted) return;
      const inRule = and(
        eq(mealPlanRules.householdId, householdId),
        sql`${mealPlanRules.categoryIds} ? ${id}`,
      );
      await tx
        .update(mealPlanRules)
        .set({
          categoryIds: sql`${mealPlanRules.categoryIds} - ${id}::text`,
          active: sql`case when ${mealPlanRules.categoryIds} = jsonb_build_array(${id}::text) then false else ${mealPlanRules.active} end`,
          updatedAt: new Date(),
        })
        .where(inRule);
    });
    return c.body(null, 204);
  });

  return app;
}
