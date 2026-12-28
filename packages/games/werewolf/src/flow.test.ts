import { describe, expect, test, vi } from "vitest";
import {
  advance,
  applyAction,
  createMatch,
  prepareRematch,
  timerFor,
  viewFor,
} from "./engine";
import { Table, deal } from "./test-table";

test("六人局从看牌到复盘、重新准备和第二局", () => {
  const t = new Table();
  const initial = t.state;
  const seats = [1, 2, 3, 4, 5, 6];
  expect(prepareRematch(initial)).toBeNull();
  t.clock.now = 8700;
  for (const seat of seats) t.act(seat, { kind: "confirm" });
  expect(t.state).toMatchObject({ phase: "night", day: 1, deadlineAt: 38700 });
  expect(initial).toMatchObject({ phase: "deal", confirmed: [] });

  const before = seats.map((seat) => t.view(seat));
  const chat = { kind: "wolfChat", text: "今晚选 5 号" } as const;
  const { command } = t.act(1, chat);
  expect(applyAction(t.state, "m1", command, t.clock)).toMatchObject({
    ok: true,
    duplicate: true,
    events: [],
  });
  for (const seat of [1, 2])
    expect(t.act(seat, { kind: "attack", targetSeat: 5 }).events).toEqual([]);
  for (const seat of [1, 2])
    expect(t.view(seat).wolfTeam).toEqual({
      votes: [
        { seat: 1, targetSeat: 5 },
        { seat: 2, targetSeat: 5 },
      ],
      chat: [{ seat: 1, text: chat.text }],
    });
  for (const seat of [3, 4, 5, 6])
    expect(t.view(seat)).toStrictEqual(before[seat - 1]);
  t.act(3, { kind: "inspect", targetSeat: 1 });
  for (const seat of [4, 5, 6])
    expect(t.view(seat)).toStrictEqual(before[seat - 1]);
  expect(t.view(3).self.card).toEqual({ role: "seer", inspections: [] });
  expect(t.state.deadlineAt).toBe(38700);

  expect(t.expire("witch")).toEqual([]);
  expect(t.view(3).self.card).toEqual({
    role: "seer",
    inspections: [{ seat: 1, camp: "wolf" }],
  });
  expect(t.view(4).attackTarget).toBe(5);
  const locked = seats.map((seat) => t.view(seat));
  const saved = t.act(4, { kind: "save" });
  expect(applyAction(t.state, "m4", saved.command, t.clock)).toMatchObject({
    ok: true,
    duplicate: true,
    events: [],
  });
  for (const seat of [1, 2, 3, 5, 6]) {
    expect(t.view(seat)).not.toHaveProperty("attackTarget");
    expect(t.view(seat)).toStrictEqual(locked[seat - 1]);
  }
  expect(t.state.deadlineAt).toBe(58700);
  expect(t.expire("speech")).toEqual([{ type: "dawn", day: 1, deaths: [] }]);
  expect(t.view(4).self.card).toEqual({
    role: "witch",
    antidote: false,
    poison: true,
  });
  expect(JSON.stringify(t.state)).not.toContain(chat.text);
  for (const seat of seats) {
    expect(t.view(seat).speaker).toBe(seat);
    t.act(seat, { kind: "endSpeech" });
  }
  expect(t.state.phase).toBe("vote");
  const voting = seats.map((seat) => t.view(seat));
  const votes = seats.map((seat) => ({ seat, targetSeat: seat <= 2 ? 3 : 1 }));
  for (const { seat, targetSeat } of votes)
    t.act(seat, { kind: "vote", targetSeat });
  for (const { seat, targetSeat } of votes) {
    expect(t.view(seat)).toStrictEqual({
      ...voting[seat - 1],
      vote: targetSeat,
    });
  }
  const ballot = {
    type: "ballot",
    day: 1,
    round: 1,
    votes,
    tied: [],
    exiled: 1,
  };
  expect(t.expire("lastWords")).toEqual([ballot]);
  expect(t.view(1)).toMatchObject({
    speaker: 1,
    actions: ["endSpeech"],
    revealed: [],
    alive: [2, 3, 4, 5, 6],
  });
  t.act(1, { kind: "endSpeech" });
  expect(t.state).toMatchObject({ day: 2, phase: "night" });
  t.reject(1, { kind: "attack", targetSeat: 6 });
  t.act(2, { kind: "attack", targetSeat: 6 });
  expect(t.view(1)).not.toHaveProperty("wolfTeam");
  t.expire("witch");
  expect(t.view(4)).not.toHaveProperty("attackTarget");
  t.reject(4, { kind: "save" });
  t.act(4, { kind: "poison", targetSeat: 2 });
  const outcome = { winner: "good", reason: "wolvesEliminated" };
  expect(t.expire("result")).toEqual([
    { type: "dawn", day: 2, deaths: [2, 6] },
    { type: "finished", day: 2, outcome },
  ]);
  for (const seat of seats) {
    const view = t.view(seat);
    expect(view.actions).toEqual([]);
    expect(view.revealed).toEqual(
      initial.players.map((p) => ({ seat: p.seat, role: p.card.role })),
    );
    expect(view.history[1]).toEqual(ballot);
    expect(view.result).toEqual({
      outcome,
      nights: [
        {
          day: 1,
          attacks: [
            { seat: 1, targetSeat: 5 },
            { seat: 2, targetSeat: 5 },
          ],
          targetSeat: 5,
          inspections: [{ seat: 3, targetSeat: 1, camp: "wolf" }],
          potions: [{ seat: 4, choice: { kind: "save" } }],
          deaths: [],
        },
        {
          day: 2,
          attacks: [{ seat: 2, targetSeat: 6 }],
          targetSeat: 6,
          inspections: [],
          potions: [{ seat: 4, choice: { kind: "poison", targetSeat: 2 } }],
          deaths: [
            { seat: 2, causes: ["poison"] },
            { seat: 6, causes: ["attack"] },
          ],
        },
      ],
    });
  }
  expect(viewFor(t.state, "outsider")).toBeNull();
  expect(timerFor(t.state)).toBeNull();
  t.reject(2, { kind: "confirm" }, "FINISHED");
  const draft = prepareRematch(t.state)!;
  expect(draft).toEqual({
    board: initial.board,
    players: initial.players.map(({ memberId, name, seat }) => ({
      memberId,
      name,
      seat,
      ready: false,
    })),
  });
  const next = createMatch(draft, { ...deal, newMatchId: () => "second" });
  if (!next.ok) throw Error(next.code);
  expect(next.state).toEqual({ ...initial, matchId: "second" });
  expect(applyAction(next.state, "m4", saved.command, t.clock)).toEqual({
    ok: false,
    code: "STALE_MATCH",
  });
});

