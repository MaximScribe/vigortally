ALTER TABLE "recipes" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "prep_minutes" integer;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "cook_minutes" integer;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "total_minutes" integer;