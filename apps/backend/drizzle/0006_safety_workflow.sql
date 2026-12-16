ALTER TABLE "safety_reports" ADD COLUMN "assigned_to" uuid;
ALTER TABLE "safety_reports" ADD COLUMN "needs_follow_up" boolean DEFAULT false;
ALTER TABLE "safety_reports" ADD COLUMN "response_checklist" text;
ALTER TABLE "safety_reports" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now();

ALTER TABLE "safety_reports" ADD CONSTRAINT "safety_reports_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;

CREATE TABLE "safety_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"safety_report_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"type" text NOT NULL,
	"message" text,
	"details" text,
	"created_at" timestamp with time zone DEFAULT now()
);

ALTER TABLE "safety_events" ADD CONSTRAINT "safety_events_safety_report_id_safety_reports_id_fk" FOREIGN KEY ("safety_report_id") REFERENCES "public"."safety_reports"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "safety_events" ADD CONSTRAINT "safety_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
CREATE INDEX "safety_events_report_id_created_at_idx" ON "safety_events" USING btree ("safety_report_id","created_at");
