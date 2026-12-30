import { expect, test } from "vitest";
import { matchAction } from "@tablio/contracts/werewolf";
import { applyAction, prepareRematch } from "./engine";
import { Table } from "./test-table";

const settings = {
  lastWords: "exileOnly",
  victory: "eliminateAll",
  speechMode: "free",
} as const;
const both = { kind: "saveAndPoison", targetSeat: 6 } as const;

// Start from deal or dusk. Local tables also pass through the public cues.
function witchTurn(t: Table, targetSeat: number | null = 5) {
  t.expire("night");
  while (!t.view(1).actions.includes("attack")) t.expire("night");
  t.act(1, { kind: "attack", targetSeat });
  while (t.state.phase === "night") t.expire();
  expect(t.state.phase).toBe("witch");
}

test.each(["手动关闭", "旧快照"])(
  "%s 时禁用双药，再来一局保留原规则",
  (source) => {
    const t = new Table({
      counts: { wolf: 1, witch: 1, villager: 4 },
      witchDoublePotion: false,
    });
    if (source === "旧快照")
      Reflect.deleteProperty(t.state.board, "witchDoublePotion");
    witchTurn(t);
    expect(t.view(2).board.witchDoublePotion).toBe(false);
    expect(t.view(2).actions).toEqual(["save", "poison", "skipPotion"]);
    t.reject(2, both);
    t.act(2, { kind: "poison", targetSeat: 1 });
    t.expire("result");
    expect(prepareRematch(t.state)?.board.witchDoublePotion).toBe(false);
  },
);

test.each(["online", "local"] as const)(
  "%s 双药是可恢复的私人选择，结算时各扣一次，次夜均不可再用",
  (mode) => {
    const t = new Table(settings, mode);
    t.reject(4, both);
    witchTurn(t);
    expect(t.view(4).actions).toEqual([
      "save",
      "poison",
      "saveAndPoison",
      "skipPotion",
    ]);
    t.reject(3, both);
    const others = () => [1, 2, 3, 5, 6].map((seat) => t.view(seat));
    const before = others();
    const { command, events } = t.act(4, both);
    expect(events).toEqual([]);
    t.state = JSON.parse(JSON.stringify(t.state));
    expect(applyAction(t.state, "m4", command, t.clock)).toMatchObject({
      ok: true,
      duplicate: true,
      events: [],
    });
    expect(others()).toStrictEqual(before);
    expect(t.state.night.potions).toEqual({ 4: both });
    expect(t.view(4)).toMatchObject({
      potion: both,
      attackTarget: 5,
      self: { card: { antidote: true, poison: true } },
    });
    if (mode === "local") {
      t.expire("night");
      expect(t.view(4).potion).toBeUndefined();
      t.reject(4, both);
      t.expire("night");
    }
    expect(t.expire("discussion")).toEqual([
      { type: "dawn", day: 1, deaths: [6] },
    ]);
    expect(t.state.nights[0]).toMatchObject({
      targetSeat: 5,
      potions: [{ seat: 4, choice: both }],
      deaths: [{ seat: 6, causes: ["poison"] }],
    });
    expect(t.view(4).self.card).toMatchObject({
      antidote: false,
      poison: false,
    });
    t.expire("vote");
    t.expire("dusk");
    witchTurn(t);
    expect(t.view(4).actions).toEqual([]);
    expect(t.view(4).attackTarget).toBeUndefined();
    expect(t.view(4).potion).toBeUndefined();
    t.reject(4, both);
  },
);

