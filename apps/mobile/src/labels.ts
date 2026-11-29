import type { Meal, PlanMeal } from '@vigortally/schema';

export const mealLabels: Record<Meal, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snacks',
};

/** Meal plan slots: the diary meals plus side dishes, drinks and desserts. */
export const planMealLabels: Record<PlanMeal, string> = {
  ...mealLabels,
  snack: 'Snack',
  side: 'Side',
  drink: 'Drink',
  dessert: 'Dessert',
};
