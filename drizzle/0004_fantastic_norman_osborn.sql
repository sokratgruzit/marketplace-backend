CREATE SCHEMA "disputes";
--> statement-breakpoint
CREATE TABLE "disputes"."dispute_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dispute_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"message" text NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "disputes"."disputes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"claimant_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"description" text NOT NULL,
	"status" text DEFAULT 'opened' NOT NULL,
	"resolution_summary" text,
	"arbiter_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders"."orders" ADD COLUMN "shipping_cost" integer;--> statement-breakpoint
ALTER TABLE "orders"."orders" ADD COLUMN "final_amount" integer;--> statement-breakpoint
ALTER TABLE "orders"."orders" ADD COLUMN "invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "disputes"."dispute_messages" ADD CONSTRAINT "dispute_messages_dispute_id_disputes_id_fk" FOREIGN KEY ("dispute_id") REFERENCES "disputes"."disputes"("id") ON DELETE cascade ON UPDATE no action;