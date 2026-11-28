ALTER TABLE "cases" ADD COLUMN "next_contact_at" timestamp with time zone;
ALTER TABLE "cases" ADD COLUMN "last_contacted_at" timestamp with time zone;

CREATE TABLE "case_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"type" text NOT NULL,
	"message" text,
	"details" text,
	"created_at" timestamp with time zone DEFAULT now()
);

ALTER TABLE "case_events" ADD CONSTRAINT "case_events_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "case_events" ADD CONSTRAINT "case_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
CREATE INDEX "case_events_case_id_created_at_idx" ON "case_events" USING btree ("case_id","created_at");
CREATE INDEX "cases_next_contact_at_idx" ON "cases" USING btree ("next_contact_at");
