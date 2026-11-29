import { id as idSchema } from '@vigortally/schema';
import type { Context } from 'hono';
import { notFound } from './errors';

/** The `:id` path parameter as a UUID; anything else is a 404. */
export function pathId(c: Context): string {
  const result = idSchema.safeParse(c.req.param('id'));
  if (!result.success) notFound();
  return result.data;
}
