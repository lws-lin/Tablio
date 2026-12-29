import { randomInt, randomUUID } from "node:crypto";
import { advance, timerFor, versions } from "@tablio/werewolf/engine";
import type { GameRow, MemberRow, RoomRow } from "./schema";

export type Clock = {
  now: () => number;
  wall: () => Date;
  randomBelow: (limit: number) => number;
  newMatchId: () => string;
};
export const productionClock: Clock = {
  now: () => Math.floor(performance.timeOrigin + performance.now()),
  wall: () => new Date(),
  randomBelow: (limit) => randomInt(limit),
  newMatchId: randomUUID,
};
export const HOST_MS = 60_000;
export const EMPTY_MS = 30 * 60_000;
export const POLL_MS = 30_000;
export const COOLDOWN_MS = 120_000;
export const RETENTION_MS = 7 * 24 * 60 * 60_000;

export type Frame = { room: RoomRow; game: GameRow; roster: MemberRow[] };
export type Wakeup = {
  roomId: string;
  matchId: string;
  phaseId: number;
  revision: number;
  generation: number;
  kind: "game" | "host" | "empty" | "speaker" | "poll";
  due: number;
};
export function wakeup(game: GameRow): Wakeup | null {
  if (game.endedAt) return null;
  const { id: matchId, roomId, revision, generation, phaseId } = game;
  const key = { matchId, roomId, revision, generation, phaseId };
  const tasks: Wakeup[] = [];
  if (game.abortPoll)
    tasks.push({ ...key, kind: "poll", due: game.abortPoll.deadline });
  if (game.emptyDeadline !== null)
    tasks.push({ ...key, kind: "empty", due: game.emptyDeadline });
  // A transfer needs an online successor. Keep the original deadline while empty.
  else if (game.hostDeadline !== null)
    tasks.push({ ...key, kind: "host", due: game.hostDeadline });
  if (game.snapshot.deadlineAt !== null)
    tasks.push({ ...key, kind: "game", due: game.snapshot.deadlineAt });
  if (game.speakerDeadline !== null)
    tasks.push({ ...key, kind: "speaker", due: game.speakerDeadline });
  return tasks.sort((a, b) => a.due - b.due)[0] ?? null;
}

export function compatible(game: GameRow) {
  const s = game.snapshot;
  return (
    game.engineVersion === versions.engineVersion &&
    game.schemaVersion === versions.schemaVersion &&
    game.rulesVersion === versions.rulesVersion &&
    s?.matchId === game.id &&
    s.phaseId === game.phaseId &&
    s.engineVersion === versions.engineVersion &&
    s.schemaVersion === versions.schemaVersion &&
    s.rulesVersion === versions.rulesVersion &&
    Array.isArray(s.players) &&
    Array.isArray(s.history) &&
    (s.phase === "result"
      ? !!game.endedAt
      : !game.endedAt &&
        (game.pausedMs === null
          ? Number.isSafeInteger(s.deadlineAt)
          : s.deadlineAt === null))
  );
}

// Deadlines have meaning only within their original process. The checkpoint
// captures all running timers at the same instant, including during a pause.
export function rebase(game: GameRow, now: number) {
  const restore = (deadline: number) =>
    now + Math.max(0, deadline - game.checkpoint);
  if (game.snapshot.deadlineAt !== null)
    game.snapshot.deadlineAt = restore(game.snapshot.deadlineAt);
  if (game.speakerDeadline !== null)
    game.speakerDeadline = restore(game.speakerDeadline);
  game.hostDeadline =
    game.hostDeadline === null ? now + HOST_MS : restore(game.hostDeadline);
  game.emptyDeadline =
    game.emptyDeadline === null ? now + EMPTY_MS : restore(game.emptyDeadline);
  if (game.abortPoll)
    game.abortPoll.deadline = restore(game.abortPoll.deadline);
  if (game.cooldownUntil !== null)
    game.cooldownUntil = restore(game.cooldownUntil);
  game.checkpoint = now;
}

// Keep the full speech deadline. Reconnecting inside the grace period cancels
// only the shorter timer, without restarting the speaker's entire turn.
export function syncSpeaker({ game, roster }: Frame, now: number) {
  const s = game.snapshot;
  const seat = s.speech.guest?.seat ?? s.speech.order[0];
  const offline =
    ["speech", "campaign", "pkSpeech", "sheriffPkSpeech", "lastWords"].includes(
      s.phase,
    ) && roster.some((p) => p.seat === seat && !p.online);
  if (!offline || s.phaseId !== game.phaseId) {
    game.speakerDeadline = null;
    game.pausedSpeakerMs = null;
  }
  if (!offline) return;
  if (game.pausedMs !== null) {
    game.pausedSpeakerMs ??=
      game.speakerDeadline === null
        ? 10_000
        : Math.max(0, game.speakerDeadline - now);
    game.speakerDeadline = null;
  } else {
    game.speakerDeadline ??= now + (game.pausedSpeakerMs ?? 10_000);
    game.pausedSpeakerMs = null;
  }
}

export function elect({ room, roster, game }: Frame, now: number) {
  if (roster.some((p) => p.id === room.hostId && p.online)) {
    game.hostDeadline = null;
    return;
  }
  game.hostDeadline ??= now + HOST_MS;
  const next = roster.find((p) => p.online); // roster ordered by seat
  if (next && now >= game.hostDeadline) {
    room.hostId = next.id;
    game.hostDeadline = null;
  }
}

export function setPaused(game: GameRow, paused: boolean, now: number) {
  if (paused && game.pausedMs === null) {
    game.pausedMs = Math.max(0, game.snapshot.deadlineAt! - now);
    game.snapshot.deadlineAt = null;
  } else if (!paused && game.pausedMs !== null) {
    game.snapshot.deadlineAt = now + game.pausedMs;
    game.pausedMs = null;
  }
}
export function rejectPoll(game: GameRow, now: number) {
  if (!game.abortPoll!.wasPaused) setPaused(game, false, now);
  game.abortPoll = null;
  game.cooldownUntil = now + COOLDOWN_MS;
}
export function applyDue(f: Frame, now: number, clock: Clock) {
  const { game } = f;
  if (game.emptyDeadline !== null && game.emptyDeadline <= now) return "abort";
  const prevHost = f.room.hostId;
  elect(f, now);
  if (game.abortPoll && now >= game.abortPoll.deadline) {
    rejectPoll(game, now);
    return "changed";
  }
  const state =
    game.speakerDeadline !== null && game.speakerDeadline <= now
      ? { ...game.snapshot, deadlineAt: game.speakerDeadline }
      : game.snapshot;
  const key = timerFor(state);
  if (!key || key.deadlineAt > now)
    return prevHost !== f.room.hostId ? "changed" : "idle";
  const result = advance(state, key, {
    now,
    randomBelow: clock.randomBelow,
  });
  if (!result.ok) throw Error("到期任务与引擎状态不一致");
  game.snapshot = result.state;
  return "changed";
}
