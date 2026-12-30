import { z } from "zod";

export const roleId = z.enum([
  "wolf",
  "wolfKing",
  "whiteWolfKing",
  "seer",
  "witch",
  "hunter",
  "guard",
  "idiot",
  "knight",
  "villager",
]);
export type RoleId = z.infer<typeof roleId>;
export const roleInfo = {
  wolf: { name: "普通狼人", group: "wolf" },
  wolfKing: { name: "狼王", group: "wolf" },
  whiteWolfKing: { name: "白狼王", group: "wolf" },
  seer: { name: "预言家", group: "god" },
  witch: { name: "女巫", group: "god" },
  hunter: { name: "猎人", group: "god" },
  guard: { name: "守卫", group: "god" },
  idiot: { name: "白痴", group: "god" },
  knight: { name: "骑士", group: "god" },
  villager: { name: "平民", group: "villager" },
} as const satisfies Record<
  RoleId,
  { name: string; group: "wolf" | "god" | "villager" }
>;
export type WolfRole = {
  [R in RoleId]: (typeof roleInfo)[R]["group"] extends "wolf" ? R : never;
}[RoleId];
export function isWolf(role: RoleId): role is WolfRole {
  return roleInfo[role].group === "wolf";
}

export const tableSize = z.int().min(5).max(18);
const seconds = z.int().positive();
export const boardSchema = z.strictObject({
  size: tableSize,
  counts: z.partialRecord(roleId, z.int().min(0).max(18)),
  victory: z.enum(["parity", "eliminateGroup", "eliminateAll"]),
  sheriff: z.boolean(),
  canExplode: z
    .strictObject({
      wolf: z.boolean(),
      wolfKing: z.boolean(),
      whiteWolfKing: z.boolean(),
    })
    .default({ wolf: true, wolfKing: true, whiteWolfKing: true }),
  lastWords: z
    .enum(["all", "firstNightAndExile", "exileOnly"])
    .default("firstNightAndExile"),
  shotLastWords: z.boolean().default(false),
  wolfSelfTarget: z.boolean().default(true),
  witchSelfSave: z
    .enum(["firstNight", "always", "never"])
    .default("firstNight"),
  witchDoublePotion: z.boolean().default(true),
  guardAndSaveKills: z.boolean().default(true),
  nightSeconds: seconds.default(30),
  witchSeconds: seconds.default(20),
  speechSeconds: seconds.default(90),
  discussionSeconds: seconds.default(180),
  voteSeconds: seconds.default(30),
  pkSeconds: seconds.default(60),
  lastWordsSeconds: seconds.default(60),
  nominationSeconds: seconds.default(30),
  withdrawalSeconds: seconds.default(15),
  directionSeconds: seconds.default(15),
  shotSeconds: seconds.default(20),
  badgeSeconds: seconds.default(20),
  speechMode: z.enum(["ordered", "free", "mixed"]).default("ordered"),
  extendSpeech: z.boolean().default(false),
  interruption: z.boolean().default(false),
  revealOnDeath: z.boolean().default(false),
  deadSeeRoles: z.boolean().default(false),
  showWolfChatInReplay: z.boolean().default(false),
  drawAfterCycles: z.int().positive().default(3),
});
export type Board = z.output<typeof boardSchema>;
export type BoardInput = z.input<typeof boardSchema>;
export const seatSchema = z.object({
  memberId: z.string().trim().min(1),
  seat: z.int().min(1).max(18),
  name: z.string().trim().min(1).max(12),
});
export type Seat = z.output<typeof seatSchema>;
export type StartingCard =
  | { role: "witch"; antidote: boolean; poison: boolean }
  | { role: "guard"; lastProtectedSeat: number | null }
  | { role: "knight"; canDuel: boolean }
  | { role: "seer"; inspections: { seat: number; camp: "wolf" | "good" }[] }
  | { role: Exclude<RoleId, "witch" | "guard" | "knight" | "seer"> };

// Personal views are projections. Never extend them from private engine state.
type BaseView = {
  matchId: string;
  deadlineAt: number | null;
  actions: Action["kind"][];
  phaseId: number;
  rulesVersion: string;
  board: Board;
  players: Seat[];
  self: { seat: number; card: StartingCard };
  teammates: { seat: number; role: WolfRole }[];
};

