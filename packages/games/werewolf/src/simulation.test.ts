import { describe, expect, it } from "vitest";
import { defaultBoard, deckFor } from "./boards";
import { nineSeatRolls } from "./nine-seat.fixture";
import { Simulation } from "./simulation";
import type { Action, RoleId } from "@tablio/contracts/werewolf";

function random(seed: number) {
  return (n: number) => {
    seed = (seed * 16807) % 2147483647;
    return Math.floor((seed / 2147483647) * n);
  };
}

function game(role: RoleId = "seer") {
  return new Simulation(
    { board: defaultBoard(6), mode: "online", role, name: "小鱼" },
    random(77),
  );
}

function command(g: Simulation, action: Action) {
  const { phaseId, matchId } = g.state;
  return {
    type: "match.action" as const,
    phaseId,
    matchId,
    action,
    actionId: "manual-" + g.moves.length,
  };
}

// Reproduce the reported nine-seat table, including the seer being attacked
// on night three. All decisions still go through the normal action policy.
function nineSeats(mode: "online" | "local") {
  const draws = nineSeatRolls();
  return new Simulation(
    {
      board: { ...defaultBoard(9), witchDoublePotion: false },
      mode,
      role: "seer",
      name: "狮子",
    },
    (limit) => Math.floor((draws.shift() ?? 0) * limit),
  );
}

