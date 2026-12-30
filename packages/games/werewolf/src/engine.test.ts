import { describe, expect, test, vi } from "vitest";
import { roleId, type Board } from "@tablio/contracts/werewolf";
import { defaultBoard, validateBoard, roles, werewolf } from "./index";
import { createMatch, viewFor } from "./engine";

const seats = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    memberId: "m" + (i + 1),
    seat: i + 1,
    name: "玩家" + (i + 1),
  }));
const fixed = {
  now: 0,
  newMatchId: () => "fixed",
  randomBelow: (limit: number) => limit - 1,
};
function deal(board: Board) {
  const result = createMatch({ board, players: seats(board.size) }, fixed);
  if (!result.ok) throw new Error(result.code);
  return result.state;
}
const six = defaultBoard(6);
const presets: [number, number, number, string][] = [
  [5, 1, 3, "seer"],
  [6, 2, 2, "seer witch"],
  [7, 2, 3, "seer witch"],
  [8, 2, 3, "seer witch hunter"],
  [9, 3, 3, "seer witch hunter"],
  [10, 3, 4, "seer witch hunter"],
  [11, 3, 4, "seer witch hunter guard"],
  [12, 4, 4, "seer witch hunter idiot"],
  [13, 4, 5, "seer witch hunter guard"],
  [14, 4, 5, "seer witch hunter guard idiot"],
  [15, 5, 5, "seer witch hunter guard idiot"],
  [16, 5, 6, "seer witch hunter guard idiot"],
  [17, 5, 7, "seer witch hunter guard idiot"],
  [18, 6, 7, "seer witch hunter guard idiot"],
];
describe("R01 预设", () => {
  test.each(presets)(
    "%i 人局的身份数量、警长和胜负模式",
    (size, wolves, villagers, gods) => {
      const board = defaultBoard(size);
      const expected = {
        wolf: wolves,
        villager: villagers,
        ...Object.fromEntries(gods.split(" ").map((r) => [r, 1])),
      };
      expect(board.counts).toEqual(expected);
      expect(board.witchDoublePotion).toBe(true);
      expect(board.sheriff).toBe(size >= 10);
      expect(board.victory).toBe("eliminateGroup");
      const result = createMatch({ board, players: seats(size) });
      if (!result.ok) throw Error(result.code);
      expect(result.warnings).toEqual([]);
      const cards = result.state.players.map((p) => p.card.role);
      expect(cards).toHaveLength(size);
      for (const [id, count] of Object.entries(expected))
        expect(cards.filter((c) => c === id)).toHaveLength(count);
    },
  );
  test("六人目录与十二人预女猎守", () => {
    expect(roles).toEqual([
      "wolf",
      "wolf",
      "seer",
      "witch",
      "villager",
      "villager",
    ]);
    expect(werewolf.capacity).toBe(6);
    expect(werewolf.rules.join("")).toContain("PK");
    expect(defaultBoard(12, "twelveGuard").victory).toBe("eliminateGroup");
    expect(defaultBoard(12, "twelveGuard").witchDoublePotion).toBe(true);
    expect(defaultBoard(12, "twelveGuard").counts).toEqual({
      wolf: 4,
      villager: 4,
      seer: 1,
      witch: 1,
      hunter: 1,
      guard: 1,
    });
    expect(() => defaultBoard(11, "twelveGuard")).toThrow();
  });
  test.each([4, 19, 5.5])("拒绝人数 %i", (size) => {
    expect(() => defaultBoard(size)).toThrow();
    expect(validateBoard({ ...six, size }).ok).toBe(false);
  });
  test.each([
    { counts: { wolf: 1, villager: 4 } },
    { counts: { wolf: 2.5, villager: 3.5 } },
    { counts: { wolf: -1, villager: 7 } },
    { counts: { wolf: 1, outsider: 5 } },
    { counts: { wolf: 6 } },
    { counts: { villager: 6 } },
    { counts: { villager: 6, wolf: 0 } },
    { sheriff: "false" },
    { victory: "other" },
    { nightSeconds: 0 },
    { counts: null },
    { fixedRoles: ["seer"] },
  ])("拒绝无效配置 %j", (override) => {
    expect(validateBoard({ ...six, ...override }).ok).toBe(false);
  });
});
describe("R02 自定义板子", () => {
  test.each([
    { wolf: 2, villager: 4 },
    { wolf: 2, witch: 4 },
  ])("缺民或缺神切换为屠城 %j", (counts) => {
    const board = { ...six, counts, victory: "eliminateGroup" };
    expect(validateBoard(board)).toMatchObject({
      ok: true,
      board: { victory: "eliminateAll" },
      warnings: ["GROUP_FALLBACK"],
    });
    expect(board.victory).toBe("eliminateGroup");
  });
  test.each([3, 4])("含特殊狼共 %i 狼，只阻止人数判定", (wolves) => {
    const counts = {
      wolf: wolves - 2,
      wolfKing: 1,
      whiteWolfKing: 1,
      villager: 5 - wolves,
      seer: 1,
    };
    expect(validateBoard({ ...six, counts, victory: "parity" })).toEqual({
      ok: false,
      code: "INITIAL_PARITY",
    });
    for (const victory of ["eliminateAll", "eliminateGroup"])
      expect(validateBoard({ ...six, counts, victory })).toMatchObject({
        ok: true,
        warnings: ["WOLF_MAJORITY"],
      });
  });
  test("八人局可自定义为三狼，保留平衡提醒", () => {
    expect(
      validateBoard({
        ...defaultBoard(8),
        counts: { wolf: 3, villager: 3, witch: 1, seer: 1 },
      }),
    ).toMatchObject({ ok: true, warnings: ["NONSTANDARD_RATIO"] });
  });
  test("同职资源互不共享，恢复默认及再开局不继承消耗", () => {
    const board = {
      ...defaultBoard(9),
      counts: { wolf: 2, witch: 2, seer: 2, guard: 1, knight: 1, villager: 1 },
    };
    const match = deal(board);
    const [, , a, b, c, d, guard, knight] = match.players;
    expect(guard.card).toEqual({ role: "guard", lastProtectedSeat: null });
    expect(knight.card).toEqual({ role: "knight", canDuel: true });
    if (a.card.role !== "seer" || c.card.role !== "witch") throw Error();
    a.card.inspections.push({ seat: 1, camp: "wolf" });
    c.card.poison = false;
    expect(b.card).toEqual({ role: "seer", inspections: [] });
    expect(d.card).toEqual({ role: "witch", antidote: true, poison: true });
    expect(deal(board).players[4].card).toEqual(d.card);
    expect(defaultBoard(9).counts.witch).toBe(1);
  });
});
describe("开局和逐人视图", () => {
  test("六人固定牌序：逐个核对完整可见字段", () => {
    const players = seats(6)
      .reverse()
      .map((p) => ({
        ...p,
        token: "private",
        role: "wolf",
        online: true,
        hostId: "m5",
      }));
    const result = createMatch({ board: six, players }, fixed);
    if (!result.ok) throw Error(result.code);
    expect(players[0].seat).toBe(6);
    expect(result.events).toEqual([
      { type: "match.started", matchId: "fixed" },
    ]);
    const cards = [
      { role: "wolf" },
      { role: "wolf" },
      { role: "seer", inspections: [] },
      { role: "witch", antidote: true, poison: true },
      { role: "villager" },
      { role: "villager" },
    ];
    for (const { memberId, seat } of seats(6)) {
      expect(viewFor(result.state, memberId)).toStrictEqual({
        matchId: "fixed",
        rulesVersion: "1.0",
        phase: "deal",
        phaseId: 1,
        deadlineAt: 30000,
        confirmed: false,
        actions: ["confirm"],
        board: six,
        players: seats(6),
        self: { seat, card: cards[seat - 1] },
        teammates: seat <= 2 ? [{ seat: 3 - seat, role: "wolf" }] : [],
      });
    }
    expect(viewFor(result.state, "outsider")).toBeNull();
    expect(JSON.stringify(result.state)).not.toContain("private");
  });
  test("三种狼人互认具体角色，好人不获知队友", () => {
    const counts = Object.fromEntries(roleId.options.map((r) => [r, 1]));
    const match = deal({ ...defaultBoard(10), counts });
    for (const p of match.players) {
      const allies = viewFor(match, p.memberId)!.teammates;
      const pack = ["wolf", "wolfKing", "whiteWolfKing"];
      expect(allies.map((a) => a.role)).toEqual(
        pack.includes(p.card.role)
          ? pack.filter((role) => role !== p.card.role)
          : [],
      );
    }
  });
  test("改动输入或返回视图不会污染快照，序列化后可还原", () => {
    const board = defaultBoard(6);
    const match = deal(board);
    const initial = structuredClone(match);
    board.counts.witch = 0;
    const view = viewFor(match, "m4")!;
    view.board.canExplode.wolf = false;
    view.players[0].seat = 6;
    if (view.self.card.role === "witch") view.self.card.poison = false;
    expect(match).toEqual(initial);
    expect(viewFor(JSON.parse(JSON.stringify(match)), "m4")).toEqual(
      viewFor(initial, "m4"),
    );
  });
  test("非法座位、重复身份和人数不符不触发抽签", () => {
    const randomBelow = vi.fn(fixed.randomBelow);
    for (const first of [
      { seat: 2 },
      { seat: 7 },
      { seat: 0 },
      { memberId: "m2" },
      { memberId: " " },
    ]) {
      const players = seats(6);
      Object.assign(players[0], first);
      expect(
        createMatch({ board: six, players }, { ...fixed, randomBelow }),
      ).toEqual({ ok: false, code: "INVALID_SEATS" });
    }
    expect(
      createMatch({ board: six, players: seats(5) }, { ...fixed, randomBelow })
        .ok,
    ).toBe(false);
    expect(
      createMatch(
        { board: { ...six, counts: {} }, players: seats(6) },
        { ...fixed, randomBelow },
      ).ok,
    ).toBe(false);
    expect(randomBelow).not.toHaveBeenCalled();
  });
  test("按收缩区间洗牌且不接受越界随机数", () => {
    const randomBelow = vi.fn((_limit: number) => 0);
    const input = { board: six, players: seats(6) };
    const result = createMatch(input, { ...fixed, randomBelow });
    if (!result.ok) throw Error(result.code);
    expect(randomBelow.mock.calls.map((c) => c[0])).toEqual([6, 5, 4, 3, 2]);
    expect(result.state.players.map((p) => p.card.role)).toEqual([
      ...roles.slice(1),
      roles[0],
    ]);
    expect(() =>
      createMatch(input, { ...fixed, randomBelow: (limit) => limit }),
    ).toThrow(RangeError);
  });
});