describe("看牌与行动校验", () => {
  test("30 秒截止，确认仅本人可见，拒绝过期指令和重复到期任务", () => {
    const t = new Table();
    const key = timerFor(t.state)!;
    const other = viewFor(t.state, "m2");
    t.clock.now = 29999;
    const { command } = t.act(1, { kind: "confirm" });
    expect(viewFor(t.state, "m1")).toMatchObject({
      confirmed: true,
      actions: [],
    });
    expect(viewFor(t.state, "m2")).toEqual(other);
    t.reject(1, { kind: "confirm" });
    expect(advance(t.state, key, t.clock)).toEqual({
      ok: false,
      code: "NOT_DUE",
    });
    t.clock.now++;
    t.reject(2, { kind: "confirm" }, "DEADLINE");
    t.expire("night");
    expect(t.state.deadlineAt).toBe(60000);
    expect(advance(t.state, key, t.clock)).toEqual({
      ok: false,
      code: "STALE_PHASE",
    });
    expect(advance(t.state, { ...key, matchId: "old" }, t.clock)).toEqual({
      ok: false,
      code: "STALE_MATCH",
    });
    expect(applyAction(t.state, "m1", command, t.clock)).toMatchObject({
      ok: true,
      duplicate: true,
      events: [],
    });
    expect(applyAction(t.state, "m2", command, t.clock)).toEqual({
      ok: false,
      code: "STALE_PHASE",
    });
  });

  test("相同编号按成员区分，冲突、冒名、额外字段、无效目标均拒绝", () => {
    const t = new Table();
    t.expire("night");
    const { command } = t.act(1, { kind: "attack", targetSeat: 3 });
    const before = structuredClone(t.state);
    const send = (raw: unknown, id = "m1") =>
      applyAction(t.state, id, raw, t.clock);
    expect(send(command, "m2")).toMatchObject({ ok: true, events: [] });
    expect(send(command, "outsider")).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(
      send({ ...command, action: { kind: "attack", targetSeat: 4 } }),
    ).toEqual({ ok: false, code: "CONFLICT" });
    for (const bad of [
      { ...command, memberId: "m2" },
      { ...command, action: { ...command.action, role: "wolf" } },
      { ...command, action: { kind: "wolfChat", text: "  " } },
      { ...command, action: { kind: "timeout" } },
      { ...command, action: { kind: "attack", targetSeat: 0 } },
    ])
      expect(send(bad)).toEqual({ ok: false, code: "INVALID_ACTION" });
    t.reject(5, { kind: "attack", targetSeat: 3 });
    t.reject(1, { kind: "attack", targetSeat: 7 }, "INVALID_TARGET");
    t.reject(4, { kind: "wolfChat", text: "你好" });
    t.reject(3, { kind: "inspect", targetSeat: 3 }, "INVALID_TARGET");
    expect(t.state).toEqual(before);
  });

  test("启用警长或特殊角色后可正式开局", () => {
    for (const t of [new Table({ sheriff: true }), new Table({ size: 8 })]) {
      t.act(1, { kind: "confirm" });
      t.expire("night");
      t.expire("witch");
      t.expire(t.state.board.sheriff ? "nomination" : "speech");
    }
  });
});

