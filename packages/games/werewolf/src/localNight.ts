import type { Board, NightRole, NightStep } from "@tablio/contracts/werewolf";
import { enter, type MatchState, type TurnContext } from "./state";
import { lockNight } from "./night";

// Schedule by the public board alone. Never shorten a turn based on a death,
// remaining potions, connections, or how many players submitted an action.
function order({ counts }: Board): NightRole[] {
  const roles: NightRole[] = [];
  if (counts.guard) roles.push("guard");
  roles.push("wolf"); // includes the wolf king and white wolf king
  if (counts.seer) roles.push("seer");
  if (counts.witch) roles.push("witch");
  return roles;
}

const bufferMs = {
  sleep: 1500,
  open: 800,
  report: 4000,
  close: 1500,
  wake: 1000,
};
// If speech is muted, unsupported, or interrupted the server still advances.
const fallbackMs = {
  sleep: 8000,
  open: 10000,
  report: 8000,
  close: 5000,
  wake: 6000,
};

function start(s: MatchState, step: NightStep, now: number) {
  s.night.step = step;
  delete s.night.narrated;
  if (step.kind === "act") {
    const witch = step.role === "witch";
    enter(
      s,
      witch ? "witch" : "night",
      now,
      witch ? s.board.witchSeconds : s.board.nightSeconds,
    );
  } else {
    enter(s, "night", now, fallbackMs[step.kind] / 1000);
  }
}

export function beginLocalNight(s: MatchState, now: number) {
  start(s, { kind: "sleep" }, now);
}

// Called only after the room service verifies the speaking device and phase.
// Replaying a cue must never extend a turn or move an action deadline.
export function narrationEnded(s: MatchState, now: number) {
  const step = s.night.step;
  if (
    !step ||
    step.kind === "act" ||
    s.night.narrated ||
    s.deadlineAt === null ||
    now >= s.deadlineAt
  )
    return false;
  s.night.narrated = true;
  s.deadlineAt = now + bufferMs[step.kind];
  return true;
}

export function nextLocalStep(
  s: MatchState,
  step: NightStep,
  ctx: TurnContext,
) {
  const roles = order(s.board);
  const { now } = ctx;
  switch (step.kind) {
    case "sleep":
      return start(s, { kind: "open", role: roles[0] }, now);
    case "open":
      return start(s, { kind: "act", role: step.role }, now);
    case "act":
      // The seer is the last role before the witch. Seal the whole first
      // part exactly once, including on boards without a seer or a witch.
      if (
        step.role === "seer" ||
        (step.role === "wolf" && !s.board.counts.seer)
      )
        lockNight(s, ctx);
      return start(
        s,
        step.role === "seer"
          ? { kind: "report", role: "seer" }
          : { kind: "close", role: step.role },
        now,
      );
    case "report":
      return start(s, { kind: "close", role: "seer" }, now);
    case "close": {
      const next = roles[roles.indexOf(step.role) + 1];
      return start(
        s,
        next ? { kind: "open", role: next } : { kind: "wake" },
        now,
      );
    }
    case "wake":
      throw Error("天亮后应结算夜间行动");
  }
}
