import type { Direction } from "@tablio/contracts/werewolf";
import {
  enter,
  playerAt,
  randomIndex,
  randomOrder,
  speak,
  type MatchState,
  type TurnContext,
} from "./state";
import { openPoll, tally } from "./voting";

// undefined keeps the election open. null is a completed election with no sheriff.
type Decision = number | null | undefined;

export function startElection(s: MatchState, now: number) {
  s.election = {
    registrations: {},
    nominees: [],
    withdrawn: [],
    remaining: [],
    pk: null,
    interrupted: false,
  };
  enter(s, "nomination", now, s.board.nominationSeconds);
}

export function closeNominations(s: MatchState, ctx: TurnContext): Decision {
  const e = s.election!;
  e.nominees = s.players
    .filter((p) => e.registrations[p.seat])
    .map((p) => p.seat);
  e.registrations = {};
  s.history.push({ type: "nominations", day: s.day, seats: e.nominees });
  if (!e.nominees.length || e.nominees.length === s.players.length) return null;
  if (e.nominees.length === 1) return e.nominees[0];
  s.candidates = [...e.nominees];
  speak(s, "campaign", randomOrder(e.nominees, ctx), ctx.now);
}

function remainingCandidates(s: MatchState) {
  const e = s.election!;
  return (e.pk ?? e.nominees).filter(
    (seat) => playerAt(s, seat).alive && !e.withdrawn.includes(seat),
  );
}

export function electionPoll(s: MatchState, now: number): Decision {
  s.candidates = remainingCandidates(s);
  if (s.candidates.length < 2) return s.candidates[0] ?? null;
  if (!openPoll(s, s.election!.pk ? "sheriffPkVote" : "sheriffVote", now))
    return null;
}

export function nextCampaignSpeech(
  s: MatchState,
  remaining: number[],
  now: number,
): Decision {
  const e = s.election!;
  const order = remaining.filter((seat) => s.candidates.includes(seat));
  if (order.length) {
    speak(s, e.pk ? "sheriffPkSpeech" : "campaign", order, now);
    return;
  }
  s.speech = { order: [], extended: false, requests: [] };
  if (e.pk) return electionPoll(s, now);
  if (!s.candidates.length) return null;
  enter(s, "withdrawal", now, s.board.withdrawalSeconds);
}

export function withdraw(s: MatchState, seat: number, now: number): Decision {
  s.election!.withdrawn.push(seat);
  s.history.push({ type: "withdrawal", day: s.day, seat });
  s.candidates = remainingCandidates(s);
  if (!s.candidates.length) return null;
  if (s.phase === "campaign" && s.speech.order[0] === seat)
    return nextCampaignSpeech(s, s.speech.order.slice(1), now);
}

export function countElection(
  s: MatchState,
  poll: "sheriffVote" | "sheriffPkVote",
  now: number,
): Decision {
  const { selected, tied } = tally(s, poll);
  if (poll === "sheriffVote" && tied.length) {
    s.election!.pk = tied;
    s.candidates = [...tied];
    speak(s, "sheriffPkSpeech", [...tied], now);
    return;
  }
  return selected;
}

export function interruptElection(s: MatchState) {
  const e = s.election!;
  if (e.interrupted) {
    s.election = null;
    s.history.push({ type: "sheriff", day: s.day, seat: null });
    return;
  }
  e.interrupted = true;
  e.remaining = s.speech.order.slice(1);
}

export function resumeElection(s: MatchState, now: number): Decision {
  const e = s.election!;
  s.candidates = remainingCandidates(s);
  if (s.candidates.length < 2) return s.candidates[0] ?? null;
  return nextCampaignSpeech(s, e.remaining, now);
}

export function chooseDirection(
  s: MatchState,
  ctx: TurnContext,
  choice?: Direction,
) {
  const seat = s.sheriff!;
  const direction =
    choice ?? (randomIndex(ctx.randomBelow, 2) === 0 ? "left" : "right");
  const alive = s.players.filter((p) => p.alive).map((p) => p.seat);
  const start = alive.indexOf(seat);
  const step = direction === "left" ? 1 : -1;
  const order = alive.map(
    (_, i) => alive[(start + step * (i + 1) + alive.length) % alive.length],
  );
  s.history.push({ type: "direction", day: s.day, seat, direction });
  speak(s, "speech", order, ctx.now);
}