describe("夜间行动与结算", () => {
  test("R04 主动空刀可参与抽签，未投不计票，低票目标永不入选", () => {
    const cases = [
      { votes: [null, 5], targets: [null, 5] },
      { votes: [6, 6, 7, 7, 8], targets: [6, 7] },
    ];
    for (const { votes, targets } of cases) {
      for (const pick of [0, 1]) {
        const t = new Table({
          size: 11,
          sheriff: false,
          counts: { wolf: 5, witch: 1, villager: 5 },
        });
        t.expire("night");
        t.act(1, { kind: "attack", targetSeat: 11 });
        votes.forEach((targetSeat, i) =>
          t.act(i + 1, { kind: "attack", targetSeat }),
        );
        const draw = vi.fn(() => pick);
        t.clock.randomBelow = draw;
        t.expire("witch");
        expect(draw.mock.calls).toEqual([[2]]);
        expect(t.view(6).attackTarget).toBe(targets[pick]);
      }
    }
    const t = new Table();
    t.expire("night");
    t.expire("witch");
    expect(t.view(4).attackTarget).toBeNull();
    t.reject(4, { kind: "save" });
  });

  test("R05 禁止自刀仍能刀队友，查验可改、撤回、重复，锁定后只见阵营", () => {
    const t = new Table({ wolfSelfTarget: false, speechMode: "free" });
    t.expire("night");
    t.reject(1, { kind: "attack", targetSeat: 1 }, "INVALID_TARGET");
    t.act(1, { kind: "attack", targetSeat: 2 });
    t.act(3, { kind: "inspect", targetSeat: 2 });
    t.act(3, { kind: "inspect", targetSeat: null });
    expect(t.view(3).inspection).toBeNull();
    t.act(3, { kind: "inspect", targetSeat: 4 });
    t.expire("witch");
    expect(t.view(4).attackTarget).toBe(2);
    t.expire("lastWords");
    t.expire("discussion");
    t.expire("vote");
    t.expire("night");
    t.reject(3, { kind: "inspect", targetSeat: 2 }, "INVALID_TARGET");
    t.act(3, { kind: "inspect", targetSeat: 4 });
    t.expire("witch");
    expect(t.view(3).self.card).toStrictEqual({
      role: "seer",
      inspections: [
        { seat: 4, camp: "good" },
        { seat: 4, camp: "good" },
      ],
    });
  });

  test.each([
    ["firstNight", true, false],
    ["always", true, true],
    ["never", false, false],
  ] as const)(
    "R07 女巫自救 %s 仅在允许的夜晚可用",
    (witchSelfSave, first, second) => {
      for (const day of [1, 2]) {
        const t = new Table({ witchSelfSave, speechMode: "free" });
        if (day === 2) t.startVote();
        t.expire("night");
        t.act(1, { kind: "attack", targetSeat: 4 });
        t.expire("witch");
        expect(t.view(4).attackTarget).toBe(4);
        t.reject(4, { kind: "poison", targetSeat: 4 }, "INVALID_TARGET");
        if (day === 1 ? first : second) {
          t.act(4, { kind: "save" });
          t.expire("discussion");
          expect(t.view(4).alive).toContain(4);
        } else {
          t.reject(4, { kind: "save" });
          t.expire(day === 1 ? "lastWords" : "discussion");
          expect(t.view(4).alive).not.toContain(4);
        }
      }
    },
  );

  test("R06 只扣最终选择的一瓶药，同一人中刀中毒只报一次死亡", () => {
    const t = new Table({ speechMode: "free" });
    t.expire("night");
    t.act(1, { kind: "attack", targetSeat: 5 });
    t.expire("witch");
    t.act(4, { kind: "save" });
    t.act(4, { kind: "skipPotion" });
    t.act(4, { kind: "poison", targetSeat: 5 });
    expect(t.view(4).self.card).toMatchObject({ antidote: true, poison: true });
    expect(t.expire("lastWords")).toEqual([
      { type: "dawn", day: 1, deaths: [5] },
    ]);
    expect(t.state.nights[0].deaths).toEqual([
      { seat: 5, causes: ["attack", "poison"] },
    ]);
    expect(t.view(4).self.card).toMatchObject({
      antidote: true,
      poison: false,
    });
    t.expire("discussion");
    t.expire("vote");
    t.expire("night");
    t.act(2, { kind: "attack", targetSeat: 6 });
    t.expire("witch");
    t.reject(4, { kind: "poison", targetSeat: 2 });
    t.act(4, { kind: "save" });
    t.expire("discussion");
    t.expire("vote");
    t.expire("night");
    t.expire("witch");
    expect(t.view(4).actions).toEqual([]);
    expect(t.state.deadlineAt).toBe(t.clock.now + 20000);
  });

  test("女巫死亡继续等满时段，死者不获刀口，毒药不能选已出局玩家", () => {
    for (const targetSeat of [4, 5]) {
      const t = new Table({ speechMode: "free", lastWords: "exileOnly" });
      t.expire("night");
      t.act(1, { kind: "attack", targetSeat });
      t.expire("witch");
      t.expire("discussion");
      t.expire("vote");
      t.expire("night");
      t.reject(1, { kind: "attack", targetSeat }, "INVALID_TARGET");
      t.act(1, { kind: "attack", targetSeat: 6 });
      t.expire("witch");
      expect(t.state.deadlineAt).toBe(t.clock.now + 20000);
      if (targetSeat === 4) {
        expect(t.view(4)).not.toHaveProperty("attackTarget");
        expect(t.view(4).actions).toEqual([]);
      } else t.reject(4, { kind: "poison", targetSeat }, "INVALID_TARGET");
    }
  });

  test("无女巫的公开板子锁刀后直接天亮", () => {
    const t = new Table({ size: 5 });
    t.expire("night");
    t.expire("speech");
    expect(t.clock.now).toBe(60000);
  });
});

