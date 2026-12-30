import {
  isWolf,
  type Ballot,
  type NightReport,
} from "@tablio/contracts/werewolf";
import {
  playerAt,
  randomIndex,
  type MatchState,
  type Player,
  type TurnContext,
} from "./state";

export function canSave(s: MatchState, p: Player) {
  const target = s.night.targetSeat;
  const rule = s.board.witchSelfSave;
  return (
    p.card.role === "witch" &&
    p.card.antidote &&
    target !== null &&
    (target !== p.seat ||
      rule === "always" ||
      (rule === "firstNight" && s.day === 1))
  );
}

export function ballots(choices: Record<number, number | null>): Ballot[] {
  return Object.entries(choices).map(([seat, targetSeat]) => ({
    seat: Number(seat),
    targetSeat,
  }));
}

export function inspectionResult(s: MatchState, seat: number) {
  return {
    seat,
    camp: isWolf(playerAt(s, seat).card.role) ? "wolf" : "good",
  } as const;
}

export function lockNight(s: MatchState, ctx: TurnContext) {
  const counts = new Map<number | null, number>();
  for (const target of Object.values(s.night.attacks))
    counts.set(target, (counts.get(target) ?? 0) + 1);
  const high = Math.max(0, ...counts.values());
  const tied = [...counts.keys()].filter((t) => counts.get(t) === high);
  s.night.targetSeat =
    tied.length > 1
      ? tied[randomIndex(ctx.randomBelow, tied.length)]
      : (tied[0] ?? null);

  for (const p of s.players) {
    if (p.alive && p.card.role === "guard")
      p.card.lastProtectedSeat = s.night.protections[p.seat] ?? null;
  }

  // The private view already shows the result. Commit it to history only here.
  for (const [seat, target] of Object.entries(s.night.inspections)) {
    if (target === null) continue;
    const card = playerAt(s, Number(seat)).card;
    if (card.role === "seer")
      card.inspections.push(inspectionResult(s, target));
  }
}

// Resolve only the final selections. Compute the whole batch before marking anyone dead.
export function resolveNight(s: MatchState): NightReport {
  const n = s.night;
  const report: NightReport = {
    day: s.day,
    attacks: ballots(n.attacks),
    targetSeat: n.targetSeat,
    inspections: [],
    potions: [],
    deaths: [],
  };
  if (s.board.showWolfChatInReplay) report.chat = n.chat;
  if (s.board.counts.guard) report.protections = ballots(n.protections);
  const poisoned = new Set<number>();
  let saved = false;
  for (const p of s.players) {
    const { seat, card } = p;
    if (card.role === "seer" && n.inspections[seat]) {
      const last = card.inspections.at(-1)!;
      report.inspections.push({ seat, targetSeat: last.seat, camp: last.camp });
    }
    const choice = n.potions[seat];
    if (card.role !== "witch" || !choice) continue;
    report.potions.push({ seat, choice });
    if (choice.kind === "save" || choice.kind === "saveAndPoison") {
      card.antidote = false;
      saved = true;
    }
    if (choice.kind === "poison" || choice.kind === "saveAndPoison") {
      card.poison = false;
      poisoned.add(choice.targetSeat);
    }
  }
  const guarded = Object.values(n.protections).includes(n.targetSeat);
  const lethal =
    guarded && saved ? s.board.guardAndSaveKills : !guarded && !saved;
  for (const { seat } of s.players) {
    const causes: NightReport["deaths"][number]["causes"] = [];
    if (lethal && seat === n.targetSeat) causes.push("attack");
    if (poisoned.has(seat)) causes.push("poison");
    if (causes.length) report.deaths.push({ seat, causes });
  }
  return report;
}
