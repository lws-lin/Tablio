import { expect } from "vitest";
import type {
  Action,
  ActionEnvelope,
  Board,
  Phase,
} from "@tablio/contracts/werewolf";
import { defaultBoard } from "./boards";
import {
  advance,
  applyAction,
  createMatch,
  timerFor,
  viewFor,
  type MatchState,
  type TurnContext,
} from "./engine";

// Keep the deck in order. The default seat map is wolf, wolf, seer, witch, villager, villager.
export const deal = {
  now: 0,
  randomBelow: (limit: number) => limit - 1,
  newMatchId: () => "first",
};
const member = (seat: number) => "m" + seat;
export class Table {
  state: MatchState;
  clock: TurnContext = { now: 0, randomBelow: () => 0 };
  private counter = 0;

  constructor(
    settings: Partial<Board> = {},
    mode: MatchState["mode"] = "online",
  ) {
    const board = { ...defaultBoard(settings.size ?? 6), ...settings };
    const players = Array.from({ length: board.size }, (_, i) => ({
      seat: i + 1,
      memberId: member(i + 1),
      name: "玩家" + (i + 1),
    }));
    const result = createMatch({ board, players, mode }, deal);
    if (!result.ok) throw Error(result.code);
    this.state = result.state;
  }

  command(action: Action): ActionEnvelope {
    const { matchId, phaseId } = this.state;
    return {
      type: "match.action",
      matchId,
      phaseId,
      actionId: String(++this.counter),
      action,
    };
  }

  act(seat: number, action: Action) {
    const command = this.command(action);
    const result = applyAction(this.state, member(seat), command, this.clock);
    if (!result.ok)
      throw Error(this.state.phase + " " + action.kind + " " + result.code);
    this.state = result.state;
    return { command, events: result.events };
  }

  reject(seat: number, action: Action, code = "FORBIDDEN") {
    expect(
      applyAction(this.state, member(seat), this.command(action), this.clock),
    ).toEqual({ ok: false, code });
  }

  view(seat: number) {
    const v = viewFor(this.state, member(seat));
    if (!v || v.phase === "deal") throw Error("未进入游戏");
    return v;
  }

  expire(next?: Phase) {
    const key = timerFor(this.state);
    if (!key) throw Error("没有到期任务");
    this.clock.now = key.deadlineAt;
    const result = advance(this.state, key, this.clock);
    if (!result.ok) throw Error(result.code);
    this.state = result.state;
    if (next) expect(this.state.phase).toBe(next);
    return result.events;
  }

  startVote() {
    this.expire("night");
    this.expire("witch");
    this.expire("discussion");
    this.expire("vote");
  }
}