describe("发言、放逐与 PK", () => {
  test("R11 插麦后恢复剩余 70 秒，一次延时后旧计时器失效", () => {
    const t = new Table({
      speechMode: "mixed",
      interruption: true,
      extendSpeech: true,
    });
    t.expire("night");
    t.expire("witch");
    t.clock.randomBelow = (limit) => limit - 1;
    t.expire("speech");
    expect(t.state.speech.order).toEqual([6, 5, 4, 3, 2, 1]);
    expect(t.state.deadlineAt).toBe(t.clock.now + 90000);
    t.clock.now += 20000;
    t.reject(5, { kind: "endSpeech" });
    t.act(5, { kind: "requestMic" });
    t.reject(5, { kind: "requestMic" });
    expect(t.view(6).micRequests).toEqual([5]);
    t.reject(6, { kind: "allowMic", targetSeat: 2 }, "INVALID_TARGET");
    t.act(6, { kind: "allowMic", targetSeat: 5 });
    expect(t.view(6).speaker).toBe(5);
    expect(t.state.deadlineAt).toBe(t.clock.now + 15000);
    t.reject(5, { kind: "extendSpeech" });
    t.state = JSON.parse(JSON.stringify(t.state));
    t.expire("speech");
    expect(t.view(6).speaker).toBe(6);
    expect(t.state.deadlineAt).toBe(t.clock.now + 70000);
    const old = timerFor(t.state)!;
    t.act(6, { kind: "extendSpeech" });
    t.reject(6, { kind: "extendSpeech" });
    expect(t.state.deadlineAt).toBe(t.clock.now + 100000);
    expect(advance(t.state, old, t.clock)).toEqual({
      ok: false,
      code: "STALE_PHASE",
    });
    for (const seat of [6, 5, 4, 3, 2, 1]) t.act(seat, { kind: "endSpeech" });
    expect(t.state.phase).toBe("discussion");
    expect(t.state.deadlineAt).toBe(t.clock.now + 180000);
    t.expire("vote");
    expect(t.state.deadlineAt).toBe(t.clock.now + 30000);
  });

  test.each(["tie", "abstain", "exile"])(
    "R12 最高票并列，复投结果 %s",
    (outcome) => {
      const t = new Table({ speechMode: "free" });
      t.startVote();
      t.reject(3, { kind: "vote", targetSeat: 3 }, "INVALID_TARGET");
      t.act(3, { kind: "vote", targetSeat: 5 });
      const targets = [2, 1, 1, 1, 2, 2];
      targets.forEach((targetSeat, i) =>
        t.act(i + 1, { kind: "vote", targetSeat }),
      );
      expect(t.expire("pkSpeech")).toEqual([
        {
          type: "ballot",
          day: 1,
          round: 1,
          tied: [1, 2],
          exiled: null,
          votes: targets.map((targetSeat, i) => ({ seat: i + 1, targetSeat })),
        },
      ]);
      expect(t.view(3)).toMatchObject({ choices: [1, 2], speaker: 1 });
      expect(t.state.deadlineAt).toBe(t.clock.now + 60000);
      t.reject(1, { kind: "explode" });
      t.act(1, { kind: "endSpeech" });
      expect(t.view(3).speaker).toBe(2);
      t.expire("pkVote");
      for (const seat of [1, 2])
        t.reject(seat, { kind: "vote", targetSeat: 3 - seat });
      t.reject(3, { kind: "vote", targetSeat: 4 }, "INVALID_TARGET");
      t.act(3, { kind: "vote", targetSeat: outcome === "abstain" ? null : 1 });
      if (outcome === "tie") t.act(4, { kind: "vote", targetSeat: 2 });
      const events = t.expire(outcome === "exile" ? "lastWords" : "night");
      expect(events).toMatchObject([
        {
          type: "ballot",
          round: 2,
          tied: outcome === "tie" ? [1, 2] : [],
          exiled: outcome === "exile" ? 1 : null,
          votes: [
            { seat: 3, targetSeat: outcome === "abstain" ? null : 1 },
            { seat: 4, targetSeat: outcome === "tie" ? 2 : null },
            { seat: 5, targetSeat: null },
            { seat: 6, targetSeat: null },
          ],
        },
      ]);
    },
  );

  test("全员同票进入 PK，发言后无人有票，直接进入第二夜", () => {
    const t = new Table({ speechMode: "free" });
    t.startVote();
    for (let seat = 1; seat <= 6; seat++)
      t.act(seat, { kind: "vote", targetSeat: (seat % 6) + 1 });
    t.expire("pkSpeech");
    for (let seat = 1; seat <= 6; seat++) t.act(seat, { kind: "endSpeech" });
    expect(t.state).toMatchObject({ phase: "night", day: 2 });
    expect(t.state.history).toHaveLength(2);
  });

  test("多名死者依次遗言，不改变已公布的名单。上帝视角只向死者展示角色", () => {
    const t = new Table({ deadSeeRoles: true });
    t.expire("night");
    t.act(1, { kind: "attack", targetSeat: 5 });
    t.expire("witch");
    t.act(4, { kind: "poison", targetSeat: 2 });
    t.expire("lastWords");
    expect(t.view(2).revealed).toHaveLength(6);
    expect(t.view(4).revealed).toEqual([]);
    t.reject(5, { kind: "endSpeech" });
    t.act(2, { kind: "endSpeech" });
    expect(t.view(3).speaker).toBe(5);
    t.expire("speech");
    expect(t.state.speech.order).toEqual([1, 3, 4, 6]);
    expect(t.view(5).history).toEqual([
      { type: "dawn", day: 1, deaths: [2, 5] },
    ]);
    expect(t.view(5).actions).toEqual([]);
    for (const seat of [1, 3, 4, 6]) t.act(seat, { kind: "endSpeech" });
    t.reject(2, { kind: "vote", targetSeat: 1 });
    t.reject(1, { kind: "vote", targetSeat: 2 }, "INVALID_TARGET");
  });
});

