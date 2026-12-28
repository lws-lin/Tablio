import { randomInt, randomUUID } from "node:crypto";
import {
  isWolf,
  seatSchema,
  type Board,
  type DealView,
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

type Player = Seat & {
  card: StartingCard;
  alive: boolean;
  revealed: boolean;
  canVote: boolean;
  canBeExiled: boolean;
};
export type MatchState = {
  matchId: string;
  rulesVersion: "1.0";
  engineVersion: 1;
  schemaVersion: 1;
  phase: "deal";
  phaseId: 1;
  day: 1;
  board: Board;
  players: Player[];
};
type StartInput = { board: unknown; players: readonly Seat[] };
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
  randomBelow: (limit: number) => number;
  newMatchId: () => string;
};
const production: Context = {
  randomBelow: (limit) => randomInt(limit),
  newMatchId: () => randomUUID(),
};

function shuffle(deck: RoleId[], randomBelow: Context["randomBelow"]) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    if (!Number.isInteger(j) || j < 0 || j > i)
      throw new RangeError("随机源返回了越界索引");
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
      rulesVersion: "1.0",
      engineVersion: 1,
      schemaVersion: 1,
      phase: "deal",
      phaseId: 1,
      day: 1,
      board,
      players,
    },
    events: [{ type: "match.started", matchId }],
  };
}

// viewerId must come from the authenticated session. Do not serialize Player or MatchState.
export function viewFor(state: MatchState, viewerId: string): DealView | null {
  const self = state.players.find((p) => p.memberId === viewerId);
  if (!self) return null;
  const teammates: DealView["teammates"] = [];
  if (isWolf(self.card.role)) {
    for (const p of state.players) {
      if (p !== self && isWolf(p.card.role))
        teammates.push({ seat: p.seat, role: p.card.role });
    }
  }
  return {
    matchId: state.matchId,
    rulesVersion: state.rulesVersion,
    phase: state.phase,
    phaseId: state.phaseId,
    board: structuredClone(state.board),
    players: state.players.map(({ memberId, seat, name }) => ({
      memberId,
      seat,
      name,
    })),
    self: { seat: self.seat, card: structuredClone(self.card) },
    teammates,
  };
}