const target = seatSchema.shape.seat;
export const matchAction = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("confirm") }),
  // An explicit null is a vote to skip the attack. Missing input is an abstention.
  z.strictObject({ kind: z.literal("attack"), targetSeat: target.nullable() }),
  z.strictObject({
    kind: z.literal("wolfChat"),
    text: z.string().trim().min(1).max(200),
  }),
  z.strictObject({ kind: z.literal("inspect"), targetSeat: target }),
  z.strictObject({ kind: z.literal("protect"), targetSeat: target.nullable() }),
  z.strictObject({ kind: z.literal("save") }),
  z.strictObject({ kind: z.literal("poison"), targetSeat: target }),
  // The antidote always covers the locked attack. Only the poison needs a target.
  z.strictObject({ kind: z.literal("saveAndPoison"), targetSeat: target }),
  z.strictObject({ kind: z.literal("skipPotion") }),
  z.strictObject({ kind: z.literal("finishPotion") }),
  z.strictObject({ kind: z.literal("endSpeech") }),
  z.strictObject({ kind: z.literal("extendSpeech") }),
  z.strictObject({ kind: z.literal("requestMic") }),
  z.strictObject({ kind: z.literal("allowMic"), targetSeat: target }),
  z.strictObject({ kind: z.literal("explode"), targetSeat: target.optional() }),
  z.strictObject({ kind: z.literal("duel"), targetSeat: target }),
  z.strictObject({ kind: z.literal("shoot"), targetSeat: target.nullable() }),
  z.strictObject({ kind: z.literal("nominate"), running: z.boolean() }),
  z.strictObject({ kind: z.literal("withdraw") }),
  z.strictObject({
    kind: z.literal("direction"),
    direction: z.enum(["left", "right"]),
  }),
  z.strictObject({ kind: z.literal("badge"), targetSeat: target.nullable() }),
  z.strictObject({ kind: z.literal("vote"), targetSeat: target.nullable() }),
]);
export const actionEnvelope = z.strictObject({
  type: z.literal("match.action"),
  matchId: z.string().min(1).max(128),
  phaseId: z.int().positive(),
  actionId: z.string().trim().min(1).max(128),
  action: matchAction,
});
export type Action = z.infer<typeof matchAction>;
export type ActionEnvelope = z.infer<typeof actionEnvelope>;
export type ActionKind = Action["kind"];
export type Phase =
  | "deal"
  | "night"
  | "witch"
  | "nomination"
  | "campaign"
  | "withdrawal"
  | "sheriffVote"
  | "sheriffPkSpeech"
  | "sheriffPkVote"
  | "direction"
  | "shot"
  | "badge"
  | "lastWords"
  | "speech"
  | "discussion"
  | "vote"
  | "pkSpeech"
  | "pkVote"
  | "dusk"
  | "result";
export type Outcome =
  | { winner: "good"; reason: "wolvesEliminated" }
  | { winner: "wolves"; reason: Board["victory"] }
  | { winner: "draw"; reason: "simultaneous" | "peacefulCycles" };
export type Ballot = { seat: number; targetSeat: number | null };
export type Direction = Extract<Action, { kind: "direction" }>["direction"];
export type WolfMessage = { seat: number; text: string };
export type Potion = Extract<
  Action,
  { kind: "save" | "poison" | "saveAndPoison" | "skipPotion" }
>;
export type PublicEvent =
  | { type: "dawn"; day: number; deaths: number[] }
  | {
      type: "ballot";
      day: number;
      round: 1 | 2;
      votes: Ballot[];
      tied: number[];
      exiled: number | null;
    }
  | {
      type: "explosion";
      day: number;
      seat: number;
      role: WolfRole;
      targetSeat?: number;
    }
  | {
      type: "duel";
      day: number;
      seat: number;
      targetSeat: number;
      died: number;
    }
  | { type: "shot"; day: number; seat: number; targetSeat: number }
  | { type: "idiot"; day: number; seat: number }
  | { type: "nominations"; day: number; seats: number[] }
  | { type: "withdrawal"; day: number; seat: number }
  | {
      type: "sheriffBallot";
      day: number;
      round: 1 | 2;
      votes: Ballot[];
      tied: number[];
      elected: number | null;
    }
  | { type: "sheriff"; day: number; seat: number | null }
  | { type: "badge"; day: number; seat: number; targetSeat: number | null }
  | { type: "direction"; day: number; seat: number; direction: Direction }
  | { type: "finished"; day: number; outcome: Outcome };

export type NightReport = {
  day: number;
  attacks: Ballot[];
  protections?: Ballot[];
  targetSeat: number | null;
  inspections: { seat: number; targetSeat: number; camp: "wolf" | "good" }[];
  potions: { seat: number; choice: Potion }[];
  deaths: { seat: number; causes: ("attack" | "poison")[] }[];
  chat?: WolfMessage[];
};

export type DealView = BaseView & { phase: "deal"; confirmed: boolean };
// Every seat sees the same sequence, including after the last player of a role dies.
export type NightRole = "guard" | "wolf" | "seer" | "witch";
export type NightStep =
  | { kind: "sleep" }
  | { kind: "wake" }
  | { kind: "open" | "act" | "close"; role: NightRole }
  | { kind: "report"; role: "seer" };
export type PlayView = BaseView & {
  phase: Exclude<Phase, "deal"> | "resolution";
  nightStep?: NightStep;
  day: number;
  alive: number[];
  sheriff: number | null;
  running?: boolean;
  election?: { nominees: number[]; withdrawn: number[]; interrupted: boolean };
  protection?: number | null;
  revealed: { seat: number; role: RoleId }[];
  history: PublicEvent[];
  speaker?: number;
  micRequests?: number[];
  choices?: number[];
  vote?: number | null;
  wolfTeam?: { votes: Ballot[]; chat: WolfMessage[] };
  inspection?: number | null;
  attackTarget?: number | null;
  potion?: Potion;
  potionFinished?: true;
  result?: { outcome: Outcome; nights: NightReport[] };
};
export type PlayerView = DealView | PlayView;
