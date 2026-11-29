CREATE TYPE "public"."meal_plan_rule_kind" AS ENUM('filter', 'fixed');--> statement-breakpoint
CREATE TABLE "meal_plan_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"household_id" uuid NOT NULL,
	"day_of_week" smallint NOT NULL,
	"meal" "meal" NOT NULL,
	"kind" "meal_plan_rule_kind" DEFAULT 'filter' NOT NULL,
	"tag_filter" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"category_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"recipe_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"servings" real,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meal_plan_rules_day_of_week_check" CHECK ("meal_plan_rules"."day_of_week" between 1 and 7)
);
--> statement-breakpoint
ALTER TABLE "meal_plan_rules" ADD CONSTRAINT "meal_plan_rules_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meal_plan_rules_slot_unique" ON "meal_plan_rules" USING btree ("household_id","day_of_week","meal");