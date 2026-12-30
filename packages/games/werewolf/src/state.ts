import type {
  Board,
  NightReport,
  NightStep,
  Outcome,
  Phase,
  Potion,
  PublicEvent,
  Seat,
  StartingCard,
  WolfMessage,
} from "@tablio/contracts/werewolf";

export type Player = Seat & {
  card: StartingCard;
  alive: boolean;
  revealed: boolean;
  canVote: boolean;
  canBeExiled: boolean;
};
export type RandomBelow = (limit: number) => number;
export type TurnContext = { now: number; randomBelow: RandomBelow };

export type Night = {
  step?: NightStep;
  narrated?: boolean;
  protections: Record<number, number | null>;
  attacks: Record<number, number | null>;
  // Only legacy snapshots can contain a locked null inspection.
  inspections: Record<number, number | null>;
  targetSeat: number | null;
  potions: Record<number, Potion>;
  finishedPotions?: number[];
  chat: WolfMessage[];
};
export function emptyNight(): Night {
  return {
    protections: {},
    attacks: {},
    inspections: {},
    targetSeat: null,
    potions: {},
    chat: [],
  };
}

export type Speech = {
  order: number[];
  extended: boolean;
  requests: number[];
  guest?: { seat: number; resumeMs: number };
};

export type Election = {
  registrations: Record<number, boolean>;
  nominees: number[];
  withdrawn: number[];
  remaining: number[];
  pk: number[] | null;
  interrupted: boolean;
};

// A resolution can pause for multiple shooters, the badge and last words.
// Store data rather than callbacks so snapshots can resume at any of those steps.
export type Continuation =
  | { kind: "discussion" | "dusk" | "nextNight" | "resumeElection" }
  | {
      kind: "resumeDay";
      phase: "speech" | "discussion";
      speech: Speech;
      remainingMs: number;
    };
export type Resolution = {
  flippedIdiot?: number;
  shots: number[];
  words: number[];
  after: Continuation;
};

export type MatchState = {
  matchId: string;
  rulesVersion: "1.0";
  engineVersion: 3;
  schemaVersion: 3;
  board: Board;
  mode?: "local" | "online";
  players: Player[];
  phase: Phase;
  phaseId: number;
  deadlineAt: number | null;
  day: number;
  confirmed: number[];
  night: Night;
  speech: Speech;
  sheriff: number | null;
  election: Election | null;
  pendingDawn: boolean;
  resolution: Resolution | null;
  candidates: number[];
  votes: Record<number, number | null>;
  history: PublicEvent[];
  nights: NightReport[];
  hadDeath: boolean;
  peacefulCycles: number;
  outcome: Outcome | null;
  // Scoped to this match. These are internal receipts, never player-visible.
  receipts: Record<string, string>;
};

export function playerAt(state: MatchState, seat: number) {
  // Start validation guarantees a complete, ordered and fixed seat map.
  return state.players[seat - 1];
}

export function randomIndex(randomBelow: RandomBelow, limit: number) {
  const index = randomBelow(limit);
  if (!Number.isInteger(index) || index < 0 || index >= limit)
    throw new RangeError("随机源返回了越界索引");
  return index;
}

export function enter(
  state: MatchState,
  phase: Exclude<Phase, "result">,
  now: number,
  seconds: number,
) {
  state.phase = phase;
  state.phaseId++;
  state.deadlineAt = now + Math.round(seconds * 1000);
}

export function speaker(state: MatchState) {
  return state.speech.guest?.seat ?? state.speech.order[0];
}

export function randomOrder(seats: number[], ctx: TurnContext) {
  const start = randomIndex(ctx.randomBelow, seats.length);
  const step = randomIndex(ctx.randomBelow, 2) === 0 ? 1 : -1;
  return seats.map(
    (_, i) => seats[(start + step * i + seats.length) % seats.length],
  );
}

export type SpeechPhase =
  "speech" | "pkSpeech" | "lastWords" | "campaign" | "sheriffPkSpeech";
export function speak(
  s: MatchState,
  phase: SpeechPhase,
  order: number[],
  now: number,
) {
  s.speech = { order, extended: false, requests: [] };
  const seconds = {
    lastWords: s.board.lastWordsSeconds,
    speech: s.board.speechSeconds,
    campaign: s.board.speechSeconds,
    pkSpeech: s.board.pkSeconds,
    sheriffPkSpeech: s.board.pkSeconds,
  };
  enter(s, phase, now, seconds[phase]);
}
