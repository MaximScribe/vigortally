/** Units for structured ingredient amounts. */
import { unitInput, type Unit } from '@vigortally/schema';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppEnv } from '../context';
import { isUniqueViolation } from '../db/errors';
import { units } from '../db/schema';
import { fail } from '../http/errors';
import { pathId } from '../http/params';
import { readBody } from '../http/validate';
import { ensureUnits, loadUnits } from '../lib/kitchenData';

export function unitRoutes() {
  const app = new Hono<AppEnv>();

  /** The household's units; the defaults are added the first time. */
  app.get('/units', async (c) => {
    await ensureUnits(c.var.db, c.var.user.householdId);
    return c.json(await loadUnits(c.var.db, c.var.user.householdId));
  });

  app.put('/units/:id', async (c) => {
    const id = pathId(c);
    const input = await readBody(c, unitInput);
    if (input.id !== id) fail(400, 'id_mismatch');
    const householdId = c.var.user.householdId;
    // Seed first, so a custom unit isn't mistaken for a set-up household.
    await ensureUnits(c.var.db, householdId);
    const fields = { name: input.name, gramsDefault: input.gramsDefault };
    let row;
    try {
      [row] = await c.var.db
        .insert(units)
        .values({ id, householdId, ...fields })
        .onConflictDoUpdate({
          target: units.id,
          set: fields,
          setWhere: eq(units.householdId, householdId),
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error))
        fail(409, 'name_taken', `There is already a unit "${input.name}"`);
      throw error;
    }
    if (!row) fail(409, 'id_conflict');
    return c.json({ id: row.id, name: row.name, gramsDefault: row.gramsDefault } satisfies Unit);
  });

  /** Ingredients that used the unit keep their text and count as untracked. */
  app.delete('/units/:id', async (c) => {
    const id = pathId(c);
    await c.var.db
      .delete(units)
      .where(and(eq(units.id, id), eq(units.householdId, c.var.user.householdId)));
    return c.body(null, 204);
  });

  return app;
}
