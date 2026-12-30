import {
  isWolf,
  type PlayerView,
  type PlayView,
} from "@tablio/contracts/werewolf";
import { actionsFor } from "./actions";
import { boardFromSnapshot } from "./boards";
import { ballots, inspectionResult } from "./night";
import { speaker, type MatchState } from "./state";

// Resolve viewerId from the authenticated session, never from a player command.
export function viewFor(s: MatchState, viewerId: string): PlayerView | null {
  const me = s.players.find((p) => p.memberId === viewerId);
  if (!me) return null;
  const teammates: PlayerView["teammates"] = [];
  const wolf = isWolf(me.card.role);
  if (wolf) {
    for (const p of s.players) {
      if (p !== me && isWolf(p.card.role))
        teammates.push({ seat: p.seat, role: p.card.role });
    }
  }
  const base = {
    matchId: s.matchId,
    rulesVersion: s.rulesVersion,
    phaseId: s.phaseId,
    deadlineAt: s.deadlineAt,
    board: boardFromSnapshot(s.board),
    actions: actionsFor(s, me),
    players: s.players.map(({ memberId, seat, name }) => ({
      memberId,
      seat,
      name,
    })),
    self: { seat: me.seat, card: me.card },
    teammates,
  };
  if (s.phase === "deal")
    return structuredClone({
      ...base,
      phase: s.phase,
      confirmed: s.confirmed.includes(me.seat),
    });
  const seeAll = s.phase === "result" || (!me.alive && s.board.deadSeeRoles);
  const view: PlayView = {
    ...base,
    phase:
      s.phase === "shot" && !base.actions.includes("shoot")
        ? "resolution"
        : s.phase,
    day: s.day,
    sheriff: s.sheriff,
    alive: s.players.filter((p) => p.alive).map((p) => p.seat),
    revealed: s.players
      .filter((p) => p.revealed || seeAll)
      .map((p) => ({ seat: p.seat, role: p.card.role })),
    history: s.history,
    ...(s.night.step && { nightStep: s.night.step }),
  };
  if (s.phase === "result" && s.outcome)
    view.result = { outcome: s.outcome, nights: s.nights };
  if (s.phase === "nomination") {
    view.running = s.election!.registrations[me.seat] ?? false;
  } else if (s.election) {
    const { nominees, withdrawn, interrupted } = s.election;
    view.election = { nominees, withdrawn, interrupted };
  }
  if (
    s.phase === "speech" ||
    s.phase === "campaign" ||
    s.phase === "sheriffPkSpeech" ||
    s.phase === "pkSpeech" ||
    s.phase === "lastWords"
  ) {
    view.speaker = speaker(s);
    if (view.actions.includes("allowMic")) view.micRequests = s.speech.requests;
  }
  if (s.candidates.length) {
    view.choices = s.candidates;
    if (Object.hasOwn(s.votes, me.seat)) view.vote = s.votes[me.seat];
  }
  if (s.phase === "night" && me.alive) {
    if (view.actions.includes("wolfChat"))
      view.wolfTeam = { votes: ballots(s.night.attacks), chat: s.night.chat };
    const step = s.night.step;
    const inspecting = !step || (step.kind === "act" && step.role === "seer");
    if (me.card.role === "seer" && (inspecting || step?.kind === "report")) {
      const target = s.night.inspections[me.seat] ?? null;
      view.inspection = target;
      // Before lockNight, project the confirmed result only onto this copy.
      // The local report step already reads the committed history.
      if (inspecting && target !== null)
        view.self.card = {
          ...me.card,
          inspections: [...me.card.inspections, inspectionResult(s, target)],
        };
    }
    if (view.actions.includes("protect"))
      view.protection = s.night.protections[me.seat] ?? null;
  }
  if (s.phase === "witch" && me.alive && me.card.role === "witch") {
    if (me.card.antidote) view.attackTarget = s.night.targetSeat;
    if (s.night.potions[me.seat]) view.potion = s.night.potions[me.seat];
    if (s.night.finishedPotions?.includes(me.seat)) view.potionFinished = true;
  }
  return structuredClone(view);
}