test.each([
  [{ kind: "skipPotion" }, true, true, [5]],
  [{ kind: "save" }, false, true, []],
  [{ kind: "poison", targetSeat: 3 }, true, false, [3, 5]],
  [{ kind: "saveAndPoison", targetSeat: 3 }, false, false, [3]],
] as const)(
  "双药后改选 %j 只结算最后一次选择",
  (choice, antidote, poison, deaths) => {
    const t = new Table(settings);
    witchTurn(t);
    t.act(4, { kind: "save" });
    t.act(4, both);
    t.act(4, choice);
    expect(t.view(4).potion).toEqual(choice);
    t.expire("discussion");
    expect(t.state.nights[0].potions).toEqual([{ seat: 4, choice }]);
    expect(t.state.nights[0].deaths.map((d) => d.seat)).toEqual(deaths);
    expect(t.view(4).self.card).toMatchObject({ antidote, poison });
    t.expire("vote");
    t.expire("dusk");
    witchTurn(t, 6);
    expect(t.view(4).actions.includes("saveAndPoison")).toBe(
      antidote && poison,
    );
    if (!antidote || !poison) t.reject(4, both);
    else t.reject(4, { ...both, targetSeat: 5 }, "INVALID_TARGET");
  },
);

test("双药需要有效毒药目标，不能伪造解药目标，不能自毒", () => {
  for (const action of [
    { kind: both.kind },
    { ...both, targetSeat: null },
    { ...both, targetSeat: 19 },
    { ...both, saveSeat: 1 },
  ])
    expect(matchAction.safeParse(action).success).toBe(false);
  const t = new Table(settings);
  witchTurn(t, 4);
  t.act(4, both);
  t.reject(4, { ...both, targetSeat: 4 }, "INVALID_TARGET");
  t.reject(4, { ...both, targetSeat: 7 }, "INVALID_TARGET");
  expect(t.view(4).potion).toEqual(both);
  t.expire("discussion");
  expect(t.view(4).alive).toEqual([1, 2, 3, 4, 5]);
});

test("空刀与首夜之后不能自救时都禁止双药", () => {
  const t = new Table(settings);
  witchTurn(t, null);
  expect(t.view(4).actions).toEqual(["poison", "skipPotion"]);
  t.reject(4, both);
  t.expire("discussion");
  t.expire("vote");
  t.expire("dusk");
  witchTurn(t, 4);
  expect(t.view(4).actions).toEqual(["poison", "skipPotion"]);
  t.reject(4, both);
});

test("同一目标被救又被毒时只因毒出局，复盘只记录一条组合行动", () => {
  const t = new Table({
    ...settings,
    counts: { wolf: 1, witch: 1, villager: 4 },
  });
  witchTurn(t, 1);
  const choice = { ...both, targetSeat: 1 };
  t.act(2, choice);
  t.expire("result");
  expect(t.view(1).result?.nights[0]).toMatchObject({
    targetSeat: 1,
    potions: [{ seat: 2, choice }],
    deaths: [{ seat: 1, causes: ["poison"] }],
  });
  expect(prepareRematch(t.state)?.board.witchDoublePotion).toBe(true);
});

test("两名女巫独立选择和扣药，毒同一人只出局一次", () => {
  const t = new Table({
    ...settings,
    counts: { wolf: 1, witch: 2, villager: 3 },
  });
  witchTurn(t);
  const before = t.view(3);
  t.act(2, both);
  expect(t.view(3)).toStrictEqual(before);
  t.act(3, both);
  t.expire("discussion");
  expect(t.state.nights[0]).toMatchObject({
    potions: [
      { seat: 2, choice: both },
      { seat: 3, choice: both },
    ],
    deaths: [{ seat: 6, causes: ["poison"] }],
  });
  for (const seat of [2, 3])
    expect(t.view(seat).self.card).toMatchObject({
      antidote: false,
      poison: false,
    });
});

test.each([true, false])(
  "双药沿用同守同救规则 %s，毒药独立结算",
  (guardAndSaveKills) => {
    const t = new Table({
      ...settings,
      guardAndSaveKills,
      counts: { wolf: 1, witch: 1, guard: 1, villager: 3 },
    });
    t.expire("night");
    t.act(3, { kind: "protect", targetSeat: 5 });
    t.act(1, { kind: "attack", targetSeat: 5 });
    expect(t.state.phase).toBe("witch");
    t.act(2, both);
    t.expire("discussion");
    expect(t.state.nights[0].deaths).toEqual([
      ...(guardAndSaveKills ? [{ seat: 5, causes: ["attack"] }] : []),
      { seat: 6, causes: ["poison"] },
    ]);
  },
);
