import {
  isWolf,
  type Action,
  type ActionKind,
} from "@tablio/contracts/werewolf";
import {
  beginNight,
  expire,
  endSpeech,
  explode,
  duel,
  shoot,
  passBadge,
  withdrawCandidate,
} from "./flow";
import { chooseDirection } from "./sheriff";
import { canVote } from "./voting";
import { canSave } from "./night";
import {
  enter,
  playerAt,
  speaker,
  type MatchState,
  type Player,
  type TurnContext,
} from "./state";

// The same policy feeds both projected controls and server-side enforcement.
export function actionsFor(s: MatchState, p: Player): ActionKind[] {
  if (s.phase === "shot")
    return s.resolution!.shots[0] === p.seat ? ["shoot"] : [];
  if (s.phase === "badge") return s.sheriff === p.seat ? ["badge"] : [];
  if (s.phase === "lastWords")
    return speaker(s) === p.seat ? ["endSpeech"] : [];
  if (!p.alive) return [];
  const step = s.night.step;
  if (
    step &&
    (step.kind !== "act" ||
      step.role !== (isWolf(p.card.role) ? "wolf" : p.card.role))
  )
    return [];
  const allowed: ActionKind[] = [];
  const canExplode = isWolf(p.card.role) && s.board.canExplode[p.card.role];
  switch (s.phase) {
    case "deal":
      return s.confirmed.includes(p.seat) ? [] : ["confirm"];
    case "night":
      if (isWolf(p.card.role)) return ["attack", "wolfChat"];
      if (p.card.role === "seer" && !Object.hasOwn(s.night.inspections, p.seat))
        return ["inspect"];
      if (p.card.role === "guard") return ["protect"];
      break;
    case "witch":
      if (
        p.card.role === "witch" &&
        !s.night.finishedPotions?.includes(p.seat)
      ) {
        const save = canSave(s, p);
        if (save) allowed.push("save");
        if (p.card.poison) allowed.push("poison");
        if (s.board.witchDoublePotion && save && p.card.poison)
          allowed.push("saveAndPoison");
        if (allowed.length) {
          allowed.push("skipPotion");
          if (s.night.potions[p.seat]) allowed.push("finishPotion");
        }
      }
      break;
    case "nomination":
      return ["nominate"];
    case "withdrawal":
      return s.candidates.includes(p.seat) ? ["withdraw"] : [];
    case "campaign":
    case "sheriffPkSpeech":
      if (canExplode) allowed.push("explode");
      if (s.phase === "campaign" && s.candidates.includes(p.seat))
        allowed.push("withdraw");
      if (speaker(s) === p.seat) allowed.push("endSpeech");
      break;
    case "direction":
      return s.sheriff === p.seat ? ["direction"] : [];
    case "pkSpeech":
      if (speaker(s) === p.seat) allowed.push("endSpeech");
      break;
    case "speech":
    case "discussion":
      if (canExplode) allowed.push("explode");
      if (p.card.role === "knight" && p.card.canDuel) allowed.push("duel");
      if (s.phase === "discussion") break;
      if (speaker(s) === p.seat) {
        allowed.push("endSpeech");
        if (!s.speech.guest) {
          if (s.board.extendSpeech && !s.speech.extended)
            allowed.push("extendSpeech");
          if (s.board.interruption && s.speech.requests.length)
            allowed.push("allowMic");
        }
      } else if (
        s.board.interruption &&
        !s.speech.guest &&
        !s.speech.requests.includes(p.seat)
      )
        allowed.push("requestMic");
      break;
    case "vote":
    case "pkVote":
    case "sheriffVote":
    case "sheriffPkVote":
      if (canVote(s, p, s.phase)) allowed.push("vote");
      break;
    case "dusk":
    case "result":
      break;
  }
  return allowed;
}

export function validTarget(s: MatchState, p: Player, a: Action) {
  if (!("targetSeat" in a) || a.targetSeat == null) return true;
  const target = playerAt(s, a.targetSeat);
  if (!target?.alive) return false;
  if (a.kind === "attack")
    return p.seat !== target.seat || s.board.wolfSelfTarget;
  if (a.kind === "protect")
    return p.card.role === "guard" && p.card.lastProtectedSeat !== target.seat;
  if (p.seat === target.seat) return false;
  if (a.kind === "explode")
    return p.card.role === "whiteWolfKing" && !isWolf(target.card.role);
  if (a.kind === "allowMic") return s.speech.requests.includes(target.seat);
  if (a.kind === "vote") return s.candidates.includes(target.seat);
  return true;
}

// Only check after an actual decision. Empty groups keep their full time so
// the public schedule doesn't announce a death or an exhausted potion supply.
function nightTurnComplete(s: MatchState) {
  return s.players.every((p) => {
    const allowed = actionsFor(s, p);
    if (allowed.includes("attack"))
      return Object.hasOwn(s.night.attacks, p.seat);
    if (allowed.includes("protect"))
      return Object.hasOwn(s.night.protections, p.seat);
    // Seers and witches lose their actions once they confirm. Chat and a
    // witch's editable choice never count as a completed turn.
    return !allowed.includes("inspect") && !allowed.includes("skipPotion");
  });
}

export function perform(
  s: MatchState,
  seat: number,
  a: Action,
  ctx: TurnContext,
) {
  switch (a.kind) {
    case "confirm":
      s.confirmed.push(seat);
      if (s.confirmed.length === s.players.length) beginNight(s, ctx.now);
      break;
    case "attack":
      s.night.attacks[seat] = a.targetSeat;
      break;
    case "protect":
      s.night.protections[seat] = a.targetSeat;
      break;
    case "wolfChat":
      s.night.chat.push({ seat, text: a.text });
      break;
    case "inspect":
      s.night.inspections[seat] = a.targetSeat;
      break;
    case "save":
    case "poison":
    case "saveAndPoison":
    case "skipPotion":
      // One slot per player. Replacing a draft does not spend either potion.
      s.night.potions[seat] = a;
      break;
    case "finishPotion":
      (s.night.finishedPotions ??= []).push(seat);
      break;
    case "endSpeech":
      endSpeech(s, ctx);
      break;
    case "extendSpeech":
      s.speech.extended = true;
      s.deadlineAt = s.deadlineAt! + 30000;
      break;
    case "requestMic":
      s.speech.requests.push(seat);
      break;
    case "allowMic":
      s.speech.guest = {
        seat: a.targetSeat,
        resumeMs: s.deadlineAt! - ctx.now,
      };
      s.speech.requests = [];
      enter(s, "speech", ctx.now, 15);
      break;
    case "vote":
      s.votes[seat] = a.targetSeat;
      break;
    case "explode":
      explode(s, seat, a.targetSeat, ctx);
      break;
    case "duel":
      duel(s, seat, a.targetSeat, ctx);
      break;
    case "shoot":
      shoot(s, a.targetSeat, ctx);
      break;
    case "nominate":
      s.election!.registrations[seat] = a.running;
      break;
    case "withdraw":
      withdrawCandidate(s, seat, ctx);
      break;
    case "direction":
      chooseDirection(s, ctx, a.direction);
      break;
    case "badge":
      passBadge(s, a.targetSeat, ctx);
      break;
  }
  if (
    (a.kind === "attack" ||
      a.kind === "protect" ||
      a.kind === "inspect" ||
      a.kind === "finishPotion") &&
    nightTurnComplete(s)
  )
    expire(s, ctx);
}
