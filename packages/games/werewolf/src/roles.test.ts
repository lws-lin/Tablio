import { describe, expect, test } from "vitest";
import { applyAction } from "./engine";
import { resolve } from "./resolution";
import { Table } from "./test-table";

test("18 人自定义局 · 十种角色、双预言家、双守卫、双女巫、白痴警长、骑士和狼王", () => {
  const t = new Table({
    size: 18,
    speechMode: "free",
    counts: {
      wolf: 3,
      wolfKing: 1,
      whiteWolfKing: 1,
      seer: 2,
      witch: 2,
      hunter: 2,
      guard: 2,
      idiot: 1,
      knight: 1,
      villager: 3,
    },
  });
  t.expire("night");
  expect(t.view(5).teammates).toContainEqual({ seat: 4, role: "wolfKing" });
  const civilian = t.view(18);
  t.act(4, { kind: "attack", targetSeat: 18 });
  t.act(6, { kind: "inspect", targetSeat: 5 });
  t.act(7, { kind: "inspect", targetSeat: 6 });
  t.act(12, { kind: "protect", targetSeat: 18 });
  expect(t.view(13).protection).toBeNull();
  t.act(13, { kind: "protect", targetSeat: 18 });
  expect(t.view(18)).toEqual(civilian);
  t.expire("witch");
  expect(t.view(6).self.card).toEqual({
    role: "seer",
    inspections: [{ seat: 5, camp: "wolf" }],
  });
  expect(t.view(7).self.card).toEqual({
    role: "seer",
    inspections: [{ seat: 6, camp: "good" }],
  });
  const other = t.view(9);
  t.act(8, { kind: "save" });
  expect(t.view(9)).toEqual(other);
  t.act(9, { kind: "save" });
  t.expire("nomination");
  for (const seat of [8, 9])
    expect(t.view(seat).self.card).toMatchObject({
      antidote: false,
      poison: true,
    });
  t.act(14, { kind: "nominate", running: true });
  expect(t.expire("lastWords").at(-1)).toEqual({
    type: "dawn",
    day: 1,
    deaths: [18],
  });
  t.expire("discussion");
  t.expire("vote");
  t.act(16, { kind: "vote", targetSeat: 14 });
  expect(t.expire("badge")).toMatchObject([
    { type: "ballot", exiled: null },
    { type: "idiot", day: 1, seat: 14 },
  ]);
  expect(t.view(15).alive).toContain(14);
  t.act(14, { kind: "badge", targetSeat: 17 });
  expect(t.state.sheriff).toBe(17);
  expect(t.state.phase).toBe("dusk");
  t.expire("night");
  t.expire("witch");
  t.expire("discussion");
  t.expire("vote");
  t.reject(14, { kind: "vote", targetSeat: 17 });
  t.reject(17, { kind: "vote", targetSeat: 14 }, "INVALID_TARGET");
  expect(t.view(17).choices).not.toContain(14);
  t.expire("dusk");
  t.expire("night");
  t.expire("witch");
  t.expire("discussion");
  t.act(15, { kind: "duel", targetSeat: 4 });
  expect(t.state).toMatchObject({ day: 4, phase: "night" });
  expect(t.view(17).revealed).toContainEqual({ seat: 15, role: "knight" });
  expect(t.view(15).self.card).toMatchObject({ canDuel: false });
  t.act(5, { kind: "attack", targetSeat: 16 });
  t.expire("witch");
  t.act(9, { kind: "poison", targetSeat: 17 });
  t.expire("result");
  expect(t.view(18).result).toMatchObject({
    outcome: { winner: "wolves", reason: "eliminateGroup" },
  });
  expect(t.view(18).result!.nights[0].protections).toEqual([
    { seat: 12, targetSeat: 18 },
    { seat: 13, targetSeat: 18 },
  ]);
});

