import { isWolf } from "@tablio/contracts/werewolf";
import {
  emptyNight,
  enter,
  playerAt,
  randomOrder,
  speak,
  type Continuation,
  type MatchState,
  type TurnContext,
} from "./state";
import { lockNight, resolveNight } from "./night";
import { beginLocalNight, nextLocalStep } from "./localNight";
import {
  finish,
  handleShot,
  resolve,
  takeContinuation,
  transfer,
  wordsOrResume,
  type Death,
} from "./resolution";
import {
  chooseDirection,
  closeNominations,
  countElection,
  electionPoll,
  interruptElection,
  nextCampaignSpeech,
  resumeElection,
  startElection,
  withdraw,
} from "./sheriff";
import { openPoll, tally } from "./voting";

export function beginNight(s: MatchState, now: number) {
  s.confirmed = [];
  s.speech = { order: [], extended: false, requests: [] };
  s.candidates = [];
  s.votes = {};
  s.night = emptyNight();
  s.hadDeath = false;
  if (s.mode === "local") return beginLocalNight(s, now);
  enter(s, "night", now, s.board.nightSeconds);
}

function completeCycle(s: MatchState, now: number, next: "dusk" | "nextNight") {
  s.peacefulCycles = s.hadDeath ? 0 : s.peacefulCycles + 1;
  if (s.peacefulCycles >= s.board.drawAfterCycles) {
    finish(s, { winner: "draw", reason: "peacefulCycles" });
    return;
  }
  // Vote results stay visible after all death skills and last words.
  if (next === "dusk") {
    s.candidates = [];
    return enter(s, "dusk", now, 20);
  }
  nextNight(s, now);
}

function nextNight(s: MatchState, now: number) {
  s.day++;
  beginNight(s, now);
}

function beginDiscussion(s: MatchState, ctx: TurnContext) {
  if (s.board.speechMode === "free") {
    enter(s, "discussion", ctx.now, s.board.discussionSeconds);
  } else if (s.sheriff !== null) {
    enter(s, "direction", ctx.now, s.board.directionSeconds);
  } else {
    const alive = s.players.filter((p) => p.alive).map((p) => p.seat);
    speak(s, "speech", randomOrder(alive, ctx), ctx.now);
  }
}

// The first election runs on the original seats. Resolve the night privately,
// and publish and apply its deaths together only after the election or explosion.
function dawn(s: MatchState, ctx: TurnContext) {
  s.nights.push(resolveNight(s));
  s.night = emptyNight();
  s.pendingDawn = true;
  if (s.day === 1 && s.board.sheriff) {
    startElection(s, ctx.now);
    return;
  }
  const after: Continuation = s.election?.interrupted
    ? { kind: "resumeElection" }
    : { kind: "discussion" };
  resume(s, resolve(s, announceDawn(s), after, ctx.now), ctx);
}

function announceDawn(s: MatchState): Death[] {
  if (!s.pendingDawn) return [];
  s.pendingDawn = false;
  const { deaths } = s.nights.at(-1)!;
  s.history.push({
    type: "dawn",
    day: s.day,
    deaths: deaths.map((d) => d.seat),
  });
  return deaths.map((d) => ({
    seat: d.seat,
    cause: d.causes.includes("poison") ? "poison" : "attack",
  }));
}

function electionDecision(
  s: MatchState,
  decision: number | null | undefined,
  ctx: TurnContext,
) {
  if (decision === undefined) return;
  s.sheriff = decision;
  s.history.push({ type: "sheriff", day: s.day, seat: decision });
  s.election = null;
  s.candidates = [];
  s.speech = { order: [], extended: false, requests: [] };
  if (s.pendingDawn)
    resume(
      s,
      resolve(s, announceDawn(s), { kind: "discussion" }, ctx.now),
      ctx,
    );
  else beginDiscussion(s, ctx);
}

export function withdrawCandidate(
  s: MatchState,
  seat: number,
  ctx: TurnContext,
) {
  electionDecision(s, withdraw(s, seat, ctx.now), ctx);
}

// Only a fully drained resolution yields a continuation. Otherwise the engine
// has stopped at a timed decision or the final result.
function resume(s: MatchState, after: Continuation | null, ctx: TurnContext) {
  if (!after) return;
  switch (after.kind) {
    case "discussion":
      return beginDiscussion(s, ctx);
    case "dusk":
    case "nextNight":
      return completeCycle(s, ctx.now, after.kind);
    case "resumeElection":
      return electionDecision(s, resumeElection(s, ctx.now), ctx);
    case "resumeDay": {
      const speech = after.speech;
      s.speech = speech;
      const alive = (seat: number) => playerAt(s, seat).alive;
      speech.requests = speech.requests.filter(alive);
      if (after.phase === "discussion") {
        enter(s, "discussion", ctx.now, after.remainingMs / 1000);
        return;
      }
      if (!alive(speech.order[0])) {
        delete speech.guest;
        const rest = speech.order.slice(1).filter(alive);
        if (rest.length) speak(s, "speech", rest, ctx.now);
        else finishSpeeches(s, "speech", ctx.now);
        return;
      }
      speech.order = speech.order.filter(alive);
      let remaining = after.remainingMs;
      if (speech.guest && !alive(speech.guest.seat)) {
        remaining = speech.guest.resumeMs;
        delete speech.guest;
      }
      enter(s, "speech", ctx.now, remaining / 1000);
    }
  }
}

export function shoot(s: MatchState, target: number | null, ctx: TurnContext) {
  resume(s, handleShot(s, target, ctx.now), ctx);
}

