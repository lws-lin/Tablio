import { expect, test } from "vitest";
import type { Action, ActionEnvelope } from "@tablio/contracts/werewolf";
import { advance, applyAction, timerFor, type TimerKey } from "./engine";
import { Table } from "./test-table";

const free = { speechMode: "free", lastWords: "exileOnly" } as const;
const finish = { kind: "finishPotion" } as const;

function checkRetries(
  t: Table,
  old: TimerKey,
  seat: number,
  command: ActionEnvelope,
) {
  const before = structuredClone(t.state);
  expect(applyAction(t.state, "m" + seat, command, t.clock)).toEqual({
    ok: true,
    state: before,
    duplicate: true,
    events: [],
  });
  expect(advance(t.state, old, { ...t.clock, now: old.deadlineAt })).toEqual({
    ok: false,
    code: "STALE_PHASE",
  });
  expect(t.state).toEqual(before);
}

test.each([3, 5, 8])(
  "线上只差 %i 号，聊天和他人改选不算提交，空刀和空守也能收齐",
  (last) => {
    const t = new Table({
      ...free,
      size: 10,
      sheriff: false,
      counts: {
        wolf: 1,
        wolfKing: 1,
        whiteWolfKing: 1,
        seer: 2,
        witch: 1,
        guard: 2,
        villager: 2,
      },
    });
    t.expire("night");
    const old = timerFor(t.state)!;
    const decisions: [number, Action][] = [
      [1, { kind: "attack", targetSeat: null }],
      [2, { kind: "attack", targetSeat: null }],
      [3, { kind: "attack", targetSeat: null }],
      [4, { kind: "inspect", targetSeat: 3 }],
      [5, { kind: "inspect", targetSeat: 7 }],
      [7, { kind: "protect", targetSeat: null }],
      [8, { kind: "protect", targetSeat: null }],
    ];
    t.act(1, { kind: "attack", targetSeat: 10 });
    t.act(7, { kind: "protect", targetSeat: 10 });
    for (const [seat, action] of decisions)
      if (seat !== last) t.act(seat, action);
    t.act(3, { kind: "wolfChat", text: "空刀" });
    expect(timerFor(t.state)).toEqual(old);
    t.state = JSON.parse(JSON.stringify(t.state));
    t.clock.now += 1500;
    const [, final] = decisions.find(([seat]) => seat === last)!;
    const { command, events } = t.act(last, final);
    expect(events).toEqual([]);
    expect(t.view(6)).toMatchObject({
      phase: "witch",
      attackTarget: null,
      deadlineAt: t.clock.now + 20000,
    });
    checkRetries(t, old, last, command);
    t.expire("discussion");
    expect(t.state.nights[0]).toMatchObject({
      attacks: [1, 2, 3].map((seat) => ({ seat, targetSeat: null })),
      protections: [7, 8].map((seat) => ({ seat, targetSeat: null })),
      inspections: [
        { seat: 4, targetSeat: 3, camp: "wolf" },
        { seat: 5, targetSeat: 7, camp: "good" },
      ],
    });
  },
);

test("线下仅收齐本组，空守和空刀立即闭眼，已出局的预言家仍保留整段口令", () => {
  const t = new Table(
    {
      ...free,
      counts: { wolf: 1, seer: 1, guard: 2, villager: 2 },
    },
    "local",
  );
  t.state.players[1].alive = false;
  t.expire("night"); // sleep
  for (const role of ["guard", "wolf"] as const) {
    t.expire("night");
    expect(t.view(5).nightStep).toEqual({ kind: "open", role });
    t.expire("night");
    const old = timerFor(t.state)!;
    if (role === "guard") {
      t.act(3, { kind: "protect", targetSeat: null });
      t.act(3, { kind: "protect", targetSeat: 5 });
    } else t.act(1, { kind: "wolfChat", text: "今晚空刀" });
    expect(timerFor(t.state)).toEqual(old);
    const seat = role === "guard" ? 4 : 1;
    const { command } = t.act(seat, {
      kind: role === "guard" ? "protect" : "attack",
      targetSeat: null,
    });
    expect(t.view(5).nightStep).toEqual({ kind: "close", role });
    checkRetries(t, old, seat, command);
  }
  t.expire("night");
  expect(t.view(5).nightStep).toEqual({ kind: "open", role: "seer" });
  t.expire("night");
  expect(t.view(2)).toMatchObject({
    nightStep: { kind: "act", role: "seer" },
    actions: [],
    deadlineAt: t.clock.now + 30000,
  });
  t.reject(2, { kind: "inspect", targetSeat: 1 });
  t.expire("night");
  expect(t.view(5).nightStep).toEqual({ kind: "report", role: "seer" });
});

