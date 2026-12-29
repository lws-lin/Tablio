ALTER TABLE "rooms" ADD COLUMN "play_mode" text DEFAULT 'online' NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "narrator_id" uuid;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_play_mode" CHECK ("rooms"."play_mode" = 'local' or ("rooms"."play_mode" = 'online' and "rooms"."narrator_id" is null));