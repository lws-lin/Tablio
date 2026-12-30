import { createHash, randomInt, randomUUID } from "node:crypto";
import {
  actionEnvelope,
  type ActionEnvelope,
  seatSchema,
  type Board,
  type PublicEvent,
  type RoleId,
  type Seat,
  type StartingCard,
} from "@tablio/contracts/werewolf";
import {
  deckFor,
  validateBoard,
  type BoardError,
  type BoardWarning,
} from "./boards";
import { actionsFor, perform, validTarget } from "./actions";
import { expire } from "./flow";
import {
  emptyNight,
  randomIndex,
  type MatchState,
  type TurnContext,
} from "./state";
export { viewFor } from "./views";
export { narrationEnded } from "./localNight";
export type { MatchState, TurnContext } from "./state";
export const versions = {
  rulesVersion: "1.0",
  engineVersion: 3,
  schemaVersion: 3,
} as const;

type StartInput = {
  board: unknown;
  players: readonly Seat[];
  mode?: MatchState["mode"];
};
type StartResult =
  | { ok: false; code: BoardError | "INVALID_SEATS" }
  | {
      ok: true;
      state: MatchState;
      warnings: BoardWarning[];
      events: [{ type: "match.started"; matchId: string }];
    };

// Server dependencies only. Neither a deck nor a random source comes from the host.
type Context = {
  now?: number;
  randomBelow: (limit: number) => number;
  newMatchId: () => string;
};
const production: Context = {
  randomBelow: (limit) => randomInt(limit),
  newMatchId: () => randomUUID(),
};

function shuffle(deck: RoleId[], randomBelow: Context["randomBelow"]) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomIndex(randomBelow, i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
}

function startingCard(role: RoleId): StartingCard {
  switch (role) {
    case "seer":
      return { role, inspections: [] };
    case "witch":
      return { role, antidote: true, poison: true };
    case "guard":
      return { role, lastProtectedSeat: null };
    case "knight":
      return { role, canDuel: true };
    default:
      return { role };
  }
}

export function createMatch(
  input: StartInput,
  ctx: Context = production,
): StartResult {
  const result = validateBoard(input.board);
  if (!result.ok) return result;
  const { board, warnings } = result;
  const seats = seatSchema.array().length(board.size).safeParse(input.players);
  if (!seats.success) return { ok: false, code: "INVALID_SEATS" };
  const ordered = seats.data.sort((a, b) => a.seat - b.seat);
  if (
    ordered.some((p, i) => p.seat !== i + 1) ||
    new Set(ordered.map((p) => p.memberId)).size !== board.size
  ) {
    return { ok: false, code: "INVALID_SEATS" };
  }
  const deck = deckFor(board);
  shuffle(deck, ctx.randomBelow);
  const matchId = ctx.newMatchId();
  const players = ordered.map((p, i) => ({
    ...p,
    card: startingCard(deck[i]),
    alive: true,
    revealed: false,
    canVote: true,
    canBeExiled: true,
  }));
  return {
    ok: true,
    warnings,
    state: {
      matchId,
      ...versions,
      mode: input.mode ?? "online",
      phase: "deal",
      phaseId: 1,
      day: 1,
      deadlineAt: (ctx.now ?? Date.now()) + 30000,
      confirmed: [],
      night: emptyNight(),
      speech: { order: [], extended: false, requests: [] },
      sheriff: null,
      election: null,
      pendingDawn: false,
      resolution: null,
      candidates: [],
      votes: {},
      history: [],
      nights: [],
      hadDeath: false,
      peacefulCycles: 0,
      outcome: null,
      receipts: {},
      board,
      players,
    },
    events: [{ type: "match.started", matchId }],
  };
}

type Transition =
  | { ok: true; state: MatchState; events: PublicEvent[]; duplicate?: true }
  | {
      ok: false;
      code:
        | "INVALID_ACTION"
        | "FORBIDDEN"
        | "STALE_MATCH"
        | "STALE_PHASE"
        | "CONFLICT"
        | "FINISHED"
        | "DEADLINE"
        | "INVALID_TARGET"
        | "NOT_DUE";
    };

function clock(): TurnContext {
  return { now: Date.now(), randomBelow: production.randomBelow };
}
function success(prev: MatchState, state: MatchState): Transition {
  return {
    ok: true,
    state,
    events: structuredClone(state.history.slice(prev.history.length)),
  };
}

// The database and standalone engine must canonicalize retries identically.
export function actionDigest({ phaseId, action }: ActionEnvelope) {
  return createHash("sha256")
    .update(JSON.stringify([phaseId, action]))
    .digest("hex");
}

export function applyAction(
  state: MatchState,
  memberId: string,
  raw: unknown,
  ctx: TurnContext = clock(),
): Transition {
  const actor = state.players.find((p) => p.memberId === memberId);
  if (!actor) return { ok: false, code: "FORBIDDEN" };
  const parsed = actionEnvelope.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "INVALID_ACTION" };
  const { matchId, phaseId, actionId, action } = parsed.data;
  if (matchId !== state.matchId) return { ok: false, code: "STALE_MATCH" };
  const key = actor.seat + ":" + actionId;
  // Retrying a command must not require retaining its private text or old drafts.
  const digest = actionDigest(parsed.data);
  const receipt = state.receipts[key];
  if (receipt) {
    if (receipt !== digest) return { ok: false, code: "CONFLICT" };
    return { ok: true, state, events: [], duplicate: true };
  }
  if (state.phase === "result") return { ok: false, code: "FINISHED" };
  if (phaseId !== state.phaseId) return { ok: false, code: "STALE_PHASE" };
  if (ctx.now >= state.deadlineAt!) return { ok: false, code: "DEADLINE" };
  if (!actionsFor(state, actor).includes(action.kind))
    return { ok: false, code: "FORBIDDEN" };
  if (!validTarget(state, actor, action))
    return { ok: false, code: "INVALID_TARGET" };
  const next = structuredClone(state);
  perform(next, actor.seat, action, ctx);
  next.receipts[key] = digest;
  return success(state, next);
}

export type TimerKey = { matchId: string; phaseId: number; deadlineAt: number };
export function timerFor(state: MatchState): TimerKey | null {
  const { matchId, phaseId, deadlineAt } = state;
  return deadlineAt === null ? null : { matchId, phaseId, deadlineAt };
}

// Called by trusted timers only. Every transition, including a second speaker,
// gets its own phaseId. Extending a turn invalidates its original deadline.
export function advance(
  state: MatchState,
  key: TimerKey,
  ctx: TurnContext = clock(),
): Transition {
  if (key.matchId !== state.matchId) return { ok: false, code: "STALE_MATCH" };
  if (state.deadlineAt === null) return { ok: false, code: "FINISHED" };
  if (key.phaseId !== state.phaseId || key.deadlineAt !== state.deadlineAt)
    return { ok: false, code: "STALE_PHASE" };
  if (ctx.now < state.deadlineAt) return { ok: false, code: "NOT_DUE" };
  const next = structuredClone(state);
  expire(next, ctx);
  return success(state, next);
}

// Hand back a clean lobby draft. Only the room service can authorize a new deal.
export function prepareRematch(state: MatchState) {
  if (state.phase !== "result") return null;
  return {
    board: structuredClone(state.board),
    players: state.players.map(({ memberId, name, seat }) => ({
      memberId,
      name,
      seat,
      ready: false as const,
    })),
  };
}
