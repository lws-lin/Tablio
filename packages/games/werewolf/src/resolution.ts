import { isWolf, roleInfo, type Outcome } from "@tablio/contracts/werewolf";
import {
  enter,
  playerAt,
  speak,
  type MatchState,
  type Continuation,
} from "./state";

// Test both win predicates against the same set of survivors.
function victory(s: MatchState): Outcome | null {
  const alive = s.players.filter((p) => p.alive);
  const wolves = alive.filter((p) => isWolf(p.card.role)).length;
  const good = alive.length - wolves;
  const mode = s.board.victory;
  const won =
    mode === "parity"
      ? wolves >= good
      : mode === "eliminateAll"
        ? !good
        : !alive.some((p) => roleInfo[p.card.role].group === "god") ||
          !alive.some((p) => p.card.role === "villager");
  if (!wolves && won) return { winner: "draw", reason: "simultaneous" };
  if (!wolves) return { winner: "good", reason: "wolvesEliminated" };
  if (won) return { winner: "wolves", reason: mode };
  return null;
}

export function finish(s: MatchState, outcome: Outcome) {
  s.outcome = outcome;
  s.resolution = null;
  s.election = null;
  s.history.push({ type: "finished", day: s.day, outcome });
  s.phase = "result";
  s.phaseId++;
  s.deadlineAt = null;
}

export type Death = {
  seat: number;
  cause:
    "attack" | "poison" | "shot" | "exile" | "explosion" | "carried" | "duel";
};

export function transfer(s: MatchState, targetSeat: number | null) {
  s.history.push({ type: "badge", day: s.day, seat: s.sheriff!, targetSeat });
  s.sheriff = targetSeat;
}

function kill(s: MatchState, { seat, cause }: Death) {
  const p = playerAt(s, seat);
  if (!p.alive) return;
  const r = s.resolution!;
  p.alive = false;
  p.canVote = false;
  p.canBeExiled = false;
  p.revealed ||= s.board.revealOnDeath || cause === "explosion";
  s.hadDeath = true;
  s.peacefulCycles = 0;
  if (seat === s.sheriff && cause === "explosion") transfer(s, null);
  if (
    (p.card.role === "hunter" || p.card.role === "wolfKing") &&
    (cause === "attack" || cause === "exile" || cause === "shot")
  )
    r.shots.push(seat);

  const words = s.board.lastWords;
  if (cause === "explosion" || cause === "carried") return;
  if (
    cause === "shot"
      ? s.board.shotLastWords
      : cause === "exile" ||
        words === "all" ||
        (words === "firstNightAndExile" &&
          s.day === 1 &&
          (cause === "attack" || cause === "poison"))
  )
    r.words.push(seat);
}

// First drain all shots, including any created by the previous shooter. Only
// then can a winner be known or a surviving recipient of the badge be chosen.
function nextSkill(s: MatchState, now: number): Continuation | null {
  const r = s.resolution!;
  if (r.shots.length && s.players.some((p) => p.alive)) {
    enter(s, "shot", now, s.board.shotSeconds);
    return null;
  }
  const outcome = victory(s);
  if (outcome) {
    finish(s, outcome);
    return null;
  }
  if (
    s.sheriff !== null &&
    (!playerAt(s, s.sheriff).alive || s.sheriff === r.flippedIdiot)
  ) {
    enter(s, "badge", now, s.board.badgeSeconds);
    return null;
  }
  return wordsOrResume(s, now);
}

export function wordsOrResume(s: MatchState, now: number): Continuation | null {
  const r = s.resolution!;
  if (r.words.length) {
    speak(s, "lastWords", r.words, now);
    return null;
  }
  return takeContinuation(s);
}

export function takeContinuation(s: MatchState) {
  const after = s.resolution!.after;
  s.resolution = null;
  return after;
}

export function resolve(
  s: MatchState,
  deaths: Death[],
  after: Continuation,
  now: number,
) {
  s.resolution = { after, shots: [], words: [] };
  for (const death of deaths.sort((a, b) => a.seat - b.seat)) {
    const p = playerAt(s, death.seat);
    if (death.cause === "exile" && p.card.role === "idiot") {
      p.revealed = true;
      p.canVote = false;
      p.canBeExiled = false;
      s.resolution.flippedIdiot = p.seat;
      s.history.push({ type: "idiot", day: s.day, seat: p.seat });
    } else kill(s, death);
  }
  return nextSkill(s, now);
}

export function handleShot(
  s: MatchState,
  targetSeat: number | null,
  now: number,
) {
  const seat = s.resolution!.shots.shift()!;
  if (targetSeat !== null) {
    s.history.push({ type: "shot", day: s.day, seat, targetSeat });
    kill(s, { seat: targetSeat, cause: "shot" });
  }
  return nextSkill(s, now);
}