describe("R06 守卫、女巫与死亡技能", () => {
  // 1,2 wolves; 3 witch; 4 hunter; 5 guard; 6 villager.
  const guarded = () =>
    new Table({
      counts: { wolf: 2, witch: 1, hunter: 1, guard: 1, villager: 1 },
      speechMode: "free",
      guardAndSaveKills: false,
    });
  test("可自守、拒绝连守，主动空守后可再次守护同一人", () => {
    const t = guarded();
    t.expire("night");
    t.act(1, { kind: "attack", targetSeat: 5 });
    t.act(5, { kind: "protect", targetSeat: 5 });
    t.expire("witch");
    t.act(3, { kind: "save" });
    expect(t.expire("discussion")[0]).toMatchObject({ deaths: [] });
    t.expire("vote");
    t.expire("dusk");
    t.expire("night");
    t.reject(5, { kind: "protect", targetSeat: 5 }, "INVALID_TARGET");
    t.act(5, { kind: "protect", targetSeat: 6 });
    t.act(5, { kind: "protect", targetSeat: null });
    t.expire("witch");
    t.expire("discussion");
    t.expire("vote");
    t.expire("dusk");
    t.expire("night");
    t.act(5, { kind: "protect", targetSeat: 5 });
    t.act(1, { kind: "attack", targetSeat: 5 });
    t.expire("witch");
    expect(t.expire("discussion")[0]).toMatchObject({ deaths: [] });
  });
  test.each([false, true])(
    "R07 猎人中刀中毒不能开枪，是否守护 %s",
    (protect) => {
      const t = guarded();
      t.expire("night");
      t.act(1, { kind: "attack", targetSeat: 4 });
      if (protect) t.act(5, { kind: "protect", targetSeat: 4 });
      t.expire("witch");
      t.act(3, { kind: "poison", targetSeat: 4 });
      expect(t.expire("lastWords")).toEqual([
        { type: "dawn", day: 1, deaths: [4] },
      ]);
      expect(t.state.nights[0].deaths[0].causes).toEqual(
        protect ? ["poison"] : ["attack", "poison"],
      );
      t.reject(4, { kind: "shoot", targetSeat: 1 });
    },
  );
  test("先按座位排队，再追加枪击目标，旧包不能重复开枪", () => {
    const t = new Table({
      size: 9,
      sheriff: false,
      counts: { wolfKing: 1, hunter: 7, villager: 1 },
    });
    t.expire("night");
    // A synthetic simultaneous batch exercises FIFO independently of the single wolf attack.
    resolve(
      t.state,
      [
        { seat: 8, cause: "attack" },
        { seat: 3, cause: "attack" },
      ],
      { kind: "discussion" },
      t.clock.now,
    );
    expect(t.view(3).actions).toEqual(["shoot"]);
    expect(t.view(8).actions).toEqual([]);
    expect(t.view(9).revealed).toEqual([]);
    expect(t.view(9).phase).toBe("resolution");
    expect(t.view(3).phase).toBe("shot");
    expect(t.view(9)).not.toHaveProperty("speaker");
    t.reject(8, { kind: "shoot", targetSeat: 2 });
    t.reject(3, { kind: "shoot", targetSeat: 8 }, "INVALID_TARGET");
    const { command } = t.act(3, { kind: "shoot", targetSeat: 1 });
    t.state = JSON.parse(JSON.stringify(t.state));
    expect(applyAction(t.state, "m3", command, t.clock)).toMatchObject({
      ok: true,
      duplicate: true,
      events: [],
    });
    expect(t.state.resolution?.shots).toEqual([8, 1]);
    expect(t.state.outcome).toBeNull();
    expect(t.expire("shot")).toEqual([]);
    expect(t.view(1).actions).toEqual(["shoot"]);
    t.act(1, { kind: "shoot", targetSeat: 9 });
    expect(t.state.outcome).toEqual({ winner: "draw", reason: "simultaneous" });
  });
  test.each(["eliminateAll", "eliminateGroup"] as const)(
    "R15 最后一狼开枪带走最后一神 %s",
    (victory) => {
      const t = new Table({
        victory,
        speechMode: "free",
        counts: { wolfKing: 1, witch: 1, villager: 4 },
      });
      t.startVote();
      t.act(3, { kind: "vote", targetSeat: 1 });
      t.expire("shot");
      expect(t.state.outcome).toBeNull();
      t.act(1, { kind: "shoot", targetSeat: 2 });
      expect(t.state.phase).toBe("result");
      expect(t.state.outcome?.winner).toBe(
        victory === "eliminateAll" ? "good" : "draw",
      );
    },
  );
  test("狼王可枪击队友，猎人放弃开枪不公开身份", () => {
    const t = new Table({
      counts: { wolf: 1, wolfKing: 1, hunter: 1, witch: 1, villager: 2 },
    });
    t.expire("night");
    t.act(2, { kind: "attack", targetSeat: 4 });
    t.expire("witch");
    t.expire("shot");
    const history = t.view(6).history;
    expect(t.act(4, { kind: "shoot", targetSeat: null }).events).toEqual([]);
    expect(t.view(6)).toMatchObject({ revealed: [], history });
    expect(t.state.phase).toBe("lastWords");
    t.expire("speech");
    for (const seat of [1, 2, 3, 5, 6]) t.act(seat, { kind: "endSpeech" });
    t.act(5, { kind: "vote", targetSeat: 2 });
    t.expire("shot");
    t.act(2, { kind: "shoot", targetSeat: 1 });
    expect(t.state.phase).toBe("result");
    expect(t.state.outcome?.winner).toBe("good");
  });
  test.each([true, false])("R17 非终局枪击遗言开关 %s", (shotLastWords) => {
    const t = new Table({ size: 9, sheriff: false, shotLastWords });
    t.expire("night");
    t.act(1, { kind: "attack", targetSeat: 6 });
    t.expire("witch");
    t.expire("shot");
    t.act(6, { kind: "shoot", targetSeat: 8 });
    expect(t.state.speech.order).toEqual(shotLastWords ? [6, 8] : [6]);
  });
});

