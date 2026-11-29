import type { Serving } from '@vigortally/schema';

export interface GramUnit {
  name: string;
  /** Grams per unit when the food doesn't say; null when there is no sensible default. */
  gramsDefault: number | null;
}

export interface GramLookup {
  units: ReadonlyMap<string, GramUnit>;
  /** Serving sizes per food id. */
  servings: ReadonlyMap<string, readonly Serving[]>;
}

export interface AmountIngredient {
  foodId: string | null;
  grams: number | null;
  quantity?: number | null;
  unitId?: string | null;
}

/**
 * Grams of an ingredient. An explicit `grams` wins. Otherwise `quantity × unit` is turned
 * into grams with, in this order: the linked food's serving of the same name ("tbsp" on
 * oats = 8 g), the unit's default (1 tbsp = 15 g), or not at all (null: untracked).
 */
export function resolveGrams(ingredient: AmountIngredient, lookup: GramLookup): number | null {
  if (ingredient.grams != null) return ingredient.grams;
  const { quantity, unitId } = ingredient;
  if (quantity == null || !unitId) return null;
  const unit = lookup.units.get(unitId);
  if (!unit) return null;
  const name = unit.name.trim().toLowerCase();
  const serving = ingredient.foodId
    ? lookup.servings.get(ingredient.foodId)?.find((s) => s.label.trim().toLowerCase() === name)
    : undefined;
  if (serving) return quantity * serving.grams;
  if (unit.gramsDefault != null) return quantity * unit.gramsDefault;
  return null;
}

/** Units every household starts with. Volumes assume roughly the density of water. */
export const defaultUnits: readonly GramUnit[] = [
  { name: 'g', gramsDefault: 1 },
  { name: 'kg', gramsDefault: 1000 },
  { name: 'ml', gramsDefault: 1 },
  { name: 'l', gramsDefault: 1000 },
  { name: 'tsp', gramsDefault: 5 },
  { name: 'tbsp', gramsDefault: 15 },
  { name: 'cup', gramsDefault: 240 },
  { name: 'pinch', gramsDefault: 0.5 },
  // Depend on the food; set a serving with this name on the food to make them count.
  { name: 'piece', gramsDefault: null },
  { name: 'clove', gramsDefault: null },
  { name: 'slice', gramsDefault: null },
  { name: 'can', gramsDefault: null },
];
