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
  guardAndSaveKills: z.boolean().default(true),
  nightSeconds: seconds.default(30),
  witchSeconds: seconds.default(20),
  speechSeconds: seconds.default(90),
  discussionSeconds: seconds.default(180),
  voteSeconds: seconds.default(30),
  pkSeconds: seconds.default(60),
  lastWordsSeconds: seconds.default(60),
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

// Only the opening phase is implemented. Never extend a view from internal state.
export type DealView = {
  matchId: string;
  phase: "deal";
  phaseId: number;
  rulesVersion: string;
  board: Board;
  players: Seat[];
  self: { seat: number; card: StartingCard };
  teammates: { seat: number; role: WolfRole }[];
};
