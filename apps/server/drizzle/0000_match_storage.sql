CREATE TABLE "match_events" (
	"match_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"event" jsonb NOT NULL,
	"visibility" text DEFAULT 'participants' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_events_match_id_seq_pk" PRIMARY KEY("match_id","seq")
);
--> statement-breakpoint
CREATE TABLE "match_players" (
	"match_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"seat" integer NOT NULL,
	"name" text NOT NULL,
	"recovery_digest" text,
	"credential_version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "match_players_match_id_member_id_pk" PRIMARY KEY("match_id","member_id"),
	CONSTRAINT "match_players_match_id_seat_unique" UNIQUE("match_id","seat")
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"match_id" uuid PRIMARY KEY NOT NULL,
	"room_id" uuid NOT NULL,
	"rules_version" text NOT NULL,
	"engine_version" integer NOT NULL,
	"schema_version" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"timer_generation" integer DEFAULT 1 NOT NULL,
	"snapshot" jsonb NOT NULL,
	"phase_id" integer NOT NULL,
	"checkpoint_ms" bigint NOT NULL,
	"paused_ms" bigint,
	"host_deadline_ms" bigint,
	"empty_deadline_ms" bigint,
	"outcome" jsonb,
	"ended_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "match_lifecycle" CHECK (("matches"."ended_at" is null) = ("matches"."expires_at" is null) and ("matches"."ended_at" is null) = ("matches"."outcome" is null)),
	CONSTRAINT "matches_pause" CHECK ("matches"."paused_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "members" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"room_id" uuid NOT NULL,
	"name" text NOT NULL,
	"seat" integer NOT NULL,
	"ready_version" integer,
	"online" boolean DEFAULT false NOT NULL,
	"connection_version" integer DEFAULT 0 NOT NULL,
	"offline_at" timestamp with time zone,
	"session_digest" text,
	CONSTRAINT "members_room_id_seat_unique" UNIQUE("room_id","seat"),
	CONSTRAINT "members_seat" CHECK ("members"."seat" between 1 and 18)
);
--> statement-breakpoint
CREATE TABLE "action_receipts" (
	"match_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"action_id" text NOT NULL,
	"digest" text NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_receipts_match_id_member_id_action_id_pk" PRIMARY KEY("match_id","member_id","action_id")
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"room_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"invite_id" uuid NOT NULL,
	"game_id" text NOT NULL,
	"host_id" uuid NOT NULL,
	"status" text DEFAULT 'lobby' NOT NULL,
	"config" jsonb NOT NULL,
	"config_version" integer DEFAULT 1 NOT NULL,
	"locked" boolean NOT NULL,
	"allow_seats" boolean NOT NULL,
	"active_match_id" uuid,
	CONSTRAINT "rooms_invite_id_unique" UNIQUE("invite_id"),
	CONSTRAINT "rooms_status" CHECK ("rooms"."status" in ('lobby','playing','result','closed')),
	CONSTRAINT "rooms_current_match" CHECK (("rooms"."status" in ('playing','result')) = ("rooms"."active_match_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "match_events" ADD CONSTRAINT "match_events_match_id_matches_match_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"("match_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_players" ADD CONSTRAINT "match_players_match_id_matches_match_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"("match_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_room_id_rooms_room_id_fk" FOREIGN KEY ("room_id") REFERENCES "rooms"("room_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_room_id_rooms_room_id_fk" FOREIGN KEY ("room_id") REFERENCES "rooms"("room_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_receipts" ADD CONSTRAINT "action_receipts_match_id_member_id_match_players_match_id_member_id_fk" FOREIGN KEY ("match_id","member_id") REFERENCES "match_players"("match_id","member_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_live_match_per_room" ON "matches" USING btree ("room_id") WHERE "matches"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "matches_expiry" ON "matches" USING btree ("expires_at") WHERE "matches"."expires_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "rooms_live_code" ON "rooms" USING btree ("code") WHERE "rooms"."status" <> 'closed';
