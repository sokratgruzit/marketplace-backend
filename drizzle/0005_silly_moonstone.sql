ALTER TABLE "orders"."order_items" ADD COLUMN "product_title" text DEFAULT 'Товар' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders"."order_items" ADD COLUMN "product_image" text;