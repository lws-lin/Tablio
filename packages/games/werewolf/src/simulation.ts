import type {
  Action,
  ActionEnvelope,
  Board,
  Phase,
  PlayerView,
  RoleId,
} from "@tablio/contracts/werewolf";
import {
  advance,
  applyAction,
  createMatch,
  narrationEnded,
  timerFor,
  viewFor,
  type MatchState,
  type TurnContext,
} from "./core";
import { actionsFor } from "./actions";

type Options = {
  board: Board;
  mode: "online" | "local";
  role?: RoleId;
  name: string;
};
export type Move = {
  day: number;
  phase: Phase;
  seat: number;
  automatic: boolean;
  action: Action;
};

// Use exactly the information a player at this seat would receive.
function decide(
  v: PlayerView,
  random: TurnContext["randomBelow"],
): Action | undefined {
  const can = (kind: Action["kind"]) => v.actions.includes(kind);
  if (v.phase === "deal")
    return can("confirm") ? { kind: "confirm" } : undefined;
  const { seat, card } = v.self;
  const others = v.alive.filter((n) => n !== seat);
  const pick = (seats: number[]) =>
    seats.length ? seats[random(seats.length)] : null;
  if (can("attack")) {
    // Teammates agree on a common target without seeing other players' cards.
    const targets = others.filter(
      (n) => !v.teammates.some((t) => t.seat === n),
    );
    return {
      kind: "attack",
      targetSeat: targets[v.day % targets.length] ?? null,
    };
  }
  if (can("protect") && card.role === "guard")
    return {
      kind: "protect",
      targetSeat: pick(v.alive.filter((n) => n !== card.lastProtectedSeat)),
    };
  if (can("inspect") && card.role === "seer") {
    const fresh = others.filter(
      (n) => !card.inspections.some((r) => r.seat === n),
    );
    const targetSeat = pick(fresh.length ? fresh : others);
    return targetSeat === null ? undefined : { kind: "inspect", targetSeat };
  }
  if (can("saveAndPoison")) {
    const targetSeat = pick(others.filter((n) => n !== v.attackTarget));
    if (targetSeat !== null) return { kind: "saveAndPoison", targetSeat };
  }
  if (can("save")) return { kind: "save" };
  if (can("poison") && v.day > 1 && others.length)
    return { kind: "poison", targetSeat: others[random(others.length)] };
  if (can("skipPotion")) return { kind: "skipPotion" };
  if (can("nominate"))
    return { kind: "nominate", running: seat === 2 || seat === 3 };
  if (can("vote"))
    return {
      kind: "vote",
      targetSeat: pick((v.choices ?? []).filter((n) => others.includes(n))),
    };
  if (can("direction"))
    return { kind: "direction", direction: random(2) ? "left" : "right" };
  if (can("shoot")) return { kind: "shoot", targetSeat: pick(others) };
  if (can("badge")) return { kind: "badge", targetSeat: pick(others) };
  if (can("endSpeech")) return { kind: "endSpeech" };
}

let sequence = 0;

// In-memory, development only. No connection, room token or server commands.
export class Simulation {
  state: MatchState;
  readonly moves: Move[] = [];
  readonly missedInspections: { day: number; seat: number }[] = [];
  seat = 1;
  auto = false;
  paused = false;
  speed = 1;
  now = 0;
  private acted = new Set<number>();
  private botsAt = 0;
  private readonly randomBelow: TurnContext["randomBelow"];

  constructor(
    { board, mode, role, name }: Options,
    randomBelow: TurnContext["randomBelow"] = (n) =>
      Math.floor(Math.random() * n),
  ) {
    this.randomBelow = randomBelow;
    const players = Array.from({ length: board.size }, (_, i) => ({
      seat: i + 1,
      memberId: "local-" + (i + 1),
      name: i ? "玩家" + (i + 1) : name,
    }));
    const match = createMatch(
      { board, mode, players },
      {
        now: this.now,
        randomBelow,
        newMatchId: () => "simulation-" + ++sequence,
      },
    );
    if (!match.ok) throw new Error(match.code);
    this.state = match.state;
    if (role) {
      const first = this.state.players[0];
      const owner = this.state.players.find((p) => p.card.role === role);
      if (!owner) throw new Error("板子中没有这个角色");
      [first.card, owner.card] = [owner.card, first.card];
    }
    this.schedule();
  }

