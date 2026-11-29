ALTER TABLE "meal_plan_entries" ALTER COLUMN "recipe_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "meal_plan_entries" ADD COLUMN "label" text DEFAULT '' NOT NULL;