describe("R10 特殊狼人和骑士", () => {
  // 1 wolf, 2 wolf king, 3 white wolf king, 4 hunter, 5 knight, 6-7 villagers.
  const counts = {
    wolf: 1,
    wolfKing: 1,
    whiteWolfKing: 1,
    hunter: 1,
    knight: 1,
    villager: 2,
  };
  function start() {
    const t = new Table({ size: 7, counts });
    t.expire("night");
    t.expire("speech");
    return t;
  }
  test.each([null, 4])(
    "白狼王自爆，目标 %s，不能带队友也不会触发猎人枪",
    (targetSeat) => {
      const t = start();
      for (const seat of [1, 2])
        t.reject(seat, { kind: "explode", targetSeat: 4 }, "INVALID_TARGET");
      t.reject(3, { kind: "explode", targetSeat: 2 }, "INVALID_TARGET");
      if (targetSeat === null) t.act(3, { kind: "explode" });
      else t.act(3, { kind: "explode", targetSeat });
      expect(t.view(6)).toMatchObject({
        phase: "night",
        day: 2,
        revealed: [{ seat: 3, role: "whiteWolfKing" }],
      });
      expect(t.view(6).alive.includes(4)).toBe(targetSeat === null);
      t.reject(4, { kind: "shoot", targetSeat: 1 });
    },
  );
  test("三类狼自爆权限独立，狼王自爆不触发开枪", () => {
    const t = new Table({
      size: 7,
      counts,
      canExplode: { wolf: false, wolfKing: true, whiteWolfKing: false },
    });
    t.expire("night");
    t.expire("speech");
    t.reject(3, { kind: "explode" });
    t.reject(1, { kind: "explode" });
    t.act(2, { kind: "explode" });
    expect(t.view(1)).toMatchObject({
      phase: "night",
      revealed: [{ seat: 2, role: "wolfKing" }],
    });
  });
  test("首夜中刀的猎人同时被白狼王带走，只死亡一次，不能开枪或遗言", () => {
    const t = new Table({ size: 7, counts, sheriff: true });
    t.expire("night");
    t.act(1, { kind: "attack", targetSeat: 4 });
    t.expire("nomination");
    t.act(4, { kind: "nominate", running: true });
    t.act(7, { kind: "nominate", running: true });
    t.expire("campaign");
    t.act(3, { kind: "explode", targetSeat: 4 });
    expect(t.view(7)).toMatchObject({ phase: "night", alive: [1, 2, 5, 6, 7] });
    t.expire("direction");
    expect(t.state.sheriff).toBe(7);
  });
  test("决斗成功击杀狼王，骑士翻牌且不能重复发动", () => {
    const t = start();
    t.reject(5, { kind: "duel", targetSeat: 5 }, "INVALID_TARGET");
    t.act(5, { kind: "duel", targetSeat: 2 });
    expect(t.state.phase).toBe("night");
    t.expire("speech");
    expect(t.view(3).revealed).toEqual([{ seat: 5, role: "knight" }]);
    t.reject(5, { kind: "duel", targetSeat: 3 });
    t.reject(2, { kind: "shoot", targetSeat: 5 });
  });
  test("决斗失败，骑士警长死亡，传徽后恢复原发言剩余时间", () => {
    const t = new Table({
      size: 7,
      counts,
      sheriff: true,
      victory: "eliminateAll",
    });
    t.expire("night");
    t.expire("nomination");
    t.act(5, { kind: "nominate", running: true });
    t.expire("direction");
    t.act(5, { kind: "direction", direction: "left" });
    t.clock.now += 21000;
    t.act(5, { kind: "duel", targetSeat: 4 });
    expect(t.state.phase).toBe("badge");
    t.clock.now += 13000;
    t.state = JSON.parse(JSON.stringify(t.state));
    t.act(5, { kind: "badge", targetSeat: 4 });
    expect(t.view(7)).toMatchObject({
      sheriff: 4,
      phase: "speech",
      speaker: 6,
      deadlineAt: t.clock.now + 69000,
    });
    expect(t.state.speech.order).toEqual([6, 7, 1, 2, 3, 4]);
  });
  test("正在发言的骑士决斗失败，直接轮到下一位", () => {
    const t = new Table({ size: 7, counts, victory: "eliminateAll" });
    t.expire("night");
    t.expire("speech");
    for (const seat of [1, 2, 3, 4]) t.act(seat, { kind: "endSpeech" });
    t.act(5, { kind: "duel", targetSeat: 4 });
    expect(t.view(7)).toMatchObject({ phase: "speech", speaker: 6 });
  });
  test("骑士决斗失败达到人数判定，直接结算", () => {
    const t = new Table({ size: 7, counts, victory: "parity" });
    t.expire("night");
    t.expire("speech");
    t.act(5, { kind: "duel", targetSeat: 4 });
    expect(t.state.outcome).toEqual({ winner: "wolves", reason: "parity" });
  });
});

