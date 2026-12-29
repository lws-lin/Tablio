ALTER TABLE "matches" ADD COLUMN "abort_poll" jsonb;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "abort_cooldown_ms" bigint;