describe("单人模拟", () => {
  it("默认允许双药，托管女巫会救下遇袭者，另选一人下毒", () => {
    const board = defaultBoard(9);
    const g = new Simulation(
      { board, mode: "online", role: "witch", name: "小鱼" },
      random(77),
    );
    g.auto = true;
    g.step();
    g.step();
    expect(g.view.actions).toContain("saveAndPoison");
    const start = g.now;
    g.step();
    expect(g.now).toBe(start);
    expect(g.moves.at(-1)?.action.kind).toBe("finishPotion");
    const night = g.state.nights[0];
    expect(night.potions).toEqual([
      {
        seat: 1,
        choice: { kind: "saveAndPoison", targetSeat: night.deaths[0].seat },
      },
    ]);
    expect(night.deaths[0].seat).not.toBe(night.targetSeat);
    expect(g.view.self.card).toEqual({
      role: "witch",
      antidote: false,
      poison: false,
    });
  });

  it("线上末位查验立即转女巫，已选药但没完成时等到原截止时间", () => {
    const g = nineSeats("online");
    g.step();
    g.tick(2000);
    const now = g.now;
    expect(g.state.phase).toBe("night");
    expect(
      g.play(command(g, { kind: "inspect", targetSeat: 4 })),
    ).toBeUndefined();
    expect(g.state.phase).toBe("witch");
    expect(g.state.deadlineAt).toBe(now + 20000);
    expect(g.view.self.card).toMatchObject({
      inspections: [{ seat: 4, camp: "wolf" }],
    });
    g.control(7);
    expect(g.play(command(g, { kind: "save" }))).toBeUndefined();
    g.tick(19999);
    expect(g.state.phase).toBe("witch");
    g.tick(1);
    expect(g.state.phase).toBe("speech");
    expect(g.state.nights[0].deaths).toEqual([]);
  });

  for (const mode of ["online", "local"] as const) {
    it(mode + " 九人局每晚都能验人，第三夜遇袭仍有当夜查验结果", () => {
      const g = nineSeats(mode);
      g.paused = true;
      const turns: number[] = [];
      const dusks: number[] = [];
      for (let i = 0; i < 100 && !g.state.outcome; i++) {
        if (g.state.phase === "dusk") {
          const { day, deadlineAt } = g.state;
          dusks.push(day);
          expect(deadlineAt).toBe(g.now + 20000);
          g.step();
          expect(g.now).toBe(deadlineAt);
          expect(g.state).toMatchObject({ phase: "night", day: day + 1 });
          continue;
        }
        if (g.view.actions.includes("inspect")) {
          turns.push(g.state.day);
          const targetSeat = [3, 5, 8][g.state.day - 1];
          expect(
            g.play(command(g, { kind: "inspect", targetSeat })),
          ).toBeUndefined();
          expect(g.view.actions).not.toContain("inspect");
          const card = g.view.self.card;
          if (card.role !== "seer") throw Error("预言家身份丢失");
          expect(card.inspections).toHaveLength(g.state.day);
          expect(card.inspections.at(-1)).toEqual({
            seat: targetSeat,
            camp: targetSeat === 3 ? "good" : "wolf",
          });
        }
        g.step();
      }
      expect(turns).toEqual([1, 2, 3]);
      expect(dusks).toEqual([1, 2]);
      expect(g.state.nights.map((n) => n.targetSeat)).toEqual([2, 3, 1]);
      expect(g.state.players.filter((p) => p.alive).map((p) => p.seat)).toEqual(
        [8, 9],
      );
      const inspections = [
        { seat: 1, targetSeat: 3, camp: "good" },
        { seat: 1, targetSeat: 5, camp: "wolf" },
        { seat: 1, targetSeat: 8, camp: "wolf" },
      ];
      expect(g.state.nights.map((n) => n.inspections)).toEqual(
        inspections.map((i) => [i]),
      );
      expect(g.view).toMatchObject({
        phase: "result",
        result: { nights: inspections.map((i) => ({ inspections: [i] })) },
      });
    });

    it(
      mode + " 九人局第二夜待查验时阻止连点和倍速越过，第三夜原速超时不代选",
      () => {
        const g = nineSeats(mode);
        for (let i = 0; i < 100 && !g.state.outcome; i++) {
          if (g.view.actions.includes("inspect")) {
            if (g.state.day === 1)
              g.play(command(g, { kind: "inspect", targetSeat: 3 }));
            else break;
          }
          g.step();
        }
        expect(g.state.day).toBe(2);
        expect(g.view.actions).toContain("inspect");
        const id = g.state.phaseId;
        expect(g.awaitingInspection).toBe(true);
        g.step();
        expect(g.state.phaseId).toBe(id);
        g.speed = 60;
        g.tick(1000);
        expect(g.state.phaseId).toBe(id);
        expect(
          g.play(command(g, { kind: "inspect", targetSeat: 1 })),
        ).toBeTruthy();
        expect(g.awaitingInspection).toBe(true);
        expect(
          g.play(command(g, { kind: "inspect", targetSeat: 5 })),
        ).toBeUndefined();
        expect(g.awaitingInspection).toBe(false);
        expect(
          g.play(command(g, { kind: "inspect", targetSeat: 8 })),
        ).toBeTruthy();
        g.step();
        expect(g.missedInspections).toEqual([]);
        // One tick spans the rest of the cycle, but must stop at the next decision.
        g.tick(30000);
        expect(g.state.day).toBe(3);
        expect(g.awaitingInspection).toBe(true);
        expect(g.state.deadlineAt! - g.now).toBe(30000);
        g.speed = 1;
        g.tick(29999);
        expect(g.awaitingInspection).toBe(true);
        expect(g.missedInspections).toEqual([]);
        g.tick(1);
        expect(g.missedInspections).toEqual([{ day: 3, seat: 1 }]);
        expect(
          g.moves.some((m) => m.day === 3 && m.action.kind === "inspect"),
        ).toBe(false);
        g.speed = 60;
        g.tick(30000);
        expect(g.state.phase).toBe("result");
        expect(g.awaitingInspection).toBe(false);
        expect(g.state.nights.map((n) => n.inspections.length)).toEqual([
          1, 1, 0,
        ]);
        expect(g.missedInspections).toEqual([{ day: 3, seat: 1 }]);
      },
    );
    it.each(Array.from({ length: 14 }, (_, i) => i + 5))(
      mode + " 跑完 %i 人标准局",
      (size) => {
        const g = new Simulation(
          { board: defaultBoard(size), mode, name: "小鱼" },
          random(size * 11),
        );
        expect(g.state.players.map((p) => p.seat)).toEqual(
          Array.from({ length: size }, (_, i) => i + 1),
        );
        g.auto = true;
        g.speed = 60;
        for (let i = 0; i < 300 && !g.state.outcome; i++) g.tick(1000);
        expect(g.state.phase).toBe("result");
        expect(g.state.nights.length).toBeGreaterThan(0);
        expect(g.moves.filter((m) => m.action.kind === "confirm")).toHaveLength(
          size,
        );
        expect(g.moves.some((m) => m.action.kind === "attack")).toBe(true);
        expect(g.moves.some((m) => m.action.kind === "inspect")).toBe(true);
        expect(g.moves.some((m) => m.action.kind === "nominate")).toBe(
          size >= 10,
        );
        expect(g.moves.some((m) => m.phase === "vote")).toBe(true);
        expect(g.view).toMatchObject({
          phase: "result",
          result: { outcome: g.state.outcome },
        });
      },
    );
  }

  it("指定卡牌只改变本局座位分配，切换视角不泄露狼队信息", () => {
    const g = game("wolf");
    expect(g.state.players.map((p) => p.card.role).sort()).toEqual(
      deckFor(defaultBoard(6)).sort(),
    );
    expect(g.view.self.card.role).toBe("wolf");
    expect(g.view.teammates).toHaveLength(1);
    const seer = g.state.players.find((p) => p.card.role === "seer")!;
    g.control(seer.seat);
    expect(g.view.self.card).toEqual({ role: "seer", inspections: [] });
    expect(g.view.teammates).toEqual([]);
    expect(() => game("knight")).toThrow("板子中没有这个角色");
  });

  it("暂停冻结时钟和自动操作，单步只跨过一个阶段，支持手动操作", () => {
    const g = game();
    g.speed = 5;
    g.tick(100);
    expect(g.now).toBe(500);
    g.paused = true;
    g.tick(50000);
    expect(g.now).toBe(500);
    expect(g.moves).toHaveLength(0);
    expect(g.play(command(g, { kind: "confirm" }))).toBeUndefined();
    g.step();
    expect(g.state.phase).toBe("night");
    expect(g.state.phaseId).toBe(2);
    expect(g.state.deadlineAt! - g.now).toBe(30000);
    expect(g.moves).toHaveLength(6);
    expect(
      g.play(command(g, { kind: "inspect", targetSeat: 2 })),
    ).toBeUndefined();
    g.step();
    expect(g.state.phase).toBe("witch");
    expect(g.state.phaseId).toBe(3);
    expect(g.paused).toBe(true);
  });

  it("查验立即生效，重复请求、托管与切换视角后都不能改验", () => {
    const g = game();
    g.tick(1700);
    expect(g.state.confirmed).toHaveLength(5);
    g.play(command(g, { kind: "confirm" }));
    expect(g.state.phase).toBe("night");
    expect(g.play(command(g, { kind: "inspect", targetSeat: 1 }))).toBeTruthy();
    const c = command(g, { kind: "inspect", targetSeat: 2 });
    g.play(c);
    expect(g.view.self.card).toMatchObject({ inspections: [{ seat: 2 }] });
    g.play(c);
    g.control(2);
    g.tick(2000);
    expect(g.state.night.inspections[1]).toBe(2);
    expect(g.moves.filter((m) => m.action.kind === "inspect")).toHaveLength(1);
    g.control(1);
    expect(g.play(command(g, { kind: "inspect", targetSeat: 3 }))).toBeTruthy();
    g.step();
    expect(g.view.self.card).toMatchObject({ inspections: [{ seat: 2 }] });
    expect(g.play({ ...c, actionId: "late" })).toBeTruthy();
  });

  it("线下播报仅在原速、未暂停且匹配当前口令时生效", () => {
    const g = new Simulation({
      board: defaultBoard(12, "twelveGuard"),
      mode: "local",
      name: "小鱼",
    });
    g.step();
    const { phaseId, matchId, deadlineAt } = g.state;
    expect(g.state.night.step?.kind).toBe("sleep");
    g.narrated(matchId, phaseId - 1);
    g.speed = 5;
    g.narrated(matchId, phaseId);
    g.speed = 1;
    g.paused = true;
    g.narrated(matchId, phaseId);
    expect(g.state.deadlineAt).toBe(deadlineAt);
    g.paused = false;
    g.narrated(matchId, phaseId);
    expect(g.state.deadlineAt! - g.now).toBe(1500);
    g.tick(1500);
    expect(g.state.night.step).toEqual({ kind: "open", role: "guard" });
  });

  it("自定义板子可指定特殊角色，缩短计时后托管仍能跑完", () => {
    const board = defaultBoard(18);
    Object.assign(board.counts, {
      wolf: 4,
      wolfKing: 1,
      whiteWolfKing: 1,
      villager: 6,
      knight: 1,
    });
    board.nightSeconds = board.witchSeconds = board.voteSeconds = 1;
    const g = new Simulation(
      { board, mode: "local", name: "小鱼", role: "whiteWolfKing" },
      random(112),
    );
    expect(g.view.self.card.role).toBe("whiteWolfKing");
    expect(g.view.teammates).toHaveLength(5);
    g.auto = true;
    expect(g.play(command(g, { kind: "confirm" }))).toBeTruthy();
    g.speed = 60;
    g.tick(300000);
    expect(g.state.phase).toBe("result");
    const first = g.moves.filter((m) => m.day === 1);
    expect(first.filter((m) => m.action.kind === "attack")).toHaveLength(6);
    expect(first.some((m) => m.action.kind === "protect")).toBe(true);
    expect(first.some((m) => m.action.kind === "saveAndPoison")).toBe(true);
    const before = g.now;
    g.tick(1000);
    g.step();
    expect(g.now).toBe(before);
  });

  it("切换后原座位继续行动，手动聊天不会阻止自动袭击，齐票后进入女巫阶段", () => {
    const g = game("wolf");
    g.step();
    g.play(command(g, { kind: "wolfChat", text: "一起选目标" }));
    g.tick(2000);
    expect(g.state.night.attacks[1]).toBeUndefined();
    g.control(2);
    g.tick(100);
    expect(g.state.night.attacks[1]).toBeGreaterThan(1);
    expect(g.moves.filter((m) => m.action.kind === "attack")).toHaveLength(2);
    expect(g.state.phase).toBe("witch");
    g.control(1);
    expect(
      g.play(command(g, { kind: "attack", targetSeat: null })),
    ).toBeTruthy();
  });

  it("手动空刀后托管不会覆盖已提交的选择", () => {
    const g = game("wolf");
    g.step();
    expect(
      g.play(command(g, { kind: "attack", targetSeat: null })),
    ).toBeUndefined();
    g.auto = true;
    g.tick(1700);
    expect(g.state.phase).toBe("witch");
    expect(g.state.night.attacks[1]).toBeNull();
  });
});