test("双死等待时其他玩家无法区分枪手，超时放弃不发布枪手或技能", () => {
  const observe = (hunter: number) => {
    const t = new Table({ size: 9, sheriff: false });
    // Exchange the hunter and a villager before anyone sees their card.
    const players = t.state.players;
    if (hunter === 7)
      [players[5].card, players[6].card] = [players[6].card, players[5].card];
    t.expire("night");
    t.act(1, { kind: "attack", targetSeat: hunter });
    t.expire("witch");
    t.act(5, { kind: "poison", targetSeat: hunter === 6 ? 7 : 6 });
    t.expire("shot");
    const wait = t.view(8);
    expect(wait).toMatchObject({
      phase: "resolution",
      actions: [],
      revealed: [],
    });
    expect(t.view(hunter).actions).toEqual(["shoot"]);
    expect(t.expire("lastWords")).toEqual([]);
    return [wait, t.view(8)];
  };
  expect(observe(6)).toStrictEqual(observe(7));
});

test.each(Array.from({ length: 14 }, (_, i) => i + 5))(
  "%i 人预设无人操作可超时推进到第三轮平局",
  (size) => {
    const t = new Table({ size });
    const electionDays: number[] = [];
    for (let i = 0; i < 100 && !t.state.outcome; i++) {
      const phase = t.state.phaseId;
      t.expire();
      if (t.state.phase === "nomination") electionDays.push(t.state.day);
      expect(t.state.phaseId).toBeGreaterThan(phase);
    }
    expect(electionDays).toEqual(size >= 10 ? [1] : []);
    expect(t.state).toMatchObject({
      day: 3,
      phase: "result",
      outcome: { winner: "draw", reason: "peacefulCycles" },
    });
  },
);
