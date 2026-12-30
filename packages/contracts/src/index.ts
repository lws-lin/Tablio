import { z } from "zod";
import {
  actionEnvelope,
  boardSchema,
  type Board,
  type PlayerView,
} from "./werewolf";
const version = z.int().positive();
const matchId = z.string().uuid();
const name = z.string().trim().min(1).max(12);
export const avatarSize = 96;
export const avatarLimit = 12 * 1024;
const jpegPrefix = "data:image/jpeg;base64,";
// Only accept the square JPEG thumbnails produced by the profile editor.
// Inspect the frame size before broadcasting to other players' browsers.
export const avatarImage = z.string().refine((url) => {
  if (url.length > avatarLimit || !url.startsWith(jpegPrefix)) return false;
  const body = url.slice(jpegPrefix.length);
  if (body.length % 4 || !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(body))
    return false;
  const bytes = atob(body);
  if (!bytes.endsWith("\xff\xd9")) return false;
  const word = (i: number) =>
    bytes.charCodeAt(i) * 256 + bytes.charCodeAt(i + 1);
  for (let i = 2; i + 9 < bytes.length && bytes.charCodeAt(i) === 0xff;) {
    const marker = bytes.charCodeAt(i + 1);
    const length = word(i + 2);
    if (length < 2 || i + 2 + length > bytes.length - 2) return false;
    if (marker === 0xc0 || marker === 0xc2)
      return (
        length >= 11 && word(i + 5) === avatarSize && word(i + 7) === avatarSize
      );
    if (marker === 0xda) return false;
    i += 2 + length;
  }
  return false;
});
const profile = { name, avatar: avatarImage.nullable().optional() };
export const recoveryCode = z
  .string()
  .max(32)
  .transform((value) => value.replace(/[\s-]/g, "").toUpperCase())
  .pipe(z.string().regex(/^[A-HJ-NP-Z2-9]{12}$/));
export const personalCode = z.object({
  matchId: z.string().uuid(),
  memberId: z.string().uuid(),
  version: z.number().int().positive(),
  code: recoveryCode,
});
export type PersonalCode = z.infer<typeof personalCode>;
const playMode = z.enum(["online", "local"]);
export type PlayMode = z.infer<typeof playMode>;
export const command = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("create"),
    mode: playMode.optional(),
    ...profile,
    gameId: z.string().optional(),
  }),
  z.object({
    type: z.literal("join"),
    ...profile,
    code: z.string().regex(/^\d{6}$/),
  }),
  z.object({
    type: z.literal("invite"),
    inviteId: z.string().uuid(),
    ...profile,
    replace: z.boolean().optional(),
  }),
  z.object({ type: z.literal("transfer"), id: z.string().uuid() }),
  z.object({ type: z.literal("kick"), id: z.string().uuid() }),
  z.strictObject({
    type: z.literal("narrator"),
    id: z.string().uuid(),
    matchId: matchId.optional(),
  }),
  z.object({
    type: z.literal("settings"),
    mode: playMode.optional(),
    locked: z.boolean().optional(),
    allowSeats: z.boolean().optional(),
  }),
  z.object({ type: z.literal("close") }),
  z.strictObject({ type: z.literal("start"), version: version.optional() }),
  z.strictObject({ type: z.literal("configure"), version, board: boardSchema }),
  actionEnvelope,
  z.strictObject({
    type: z.literal("match.narrated"),
    matchId,
    phaseId: version,
  }),
  z.strictObject({
    type: z.literal("match.pause"),
    matchId,
    paused: z.boolean(),
  }),
  z.strictObject({ type: z.literal("match.abort"), matchId }),
  z.strictObject({
    type: z.literal("match.ballot"),
    matchId,
    pollId: z.string().uuid(),
    agree: z.boolean(),
  }),
  z.strictObject({ type: z.literal("match.rematch"), matchId }),
  z.strictObject({ type: z.literal("match.sync") }),
  z.object({ type: z.literal("reset") }),
  z.object({ type: z.literal("resume"), token: z.string().uuid() }),
  z
    .object({
      type: z.literal("recover"),
      code: z.string().regex(/^\d{6}$/),
      recoveryCode,
    })
    .strict(),
  z
    .object({ type: z.literal("regenerate"), matchId: z.string().uuid() })
    .strict(),
  z.object({ type: z.literal("seat"), seat: z.number().int().positive() }),
  z.strictObject({
    type: z.literal("ready"),
    ready: z.boolean(),
    version: version.optional(),
  }),
  z.object({ type: z.literal("rename"), ...profile }),
  z.object({ type: z.literal("leave") }),
]);
export type Command = z.infer<typeof command>;
export type Member = {
  id: string;
  name: string;
  avatar?: string | null;
  seat: number;
  ready: boolean;
  online: boolean;
};
export type Game = {
  formal?: boolean;
  id: string;
  title: string;
  genre: string;
  capacity: number;
  rules: string[];
};
// One 40 ms packet of mono PCM16. Voice grants are connection-local and
// never enter the game snapshot or the replay.
export const voiceRate = 16000;
export const voiceSamples = 640;
export const maxOpenMics = 3;
// A grant permits applying. Only position zero actually opens the mic.
export type MicSlot = { id: string; request: number; position: number };
export type VoiceGrant = {
  id: string;
  channel: "table" | "wolves";
  talk: boolean;
};
export type Room = {
  voice?: VoiceGrant;
  mode?: PlayMode;
  narratorId?: string;
  gameId: string;
  inviteId: string;
  hostId: string;
  locked: boolean;
  allowSeats: boolean;
  phase: "lobby" | "waiting" | "playing" | "result";
  board?: Board;
  configVersion?: number;
  matchId?: string;
  code: string;
  capacity: number;
  members: Member[];
};
export type MatchView = PlayerView & {
  voice?: VoiceGrant;
  mode?: PlayMode;
  narratorId?: string;
  serverNow: number;
  paused: boolean;
  remainingMs: number | null;
  hostId: string | null;
  offline?: number[];
  poll?: {
    id: string;
    deadline: number;
    required: number;
    yes: number;
    canVote: boolean;
    vote?: boolean;
  };
  cooldownUntil?: number;
};
export type MatchPacket = {
  connection: string;
  sequence: number;
  code: string;
  inviteId: string;
  view: MatchView;
};
export type Reply =
  | { ok: false; error: string; code?: string }
  | {
      ok: true;
      actionId?: string;
      parked?: boolean;
      session?: {
        token: string;
        id: string;
        inviteId: string;
        recoveryVersion?: number;
        standbyToken?: string;
      };
    };
export interface Requests {
  "voice.listen": (id: string, enabled: boolean, request?: number) => void;
  "voice.up": (id: string, pcm: ArrayBuffer) => void;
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
  "voice.slot": (slot: MicSlot) => void;
  "voice.down": (
    id: string,
    seat: number,
    pcm: ArrayBuffer | Uint8Array,
  ) => void;
  avatars: (images: Record<string, string>) => void;
  "match.view": (packet: MatchPacket) => void;
  "match.deal": (value: {
    token: string;
    standbyToken: string;
    personal: PersonalCode;
  }) => void;
  personalCode: (value: PersonalCode) => void;
  catalog: (games: Game[]) => void;
  removed: (reason: string) => void;
  snapshot: (room: Room | null) => void;
}