export function passBadge(
  s: MatchState,
  target: number | null,
  ctx: TurnContext,
) {
  transfer(s, target);
  resume(s, wordsOrResume(s, ctx.now), ctx);
}

export function explode(
  s: MatchState,
  seat: number,
  targetSeat: number | undefined,
  ctx: TurnContext,
) {
  const role = playerAt(s, seat).card.role;
  if (!isWolf(role)) throw Error("仅狼人能自爆");
  s.history.push({
    type: "explosion",
    day: s.day,
    seat,
    role,
    ...(targetSeat !== undefined ? { targetSeat } : {}),
  });
  if (s.election) interruptElection(s);
  s.speech = { order: [], extended: false, requests: [] };
  s.candidates = [];
  // An unannounced victim can participate in the election. A simultaneous
  // explosion overrides their normal death skill and last words.
  const deaths: Death[] = [{ seat, cause: "explosion" }];
  if (targetSeat !== undefined)
    deaths.push({ seat: targetSeat, cause: "carried" });
  deaths.push(
    ...announceDawn(s).filter((d) => d.seat !== seat && d.seat !== targetSeat),
  );
  resume(s, resolve(s, deaths, { kind: "nextNight" }, ctx.now), ctx);
}

export function duel(
  s: MatchState,
  seat: number,
  targetSeat: number,
  ctx: TurnContext,
) {
  const p = playerAt(s, seat);
  if (
    p.card.role !== "knight" ||
    (s.phase !== "speech" && s.phase !== "discussion")
  )
    throw Error("当前不能决斗");
  p.card.canDuel = false;
  p.revealed = true;
  const success = isWolf(playerAt(s, targetSeat).card.role);
  const died = success ? targetSeat : seat;
  s.history.push({ type: "duel", day: s.day, seat, targetSeat, died });
  const after: Continuation = success
    ? { kind: "nextNight" }
    : {
        kind: "resumeDay",
        phase: s.phase,
        speech: s.speech,
        remainingMs: s.deadlineAt! - ctx.now,
      };
  resume(s, resolve(s, [{ seat: died, cause: "duel" }], after, ctx.now), ctx);
}

function finishSpeeches(
  s: MatchState,
  phase: "speech" | "pkSpeech" | "discussion",
  now: number,
) {
  s.speech = { order: [], extended: false, requests: [] };
  if (phase === "speech" && s.board.speechMode === "mixed") {
    enter(s, "discussion", now, s.board.discussionSeconds);
  } else if (!openPoll(s, phase === "pkSpeech" ? "pkVote" : "vote", now)) {
    completeCycle(s, now, "dusk");
  }
}

function exile(s: MatchState, phase: "vote" | "pkVote", ctx: TurnContext) {
  const { selected, tied } = tally(s, phase);
  if (selected !== null) {
    resume(
      s,
      resolve(
        s,
        [{ seat: selected, cause: "exile" }],
        { kind: "dusk" },
        ctx.now,
      ),
      ctx,
    );
  } else if (phase === "vote" && tied.length) {
    s.candidates = tied;
    speak(s, "pkSpeech", tied, ctx.now);
  } else completeCycle(s, ctx.now, "dusk");
}

export function endSpeech(s: MatchState, ctx: TurnContext) {
  const speech = s.speech;
  const phase = s.phase;
  if (phase === "campaign" || phase === "sheriffPkSpeech") {
    electionDecision(
      s,
      nextCampaignSpeech(s, speech.order.slice(1), ctx.now),
      ctx,
    );
    return;
  }
  if (phase !== "speech" && phase !== "lastWords" && phase !== "pkSpeech")
    throw Error("当前没有发言人");
  if (speech.guest) {
    const { resumeMs } = speech.guest;
    delete speech.guest;
    enter(s, "speech", ctx.now, resumeMs / 1000);
    return;
  }
  if (speech.order.length > 1) {
    speak(s, phase, speech.order.slice(1), ctx.now);
    return;
  }
  if (phase === "lastWords") {
    s.speech = { order: [], extended: false, requests: [] };
    resume(s, takeContinuation(s), ctx);
  } else finishSpeeches(s, phase, ctx.now);
}

export function expire(s: MatchState, ctx: TurnContext) {
  if (s.night.step) {
    if (s.night.step.kind === "wake") return dawn(s, ctx);
    return nextLocalStep(s, s.night.step, ctx);
  }
  switch (s.phase) {
    case "deal":
      return beginNight(s, ctx.now);
    case "dusk":
      return nextNight(s, ctx.now);
    case "night":
      lockNight(s, ctx);
      if (s.board.counts.witch)
        return enter(s, "witch", ctx.now, s.board.witchSeconds);
      return dawn(s, ctx);
    case "witch":
      return dawn(s, ctx);
    case "nomination":
      return electionDecision(s, closeNominations(s, ctx), ctx);
    case "withdrawal":
      return electionDecision(s, electionPoll(s, ctx.now), ctx);
    case "sheriffVote":
    case "sheriffPkVote":
      return electionDecision(s, countElection(s, s.phase, ctx.now), ctx);
    case "direction":
      return chooseDirection(s, ctx);
    case "shot":
      return shoot(s, null, ctx);
    case "badge":
      return passBadge(s, null, ctx);
    case "lastWords":
    case "speech":
    case "pkSpeech":
    case "campaign":
    case "sheriffPkSpeech":
      return endSpeech(s, ctx);
    case "discussion":
      return finishSpeeches(s, s.phase, ctx.now);
    case "vote":
    case "pkVote":
      return exile(s, s.phase, ctx);
    case "result":
      throw Error("已结算");
  }
}
