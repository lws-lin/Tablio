import { expect, test } from "vitest";
import { defaultBoard } from "./boards";
import { advance, narrationEnded, timerFor } from "./engine";
import { Table } from "./test-table";

function step(t: Table) {
  const s = t.state.night.step;
  if (!s) throw Error("缺少夜间口令");
  return "role" in s ? s.role + "." + s.kind : s.kind;
}

test("同桌分组开眼操作，闭眼立即收起，预言家私看结果，全员睁眼后公布死讯", () => {
  const t = new Table({ nightSeconds: 17, witchSeconds: 11 }, "local");
  const attack = { kind: "attack", targetSeat: 6 } as const;
  const inspect = { kind: "inspect", targetSeat: 1 } as const;
  t.expire("night");
  expect(step(t)).toBe("sleep");
  t.reject(1, attack);
  t.expire();
  expect(step(t)).toBe("wolf.open");
  t.reject(1, attack);
  t.expire();
  expect(step(t)).toBe("wolf.act");
  expect(t.state.deadlineAt).toBe(t.clock.now + 17000);
  t.act(1, attack);
  t.act(1, { kind: "wolfChat", text: "跟我投" });
  expect(t.view(2).wolfTeam?.chat).toHaveLength(1);
  expect(t.view(4).attackTarget).toBeUndefined();
  t.reject(3, inspect);
  t.act(2, attack);
  expect(step(t)).toBe("wolf.close");
  expect(t.view(1).wolfTeam).toBeUndefined();
  t.reject(1, attack);
  t.expire();
  expect(step(t)).toBe("seer.open");
  t.reject(3, inspect);
  t.expire();
  expect(step(t)).toBe("seer.act");
  expect(t.state.deadlineAt).toBe(t.clock.now + 17000);
  t.act(3, inspect);
  expect(step(t)).toBe("seer.report");
  t.reject(3, { kind: "inspect", targetSeat: 5 });
  t.reject(1, attack);
  expect(t.view(3)).toMatchObject({
    actions: [],
    inspection: 1,
    self: { card: { inspections: [{ seat: 1, camp: "wolf" }] } },
  });
  expect(t.view(4).inspection).toBeUndefined();
  t.reject(3, inspect);
  expect(t.view(4).attackTarget).toBeUndefined();
  t.expire();
  expect(step(t)).toBe("seer.close");
  expect(t.view(3).inspection).toBeUndefined();
  t.expire();
  expect(step(t)).toBe("witch.open");
  t.reject(4, { kind: "save" });
  t.expire("witch");
  expect(t.state.deadlineAt).toBe(t.clock.now + 11000);
  expect(t.view(4).attackTarget).toBe(6);
  expect(t.view(1).attackTarget).toBeUndefined();
  t.act(4, { kind: "poison", targetSeat: 1 });
  t.expire("night");
  expect(step(t)).toBe("witch.close");
  expect(t.view(4).attackTarget).toBeUndefined();
  t.reject(4, { kind: "save" });
  t.expire();
  expect(step(t)).toBe("wake");
  expect(t.view(6).history).toEqual([]);
  expect(t.view(6).alive).toHaveLength(6);
  t.expire("lastWords");
  expect(t.view(6).nightStep).toBeUndefined();
  expect(t.view(6).history[0]).toMatchObject({ type: "dawn", deaths: [1, 6] });
});

test("口令结束才进入缓冲，旧计时任务、重复回执不能挪动行动截止时间", () => {
  const t = new Table({}, "local");
  t.expire();
  const old = timerFor(t.state)!;
  expect(narrationEnded(t.state, t.clock.now + 500)).toBe(true);
  expect(t.state.deadlineAt).toBe(t.clock.now + 2000);
  expect(narrationEnded(t.state, t.clock.now + 700)).toBe(false);
  expect(advance(t.state, old, t.clock)).toMatchObject({
    ok: false,
    code: "STALE_PHASE",
  });
  t.expire();
  expect(narrationEnded(t.state, t.clock.now + 3000)).toBe(true);
  expect(t.state.deadlineAt).toBe(t.clock.now + 3800);
  t.expire();
  expect(step(t)).toBe("wolf.act");
  expect(narrationEnded(t.state, t.clock.now + 10)).toBe(false);
  expect(t.state.deadlineAt).toBe(t.clock.now + 30000);
  t.expire();
  expect(narrationEnded(t.state, t.state.deadlineAt!)).toBe(false);
  t.expire();
  expect(step(t)).toBe("seer.open");
});

