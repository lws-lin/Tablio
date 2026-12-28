import { z } from "zod";
const name = z.string().trim().min(1).max(12);
export const command = z.discriminatedUnion("type", [
  z.object({ type: z.literal("create"), name, gameId: z.string().optional() }),
  z.object({
    type: z.literal("join"),
    name,
    code: z.string().regex(/^\d{6}$/),
  }),
  z.object({
    type: z.literal("invite"),
    inviteId: z.string().uuid(),
    name,
    replace: z.boolean().optional(),
  }),
  z.object({ type: z.literal("transfer"), id: z.string().uuid() }),
  z.object({ type: z.literal("kick"), id: z.string().uuid() }),
  z.object({
    type: z.literal("settings"),
    locked: z.boolean().optional(),
    allowSeats: z.boolean().optional(),
  }),
  z.object({ type: z.literal("close") }),
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("reset") }),
  z.object({ type: z.literal("resume"), token: z.string().uuid() }),
  z.object({ type: z.literal("seat"), seat: z.number().int().positive() }),
  z.object({ type: z.literal("ready"), ready: z.boolean() }),
  z.object({ type: z.literal("rename"), name }),
  z.object({ type: z.literal("leave") }),
]);
export type Command = z.infer<typeof command>;
export type Member = {
  id: string;
  name: string;
  seat: number;
  ready: boolean;
  online: boolean;
};
export type Game = {
  id: string;
  title: string;
  genre: string;
  capacity: number;
  rules: string[];
};
export type Room = {
  gameId: string;
  inviteId: string;
  hostId: string;
  locked: boolean;
  allowSeats: boolean;
  phase: "lobby" | "waiting";
  code: string;
  capacity: number;
  members: Member[];
};
export type Reply =
  | { ok: false; error: string }
  | { ok: true; session?: { token: string; id: string; inviteId: string } };
export interface Requests {
  command: (data: Command, reply: (result: Reply) => void) => void;
}
export function canStart(room: Room) {
  return (
    room.phase === "lobby" &&
    room.members.length === room.capacity &&
    room.members.every((m) => m.online && m.ready)
  );
}
export interface Events {
  catalog: (games: Game[]) => void;
  removed: (reason: string) => void;
  snapshot: (room: Room | null) => void;
}