test("无女巫时末位预言家在截止前提交，立即结算一次并进入白天", () => {
  const t = new Table({ ...free, size: 5 });
  t.expire("night");
  const old = timerFor(t.state)!;
  t.act(1, { kind: "attack", targetSeat: 5 });
  t.clock.now = old.deadlineAt - 1;
  const { command, events } = t.act(2, { kind: "inspect", targetSeat: 1 });
  expect(events).toEqual([{ type: "dawn", day: 1, deaths: [5] }]);
  expect(t.view(2)).toMatchObject({
    phase: "discussion",
    self: { card: { inspections: [{ seat: 1, camp: "wolf" }] } },
  });
  checkRetries(t, old, 2, command);
});

test("出局狼人与预言家无需等待，空刀且无毒时女巫仍等满时限", () => {
  const t = new Table(free);
  t.expire("night");
  for (const seat of [1, 2]) t.act(seat, { kind: "attack", targetSeat: 3 });
  t.act(3, { kind: "inspect", targetSeat: 2 });
  t.act(4, { kind: "poison", targetSeat: 2 });
  expect(t.act(4, finish).events).toEqual([
    { type: "dawn", day: 1, deaths: [2, 3] },
  ]);
  t.expire("vote");
  t.expire("dusk");
  t.expire("night");
  t.act(1, { kind: "attack", targetSeat: null });
  expect(t.view(4)).toMatchObject({
    phase: "witch",
    day: 2,
    actions: [],
    deadlineAt: t.clock.now + 20000,
  });
  expect(t.view(4).potionFinished).toBeUndefined();
  t.reject(4, finish);
  t.expire("discussion");
  expect(t.state.nights[1].potions).toEqual([]);
});

test.each(["online", "local"] as const)(
  "%s 多女巫各自确认，保密和锁定选择，仅等待仍可用药的人",
  (mode) => {
    const t = new Table(
      {
        ...free,
        witchDoublePotion: true,
        counts: { wolf: 1, witch: 3, villager: 2 },
      },
      mode,
    );
    t.state.players[3].card = { role: "witch", antidote: false, poison: false };
    t.expire("night");
    if (mode === "local") {
      t.expire("night"); // wolf.open
      t.expire("night"); // wolf.act
    }
    t.act(1, { kind: "attack", targetSeat: 5 });
    if (mode === "local") {
      t.expire("night"); // witch.open
      t.expire("witch");
    }
    const old = timerFor(t.state)!;
    const other = t.view(3);
    const spectator = t.view(5);
    t.reject(2, finish);
    t.reject(4, finish);
    t.reject(5, finish);
    const both = { kind: "saveAndPoison", targetSeat: 6 } as const;
    t.act(2, both);
    expect(t.view(2).actions).toContain("finishPotion");
    const first = t.act(2, finish);
    expect(first.events).toEqual([]);
    t.state = JSON.parse(JSON.stringify(t.state));
    expect(t.state.night.finishedPotions).toEqual([2]);
    expect(t.view(2)).toMatchObject({
      actions: [],
      potion: both,
      potionFinished: true,
    });
    expect(t.view(3)).toStrictEqual(other);
    expect(t.view(5)).toStrictEqual(spectator);
    t.reject(2, finish);
    t.reject(2, { kind: "skipPotion" });
    expect(applyAction(t.state, "m2", first.command, t.clock)).toMatchObject({
      ok: true,
      duplicate: true,
      events: [],
    });
    t.act(3, { kind: "save" });
    t.act(3, { kind: "skipPotion" });
    expect(timerFor(t.state)).toEqual(old);
    t.clock.now += 2000;
    const { command, events } = t.act(3, finish);
    checkRetries(t, old, 3, command);
    const dawn = [{ type: "dawn", day: 1, deaths: [6] }];
    if (mode === "local") {
      expect(events).toEqual([]);
      expect(t.view(2).nightStep).toEqual({ kind: "close", role: "witch" });
      expect(t.view(2).potionFinished).toBeUndefined();
      t.expire("night");
      expect(t.view(5).nightStep).toEqual({ kind: "wake" });
      expect(t.expire("discussion")).toEqual(dawn);
    } else expect(events).toEqual(dawn);
    expect(t.state.nights[0].potions).toEqual([
      { seat: 2, choice: both },
      { seat: 3, choice: { kind: "skipPotion" } },
    ]);
    expect(t.view(3).self.card).toMatchObject({ antidote: true, poison: true });
    expect(t.state.night.finishedPotions).toBeUndefined();
  },
);

test("未点完成只等原截止时间，到点拒绝迟到的完成并结算最后选择", () => {
  const t = new Table({ ...free, counts: { wolf: 1, witch: 1, villager: 4 } });
  t.expire("night");
  t.act(1, { kind: "attack", targetSeat: 5 });
  const old = timerFor(t.state)!;
  t.act(2, { kind: "skipPotion" });
  t.clock.now = old.deadlineAt - 1;
  t.act(2, { kind: "save" });
  expect(timerFor(t.state)).toEqual(old);
  t.clock.now++;
  t.reject(2, finish, "DEADLINE");
  expect(t.expire("discussion")).toEqual([
    { type: "dawn", day: 1, deaths: [] },
  ]);
  expect(t.state.nights[0].potions).toEqual([
    { seat: 2, choice: { kind: "save" } },
  ]);
});