test("自定义板子先守卫再狼队，没有预言家、女巫也会锁刀结算；次夜重新闭眼", () => {
  const t = new Table(
    {
      counts: { wolfKing: 1, whiteWolfKing: 1, guard: 1, villager: 3 },
      speechMode: "free",
    },
    "local",
  );
  t.expire();
  t.expire();
  expect(step(t)).toBe("guard.open");
  t.expire();
  t.act(3, { kind: "protect", targetSeat: 6 });
  t.reject(1, { kind: "attack", targetSeat: 6 });
  expect(step(t)).toBe("guard.close");
  expect(t.view(3).protection).toBeUndefined();
  t.expire();
  t.expire();
  expect(step(t)).toBe("wolf.act");
  for (const seat of [1, 2]) t.act(seat, { kind: "attack", targetSeat: 6 });
  expect(step(t)).toBe("wolf.close");
  t.expire();
  expect(step(t)).toBe("wake");
  t.expire("discussion");
  expect(t.state.nights[0]).toMatchObject({ targetSeat: 6, deaths: [] });
  t.expire("vote");
  t.expire("dusk");
  t.expire("night");
  expect(step(t)).toBe("sleep");
  t.expire();
  t.expire();
  t.reject(3, { kind: "protect", targetSeat: 6 }, "INVALID_TARGET");
});

test("静音时照常推进，神职出局或药品用尽不会改变公开顺序和时长", () => {
  function schedule(dead: boolean, outOfPotions: boolean) {
    const t = new Table({ size: 18 }, "local");
    for (const p of t.state.players) {
      if (dead && ["guard", "seer", "witch"].includes(p.card.role))
        p.alive = false;
      if (outOfPotions && p.card.role === "witch") {
        p.card.poison = false;
        p.card.antidote = false;
      }
    }
    const seq = [];
    t.expire();
    while (t.state.night.step && seq.length < 20) {
      if (dead) expect(t.view(7).actions).toEqual([]);
      expect(t.view(1).nightStep).toEqual(t.view(18).nightStep);
      seq.push([step(t), t.state.deadlineAt! - t.clock.now]);
      t.expire();
    }
    expect(t.state.phase).toBe("nomination");
    expect(t.view(1).history).toEqual([]);
    return seq;
  }
  const full = schedule(false, false);
  expect(full).toHaveLength(15);
  expect(schedule(true, false)).toEqual(full);
  expect(schedule(false, true)).toEqual(full);
});

test("五人默认局无女巫，查验超时不代选，保留结果口令，天亮照常结算", () => {
  const t = new Table({ size: 5 }, "local");
  t.expire();
  for (let i = 0; i < 5; i++) t.expire();
  expect(step(t)).toBe("seer.act");
  expect(t.view(2).actions).toEqual(["inspect"]);
  t.expire("night");
  t.reject(2, { kind: "inspect", targetSeat: 1 });
  expect(t.view(2)).toMatchObject({ actions: [], inspection: null });
  expect(t.view(2).self.card).toMatchObject({ inspections: [] });
  expect(step(t)).toBe("seer.report");
  t.expire();
  t.expire();
  expect(step(t)).toBe("wake");
  t.expire("speech");
  expect(t.state.nights[0].inspections).toEqual([]);
});

test("12 人局 · 预女猎守先守护后袭击，默认上警，选出警长后再报平安夜", () => {
  const t = new Table(defaultBoard(12, "twelveGuard"), "local");
  t.expire("night");
  expect(step(t)).toBe("sleep");
  for (const role of ["guard", "wolf", "seer", "witch"]) {
    t.expire();
    expect(step(t)).toBe(role + ".open");
    t.expire();
    expect(step(t)).toBe(role + ".act");
    switch (role) {
      case "guard":
        t.act(8, { kind: "protect", targetSeat: 12 });
        break;
      case "wolf":
        for (const seat of [1, 2, 3, 4])
          t.act(seat, { kind: "attack", targetSeat: 12 });
        break;
      case "seer":
        t.act(5, { kind: "inspect", targetSeat: 1 });
        expect(step(t)).toBe("seer.report");
        t.expire();
        break;
      case "witch":
        expect(t.view(6).attackTarget).toBe(12);
        t.act(6, { kind: "skipPotion" });
        expect(step(t)).toBe("witch.act");
        t.act(6, { kind: "finishPotion" });
        break;
    }
    expect(step(t)).toBe(role + ".close");
  }
  t.expire();
  expect(step(t)).toBe("wake");
  expect(t.expire("nomination")).toEqual([]);
  expect(t.view(12).history).toEqual([]);
  t.act(12, { kind: "nominate", running: true });
  expect(t.expire("direction")).toEqual([
    { type: "nominations", day: 1, seats: [12] },
    { type: "sheriff", day: 1, seat: 12 },
    { type: "dawn", day: 1, deaths: [] },
  ]);
  expect(t.view(12).alive).toHaveLength(12);
});

test("线上仍并行行动，播报回执无效", () => {
  const t = new Table();
  t.expire("night");
  expect(t.view(1).nightStep).toBeUndefined();
  expect(narrationEnded(t.state, t.clock.now)).toBe(false);
  t.act(1, { kind: "attack", targetSeat: 5 });
  t.act(3, { kind: "inspect", targetSeat: 2 });
  t.expire("witch");
  expect(t.view(4).attackTarget).toBe(5);
});
