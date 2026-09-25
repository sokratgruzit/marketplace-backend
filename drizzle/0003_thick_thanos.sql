CREATE TABLE "users"."user_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text DEFAULT 'Мой адрес' NOT NULL,
	"postal_code" text NOT NULL,
	"country" text DEFAULT 'Россия' NOT NULL,
	"region" text NOT NULL,
	"city" text NOT NULL,
	"street" text NOT NULL,
	"house" text NOT NULL,
	"flat" text,
	"formatted_address" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users"."users" ADD COLUMN "avatar_url" text;--> statement-breakpoint
ALTER TABLE "users"."users" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "users"."user_addresses" ADD CONSTRAINT "user_addresses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"."users"("id") ON DELETE cascade ON UPDATE no action;