  private schedule() {
    this.acted.clear();
    const left = (this.state.deadlineAt ?? this.now) - this.now;
    this.botsAt = this.now + Math.min(1500, left / 2);
  }

  private get context() {
    return { now: this.now, randomBelow: this.randomBelow };
  }

  get view() {
    return viewFor(this.state, this.state.players[this.seat - 1].memberId)!;
  }

  get awaitingInspection() {
    return (
      !this.auto &&
      actionsFor(this.state, this.state.players[this.seat - 1]).includes(
        "inspect",
      )
    );
  }

  control(seat: number) {
    if (!this.state.players[seat - 1]) return;
    this.seat = seat;
    this.auto = false;
  }

  narrated(matchId: string, phaseId: number) {
    if (
      !this.paused &&
      this.speed === 1 &&
      this.state.matchId === matchId &&
      this.state.phaseId === phaseId
    )
      narrationEnded(this.state, this.now);
  }

  play(command: ActionEnvelope) {
    if (this.auto) return "请先取消全员托管";
    return this.submit(this.seat, command, false);
  }

  private submit(seat: number, command: ActionEnvelope, automatic: boolean) {
    const { players, day, phase, phaseId } = this.state;
    const result = applyAction(
      this.state,
      players[seat - 1].memberId,
      command,
      this.context,
      ({ phaseId, action }) => JSON.stringify([phaseId, action]),
    );
    if (!result.ok)
      return result.code === "INVALID_TARGET"
        ? "请选择有效目标"
        : "当前阶段无法执行此操作";
    if (result.duplicate) return;
    const { action } = command;
    this.moves.push({ day, phase, seat, automatic, action });
    this.state = result.state;
    if (this.state.phaseId !== phaseId) this.schedule();
    else if (action.kind !== "wolfChat") this.acted.add(seat);
  }

  private runBots() {
    const { phaseId, matchId, players } = this.state;
    for (const { seat, memberId } of players) {
      if ((!this.auto && this.seat === seat) || this.acted.has(seat)) continue;
      this.acted.add(seat);
      const action = decide(viewFor(this.state, memberId)!, this.randomBelow);
      if (!action) continue;
      const submit = (action: Action) =>
        this.submit(
          seat,
          {
            type: "match.action",
            matchId,
            phaseId,
            actionId: "bot-" + phaseId + "-" + action.kind,
            action,
          },
          true,
        );
      let error = submit(action);
      if (
        !error &&
        this.state.phase === "witch" &&
        this.state.phaseId === phaseId
      )
        error = submit({ kind: "finishPotion" });
      if (error) throw new Error(error);
      // Never let the remaining seats act in the next phase on the same step.
      if (this.state.phaseId !== phaseId) return;
    }
  }

  step() {
    if (this.awaitingInspection) return;
    this.finishPhase();
  }

  // Resolve unplayed seats before timing out. A step must never cross two phases.
  private finishPhase() {
    const id = this.state.phaseId;
    if (this.state.deadlineAt === null) return;
    this.runBots();
    if (this.state.phaseId !== id) return;
    if (this.state.phase === "night") {
      for (const player of this.state.players) {
        if (actionsFor(this.state, player).includes("inspect"))
          this.missedInspections.push({
            day: this.state.day,
            seat: player.seat,
          });
      }
    }
    const key = timerFor(this.state)!;
    this.now = key.deadlineAt;
    const result = advance(this.state, key, this.context);
    if (!result.ok) throw new Error(result.code);
    this.state = result.state;
    this.schedule();
  }

  tick(elapsedMs: number) {
    if (this.paused || elapsedMs <= 0) return;
    const end = this.now + elapsedMs * this.speed;
    while (this.state.deadlineAt !== null && this.now < end) {
      // A fast tick can cross several phases. Stop at the first manual
      // inspection, even when it starts and would expire within this tick.
      if (this.speed > 1 && this.awaitingInspection) return;
      const { phaseId, deadlineAt } = this.state;
      if (end >= this.botsAt && this.botsAt < deadlineAt) {
        this.now = Math.max(this.now, this.botsAt);
        this.runBots();
      }
      if (this.state.phaseId !== phaseId) continue;
      if (end >= deadlineAt) this.finishPhase();
      else this.now = end;
    }
  }
}
