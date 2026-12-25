CREATE TYPE "public"."experience_kind" AS ENUM('work', 'education');--> statement-breakpoint
CREATE TABLE "experiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "experience_kind" NOT NULL,
	"title" text NOT NULL,
	"organization" text NOT NULL,
	"start_month" text NOT NULL,
	"end_month" text,
	"description" text,
	"audience" "audience" DEFAULT 'everyone' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "experiences_start_format" CHECK ("experiences"."start_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "experiences_end_format" CHECK ("experiences"."end_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "experiences_order" CHECK ("experiences"."end_month" >= "experiences"."start_month")
);
--> statement-breakpoint
ALTER TABLE "experiences" ADD CONSTRAINT "experiences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "experiences_user_idx" ON "experiences" USING btree ("user_id","kind","start_month" DESC NULLS LAST);