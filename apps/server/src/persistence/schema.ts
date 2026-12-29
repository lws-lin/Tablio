import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Board, Outcome, PublicEvent } from "@tablio/contracts/werewolf";
import type { PlayMode } from "@tablio/contracts";
import type { MatchState } from "@tablio/werewolf/engine";

const millis = (name: string) => bigint(name, { mode: "number" });
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const rooms = pgTable(
  "rooms",
  {
    id: uuid("room_id").defaultRandom().primaryKey(),
    code: text("code").notNull(),
    inviteId: uuid("invite_id").notNull().unique(),
    gameId: text("game_id").notNull(),
    hostId: uuid("host_id").notNull(),
    mode: text("play_mode").$type<PlayMode>().notNull().default("online"),
    narratorId: uuid("narrator_id"),
    status: text("status")
      .$type<"lobby" | "playing" | "result" | "closed">()
      .notNull()
      .default("lobby"),
    config: jsonb("config").$type<Board>().notNull(),
    configVersion: integer("config_version").notNull().default(1),
    locked: boolean("locked").notNull(),
    allowSeats: boolean("allow_seats").notNull(),
    activeMatchId: uuid("active_match_id"),
  },
  (t) => [
    uniqueIndex("rooms_live_code")
      .on(t.code)
      .where(sql`${t.status} <> 'closed'`),
    check(
      "rooms_play_mode",
      sql`${t.mode} = 'local' or (${t.mode} = 'online' and ${t.narratorId} is null)`,
    ),
    check(
      "rooms_status",
      sql`${t.status} in ('lobby','playing','result','closed')`,
    ),
    check(
      "rooms_current_match",
      sql`(${t.status} in ('playing','result')) = (${t.activeMatchId} is not null)`,
    ),
  ],
);

export const members = pgTable(
  "members",
  {
    id: uuid("member_id").primaryKey(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    avatar: text("avatar"),
    seat: integer("seat").notNull(),
    readyVersion: integer("ready_version"),
    online: boolean("online").notNull().default(false),
    connectionVersion: integer("connection_version").notNull().default(0),
    offlineAt: instant("offline_at"),
    sessionDigest: text("session_digest"),
  },
  (t) => [
    unique().on(t.roomId, t.seat),
    check("members_seat", sql`${t.seat} between 1 and 18`),
  ],
);

// snapshot contains private cards. Only the server-side engine can consume it.
export const matches = pgTable(
  "matches",
  {
    id: uuid("match_id").primaryKey(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id),
    rulesVersion: text("rules_version").notNull(),
    engineVersion: integer("engine_version").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    revision: integer("revision").notNull().default(1),
    generation: integer("timer_generation").notNull().default(1),
    snapshot: jsonb("snapshot").$type<MatchState>().notNull(),
    phaseId: integer("phase_id").notNull(),
    checkpoint: millis("checkpoint_ms").notNull(),
    pausedMs: millis("paused_ms"),
    abortPoll: jsonb("abort_poll").$type<{
      id: string;
      deadline: number;
      wasPaused: boolean;
      electorate: number[];
      votes: Record<number, boolean>;
    }>(),
    cooldownUntil: millis("abort_cooldown_ms"),
    speakerDeadline: millis("speaker_deadline_ms"),
    pausedSpeakerMs: millis("paused_speaker_ms"),
    hostDeadline: millis("host_deadline_ms"),
    emptyDeadline: millis("empty_deadline_ms"),
    outcome: jsonb("outcome").$type<Outcome>(),
    endedAt: instant("ended_at"),
    expiresAt: instant("expires_at"),
  },
  (t) => [
    uniqueIndex("one_live_match_per_room")
      .on(t.roomId)
      .where(sql`${t.endedAt} is null`),
    index("matches_expiry")
      .on(t.expiresAt)
      .where(sql`${t.expiresAt} is not null`),
    check(
      "match_lifecycle",
      sql`(${t.endedAt} is null) = (${t.expiresAt} is null) and (${t.endedAt} is null) = (${t.outcome} is null)`,
    ),
    check("matches_pause", sql`${t.pausedMs} >= 0`),
  ],
);

export const matchPlayers = pgTable(
  "match_players",
  {
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    memberId: uuid("member_id").notNull(),
    seat: integer("seat").notNull(),
    name: text("name").notNull(),
    recoveryDigest: text("recovery_digest"),
    credentialVersion: integer("credential_version").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.memberId] }),
    unique().on(t.matchId, t.seat),
  ],
);

export type MatchEvent =
  PublicEvent | { type: "match.started"; matchId: string };
export const matchEvents = pgTable(
  "match_events",
  {
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    event: jsonb("event").$type<MatchEvent>().notNull(),
    visibility: text("visibility").notNull().default("participants"),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.seq] })],
);

export const receipts = pgTable(
  "action_receipts",
  {
    matchId: uuid("match_id").notNull(),
    memberId: uuid("member_id").notNull(),
    actionId: text("action_id").notNull(),
    digest: text("digest").notNull(),
    acceptedAt: instant("accepted_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.memberId, t.actionId] }),
    foreignKey({
      columns: [t.matchId, t.memberId],
      foreignColumns: [matchPlayers.matchId, matchPlayers.memberId],
    }).onDelete("cascade"),
  ],
);

export type GameRow = typeof matches.$inferSelect;
export type RoomRow = typeof rooms.$inferSelect;
export type MemberRow = typeof members.$inferSelect;