describe("胜负与复盘", () => {
  test.each(["parity", "eliminateGroup", "eliminateAll"] as const)(
    "同批死亡先判胜负，再决定是否遗言 %s",
    (victory) => {
      const t = new Table({
        victory,
        showWolfChatInReplay: true,
        revealOnDeath: true,
      });
      t.expire("night");
      t.act(1, { kind: "wolfChat", text: "刀五" });
      t.act(1, { kind: "attack", targetSeat: 5 });
      t.expire("witch");
      t.act(4, { kind: "poison", targetSeat: 6 });
      if (victory === "eliminateAll") {
        t.expire("lastWords");
        expect(t.view(1).revealed).toEqual([
          { seat: 5, role: "villager" },
          { seat: 6, role: "villager" },
        ]);
        expect(t.view(3)).not.toHaveProperty("result");
        return;
      }
      t.expire("result");
      expect(t.state.outcome).toEqual({ winner: "wolves", reason: victory });
      expect(t.view(6).result?.nights[0].chat).toEqual([
        { seat: 1, text: "刀五" },
      ]);
    },
  );

  test("屠城直到最后一个好人出局才结束", () => {
    const t = new Table({
      victory: "eliminateAll",
      speechMode: "free",
      lastWords: "exileOnly",
    });
    t.expire("night");
    for (const targetSeat of [3, 4]) {
      t.act(1, { kind: "attack", targetSeat });
      t.expire("witch");
      t.expire("discussion");
      t.expire("vote");
      t.act(2, { kind: "vote", targetSeat: targetSeat + 2 });
      if (targetSeat === 3) {
        t.expire("lastWords");
        t.expire("night");
      }
    }
    t.expire("result");
    expect(t.state.outcome).toEqual({
      winner: "wolves",
      reason: "eliminateAll",
    });
  });

  test("最后一名狼人和最后一名平民同时出局，屠边平局", () => {
    const t = new Table({
      victory: "eliminateGroup",
      counts: { wolf: 1, seer: 3, witch: 1, villager: 1 },
    });
    t.expire("night");
    t.act(1, { kind: "attack", targetSeat: 6 });
    t.expire("witch");
    t.act(5, { kind: "poison", targetSeat: 1 });
    t.expire("result");
    expect(t.state.outcome).toEqual({ winner: "draw", reason: "simultaneous" });
  });

  test("普通狼人正常发言时自爆亮牌并入夜，最后一狼自爆立即结束", () => {
    const t = new Table();
    t.expire("night");
    t.reject(2, { kind: "explode" });
    t.expire("witch");
    t.expire("speech");
    t.reject(3, { kind: "explode" });
    expect(t.act(2, { kind: "explode" }).events).toEqual([
      { type: "explosion", day: 1, seat: 2, role: "wolf" },
    ]);
    expect(t.view(5)).toMatchObject({
      phase: "night",
      day: 2,
      revealed: [{ seat: 2, role: "wolf" }],
    });
    t.expire("witch");
    t.expire("speech");
    t.act(1, { kind: "explode" });
    expect(t.state.phase).toBe("result");
    expect(t.state.outcome).toEqual({
      winner: "good",
      reason: "wolvesEliminated",
    });
  });

  test("R16 连续三个完整昼夜无人死亡才平局，第三轮死亡清零", () => {
    for (const death of [false, true]) {
      const t = new Table({ speechMode: "free" });
      t.expire("night");
      for (let day = 1; day <= 3; day++) {
        if (day === 3 && death) t.act(1, { kind: "attack", targetSeat: 5 });
        t.expire("witch");
        t.expire("discussion");
        t.expire("vote");
        t.expire(day === 3 && !death ? "result" : "night");
      }
      if (death)
        expect(t.state).toMatchObject({
          day: 4,
          peacefulCycles: 0,
          outcome: null,
        });
      else
        expect(t.state.outcome).toEqual({
          winner: "draw",
          reason: "peacefulCycles",
        });
    }
  });
});
