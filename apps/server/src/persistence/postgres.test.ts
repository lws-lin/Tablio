import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import type { Room } from "@tablio/contracts";
import type { Action, Board, Phase } from "@tablio/contracts/werewolf";
import { defaultBoard } from "@tablio/werewolf";
import { openDatabase, migrateDatabase, type Database } from "./database";
import { saveLobby, type LobbyCommand } from "./lobby";
import { publicLobby } from "./rooms";
import {
  matches,
  matchEvents,
  rooms,
  members,
  matchPlayers,
  receipts,
} from "./schema";
import { MatchRuntime } from "./runtime";
import type { Credentials } from "./credentials";
import { EMPTY_MS, HOST_MS, RETENTION_MS, type Clock } from "./clocks";
import { checkpoint, cleanExpired } from "./store";

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("PostgreSQL 对局持久化", () => {
  let schema: string;
  let db: Database;
  let runtime: MatchRuntime;
  let clock: Clock;
  let now: number;
  let wall: number;
  let roomId: string;
  let matchId: string;
  let room: Room;
  const committed = vi.fn();
  const report = vi.fn();
  const replaced = vi.fn();
  const credentials = new Map<string, Credentials>();
  const lobbyTokens = new Map<string, string>();
  const id = (seat: number) => room.members[seat - 1].id;
  const version = (seat: number) =>
    credentials.get(id(seat))?.connectionVersion ?? 0;
  const lobby = (seat: number, cmd: LobbyCommand) =>
    runtime.send(roomId, {
      type: "lobby",
      memberId: id(seat),
      connectionVersion: version(seat),
      cmd,
    });
  const online = async (seat: number) => {
    const saved = credentials.get(id(seat))!;
    const result = await runtime.send(roomId, {
      type: "presence",
      memberId: id(seat),
      online: true,
      token: saved.token,
    });
    if (result.ok) saved.connectionVersion = result.connectionVersion!;
    return result;
  };
  const offline = (seat: number, connectionVersion = 0) =>
    runtime.send(roomId, {
      type: "presence",
      memberId: id(seat),
      online: false,
      connectionVersion,
    });
  const pause = (paused: boolean, seat = 1) =>
    runtime.send(roomId, {
      type: "pause",
      memberId: id(seat),
      connectionVersion: version(seat),
      matchId,
      paused,
    });
  const view = async (seat = 1) =>
    (await runtime.view(matchId, id(seat), version(seat)))!;
  const read = async () =>
    (await db.select().from(matches).where(eq(matches.id, matchId)))[0];
  const envelope = async (action: Action) => ({
    type: "match.action",
    actionId: randomUUID(),
    matchId,
    phaseId: (await view()).phaseId,
    action,
  });
  const submit = (seat: number, raw: unknown) =>
    runtime.send(roomId, {
      type: "act",
      memberId: id(seat),
      connectionVersion: version(seat),
      raw,
    });
  async function act(seat: number, action: Action) {
    const cmd = await envelope(action);
    expect(await submit(seat, cmd)).toEqual({
      ok: true,
      actionId: cmd.actionId,
    });
    return cmd;
  }
  async function next(phase: Phase) {
    const key = runtime.timer(roomId)!;
    now = key.due;
    expect(await runtime.send(roomId, { type: "tick", key })).toEqual({
      ok: true,
    });
    expect((await read()).snapshot.phase).toBe(phase);
  }
  function instance() {
    return new MatchRuntime(db, {
      clock,
      manual: true,
      onCommit: committed,
      onDeal: (_, delivery) =>
        credentials.set(delivery.personal.memberId, delivery),
      onReplaced: replaced,
      report,
    });
  }
  async function prepare(
    settings: Partial<Board> = {},
    mode: Room["mode"] = "online",
  ) {
    const board = { ...defaultBoard(settings.size ?? 6), ...settings };
    const players = Array.from({ length: board.size }, (_, i) => ({
      id: randomUUID(),
      seat: i + 1,
      name: "玩家" + (i + 1),
      ready: true,
      online: true,
    }));
    room = {
      gameId: "werewolf",
      mode,
      code: "531246",
      inviteId: randomUUID(),
      hostId: players[0].id,
      locked: false,
      allowSeats: true,
      capacity: board.size,
      phase: "lobby",
      members: players,
    };
    lobbyTokens.clear();
    for (const player of players) lobbyTokens.set(player.id, randomUUID());
    roomId = await saveLobby(db, room, board, lobbyTokens);
  }
  async function start(
    settings: Partial<Board> = {},
    mode: Room["mode"] = "online",
  ) {
    await prepare(settings, mode);
    const ack = await lobby(1, { type: "start", version: 1 });
    if (!ack.ok) throw Error(ack.code);
    matchId = ack.matchId!;
  }
  // Replace the entire connection pool. Abrupt loss skips the shutdown flush.
  async function restart(graceful: boolean, rejoin = true) {
    if (graceful) await runtime.stop();
    await db.$client.end();
    now += 48 * 60 * 60_000;
    wall += 48 * 60 * 60_000;
    db = openDatabase(url!, schema);
    runtime = instance();
    const frozen = await runtime.start();
    if (rejoin)
      for (const p of room.members)
        expect(await online(p.seat)).toMatchObject({ ok: true });
    return frozen;
  }

  beforeEach(async () => {
    schema = "tablio_test_" + randomUUID().replaceAll("-", "");
    db = openDatabase(url!, schema);
    await db.execute(sql`create schema ${sql.identifier(schema)}`);
    await migrateDatabase(db, schema);
    now = 10_000;
    wall = Date.now();
    clock = {
      now: () => now,
      wall: () => new Date(wall),
      randomBelow: (limit) => limit - 1,
      newMatchId: randomUUID,
    };
    report.mockClear();
    replaced.mockClear();
    credentials.clear();
    committed.mockClear();
    runtime = instance();
    await runtime.start();
  });
  afterEach(async () => {
    try {
      await runtime?.stop();
      await db.execute(sql`drop schema ${sql.identifier(schema)} cascade`);
    } finally {
      await db.$client.end();
    }
  });

  test("准备房会话恢复后可重新就绪，开局后不再接受准备房令牌", async () => {
    await prepare();
    const token = lobbyTokens.get(id(2))!;
    const resume = () =>
      runtime.send(roomId, {
        type: "presence",
        memberId: id(2),
        online: true,
        token,
      });
    await offline(2);
    expect(await resume()).toMatchObject({ ok: true, connectionVersion: 2 });
    expect(
      await runtime.send(roomId, {
        type: "lobby",
        memberId: id(2),
        connectionVersion: 2,
        cmd: { type: "ready", version: 1, ready: true },
      }),
    ).toEqual({ ok: true });
    expect(await lobby(1, { type: "start", version: 1 })).toMatchObject({
      ok: true,
    });
    await offline(2, 2);
    expect(await resume()).toMatchObject({ code: "INVALID_SESSION" });
    expect(await online(2)).toMatchObject({ ok: true, connectionVersion: 4 });
  });
  test("重复迁移、配置版本和并发开局仅生成一副牌", async () => {
    await migrateDatabase(db, schema);
    await prepare();
    expect(await lobby(2, { type: "start", version: 1 })).toMatchObject({
      code: "FORBIDDEN",
    });
    expect(
      await lobby(1, { type: "configure", board: defaultBoard(5), version: 1 }),
    ).toMatchObject({ code: "OCCUPIED_SEAT" });
    expect(
      await lobby(1, { type: "configure", board: defaultBoard(6), version: 1 }),
    ).toEqual({ ok: true, version: 2 });
    expect(
      await lobby(1, { type: "ready", ready: true, version: 1 }),
    ).toMatchObject({ code: "STALE_CONFIG" });
    expect(await lobby(1, { type: "start", version: 2 })).toMatchObject({
      code: "NOT_READY",
    });
    for (const p of room.members)
      await lobby(p.seat, { type: "ready", version: 2, ready: true });
    const results = await Promise.all([
      lobby(1, { type: "start", version: 2 }),
      lobby(1, { type: "start", version: 2 }),
    ]);
    expect(results).toMatchObject([
      { ok: true },
      { ok: false, code: "ALREADY_STARTED" },
    ]);
    expect(await db.select().from(matches)).toHaveLength(1);
    expect(await db.select().from(matchPlayers)).toHaveLength(6);
    expect(await db.select().from(matchEvents)).toHaveLength(1);
  });

  test("同桌开眼缓冲和操作进度跨重启保留，重播不能重新计时", async () => {
    await start({}, "local");
    await next("night");
    await next("night");
    expect(await view()).toMatchObject({
      nightStep: { kind: "open", role: "wolf" },
    });
    const phaseId = (await view()).phaseId;
    const receipt = () =>
      runtime.send(roomId, {
        type: "narrated",
        matchId,
        phaseId,
        memberId: id(1),
        connectionVersion: version(1),
      });
    expect(await receipt()).toEqual({ ok: true });
    now += 300;
    await restart(true);
    expect(await view()).toMatchObject({ phaseId, deadlineAt: now + 500 });
    expect(await receipt()).toEqual({ ok: true });
    expect(runtime.timer(roomId)?.due).toBe(now + 500);
    await next("night");
    await act(1, { kind: "attack", targetSeat: 6 });
    now += 5000;
    await restart(true);
    expect(await view(2)).toMatchObject({
      nightStep: { kind: "act", role: "wolf" },
      deadlineAt: now + 25000,
      wolfTeam: { votes: [{ seat: 1, targetSeat: 6 }] },
    });
    expect(await view(3)).not.toHaveProperty("wolfTeam");
    await act(2, { kind: "attack", targetSeat: 6 });
    expect(await view(1)).toMatchObject({
      nightStep: { kind: "close", role: "wolf" },
    });
  });

  test("预言家最后提交即进入女巫阶段，重启保留各自完成状态，旧计时任务不重复结算", async () => {
    await start({
      size: 7,
      counts: { wolf: 2, seer: 1, witch: 2, guard: 1, villager: 1 },
    });
    await next("night");
    for (const seat of [1, 2])
      await act(seat, { kind: "attack", targetSeat: null });
    await act(6, { kind: "protect", targetSeat: null });
    const nightTimer = runtime.timer(roomId)!;
    const inspect = await act(3, { kind: "inspect", targetSeat: 1 });
    expect(await view(3)).toMatchObject({
      phase: "witch",
      deadlineAt: now + 20000,
      self: { card: { inspections: [{ seat: 1, camp: "wolf" }] } },
    });
    const waiting = await view(5);
    expect(
      await submit(4, await envelope({ kind: "finishPotion" })),
    ).toMatchObject({ code: "FORBIDDEN" });
    await act(4, { kind: "skipPotion" });
    const finish = await act(4, { kind: "finishPotion" });
    expect(await view(5)).toEqual(waiting);
    await restart(false);
    expect(await view(4)).toMatchObject({
      phase: "witch",
      potion: { kind: "skipPotion" },
      potionFinished: true,
      actions: [],
    });
    expect(await view(5)).not.toHaveProperty("potionFinished");
    for (const [seat, cmd] of [
      [3, inspect],
      [4, finish],
    ] as const)
      expect(await submit(seat, cmd)).toEqual({
        ok: true,
        actionId: cmd.actionId,
      });
    await act(5, { kind: "skipPotion" });
    const witchTimer = runtime.timer(roomId)!;
    await act(5, { kind: "finishPotion" });
    expect(await view()).toMatchObject({
      phase: "speech",
      deadlineAt: now + 90000,
    });
    const speechTimer = runtime.timer(roomId);
    now = witchTimer.due;
    for (const key of [nightTimer, witchTimer])
      expect(await runtime.send(roomId, { type: "tick", key })).toMatchObject({
        code: "STALE_TIMER",
      });
    expect(runtime.timer(roomId)).toEqual(speechTimer);
    expect((await read()).snapshot.nights).toMatchObject([
      {
        inspections: [{ seat: 3, targetSeat: 1, camp: "wolf" }],
        potions: [4, 5].map((seat) => ({
          seat,
          choice: { kind: "skipPotion" },
        })),
        deaths: [],
      },
    ]);
    expect(await db.select().from(matchEvents)).toHaveLength(2);
  });

  test("夜间检查点、解药回执与过期任务跨重启，未提交的时间不扣除", async () => {
    await start();
    await next("night");
    const privateView = await view(5);
    const attack = await act(1, { kind: "attack", targetSeat: 5 });
    await act(1, { kind: "wolfChat", text: "今晚五号" });
    expect(await view(5)).toEqual(privateView);
    const inspect = await act(3, { kind: "inspect", targetSeat: 1 });
    const result = { inspections: [{ seat: 1, camp: "wolf" }] };
    expect(await view(3)).toMatchObject({
      phase: "night",
      inspection: 1,
      self: { card: result },
    });
    expect(await view(5)).toEqual(privateView);
    const stale = runtime.timer(roomId)!;
    now += 9100;
    await runtime.flush();
    now += 300;
    await restart(false);
    expect(await view(2)).toMatchObject({
      phase: "night",
      deadlineAt: now + 20900,
      wolfTeam: { votes: [{ seat: 1, targetSeat: 5 }] },
    });
    const restored = await view(3);
    expect(restored).toMatchObject({
      phase: "night",
      inspection: 1,
      self: { card: result },
    });
    expect(restored.actions).not.toContain("inspect");
    expect(await submit(3, inspect)).toEqual({
      ok: true,
      actionId: inspect.actionId,
    });
    expect(
      await submit(3, await envelope({ kind: "inspect", targetSeat: 5 })),
    ).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(await view(3)).toEqual(restored);
    expect(
      await runtime.send(roomId, { type: "tick", key: stale }),
    ).toMatchObject({ code: "STALE_TIMER" });
    expect(
      await submit(1, { ...attack, action: { kind: "attack", targetSeat: 6 } }),
    ).toMatchObject({ code: "CONFLICT" });
    expect(await runtime.view(matchId, randomUUID(), 0)).toBeNull();
    await next("witch");
    const save = await act(4, { kind: "save" });
    now += 6000;
    await restart(true);
    expect(await view(4)).toMatchObject({
      potion: { kind: "save" },
      deadlineAt: now + 14000,
    });
    await next("speech");
    expect((await view(3)).self.card).toMatchObject(result);
    expect((await read()).snapshot.nights[0].inspections).toEqual([
      { seat: 3, targetSeat: 1, camp: "wolf" },
    ]);
    expect(await submit(4, save)).toEqual({
      ok: true,
      actionId: save.actionId,
    });
    expect(await view(4)).toMatchObject({
      self: { card: { antidote: false, poison: true } },
    });
    expect(await db.select().from(receipts)).toHaveLength(4);
    expect(JSON.stringify(await read())).not.toContain("今晚五号");
    expect(JSON.stringify(await db.select().from(receipts))).not.toContain(
      "今晚五号",
    );
    expect(
      await db.select().from(matchEvents).orderBy(matchEvents.seq),
    ).toMatchObject([
      { seq: 1 },
      { seq: 2, event: { type: "dawn", deaths: [] } },
    ]);
  });

  test("旧六人房和夜间快照保留人数判定，缺少双药开关时按单药规则恢复", async () => {
    await prepare({ victory: "parity" });
    const [legacy] = await db
      .update(rooms)
      .set({ config: sql`${rooms.config} - 'witchDoublePotion'` })
      .where(eq(rooms.id, roomId))
      .returning();
    const roster = await db
      .select()
      .from(members)
      .where(eq(members.roomId, roomId));
    const legacyRules = { victory: "parity", witchDoublePotion: false };
    expect(publicLobby(legacy, roster).board).toMatchObject(legacyRules);
    const started = await lobby(1, { type: "start", version: 1 });
    if (!started.ok) throw Error(started.code);
    matchId = started.matchId!;
    expect((await read()).snapshot.board).toMatchObject(legacyRules);
    await next("night");
    await act(1, { kind: "attack", targetSeat: 5 });
    await next("witch");
    await db
      .update(matches)
      .set({
        snapshot: sql`${matches.snapshot} #- '{board,witchDoublePotion}'`,
      })
      .where(eq(matches.id, matchId));
    await restart(false);
    expect((await read()).snapshot.board).toMatchObject(legacyRules);
    const witch = await view(4);
    expect(witch.actions).toEqual(expect.arrayContaining(["save", "poison"]));
    expect(witch.actions).not.toContain("saveAndPoison");
    expect(
      await submit(4, await envelope({ kind: "saveAndPoison", targetSeat: 1 })),
    ).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  test("双药改选与重试跨重启，夜末只结算最后一次选择", async () => {
    await start();
    await next("night");
    await act(1, { kind: "attack", targetSeat: 5 });
    await next("witch");
    const before = await view(5);
    const both = { kind: "saveAndPoison", targetSeat: 1 } as const;
    let saved = await act(4, both);
    for (const single of [
      { kind: "save" },
      { kind: "poison", targetSeat: 2 },
      { kind: "skipPotion" },
    ] as const) {
      await act(4, single);
      expect(await submit(4, saved)).toEqual({
        ok: true,
        actionId: saved.actionId,
      });
      expect((await read()).snapshot.night.potions[4]).toEqual(single);
      saved = await act(4, both);
    }
    expect(await view(5)).toEqual(before);
    await restart(false);
    expect(await view(4)).toMatchObject({
      phase: "witch",
      board: { witchDoublePotion: true },
      attackTarget: 5,
      potion: both,
      self: { card: { antidote: true, poison: true } },
    });
    expect(await view(5)).not.toHaveProperty("potion");
    expect(await submit(4, saved)).toEqual({
      ok: true,
      actionId: saved.actionId,
    });
    expect(
      await submit(4, { ...saved, action: { ...both, targetSeat: 2 } }),
    ).toMatchObject({ code: "CONFLICT" });
    await next("lastWords");
    expect(await view(4)).toMatchObject({
      self: { card: { antidote: false, poison: false } },
      alive: [2, 3, 4, 5, 6],
      history: [{ type: "dawn", deaths: [1] }],
    });
    expect((await read()).snapshot.nights).toMatchObject([
      {
        targetSeat: 5,
        potions: [{ seat: 4, choice: both }],
        deaths: [{ seat: 1, causes: ["poison"] }],
      },
    ]);
    expect(JSON.stringify(await db.select().from(matchEvents))).not.toContain(
      both.kind,
    );
  });

  test("空查验不落库，重启仍能查验，超时不代选且次夜仍可查验", async () => {
    await start({ speechMode: "free" });
    await next("night");
    const cmd = await envelope({ kind: "inspect", targetSeat: 5 });
    for (const action of [
      { kind: "inspect" },
      { kind: "inspect", targetSeat: null },
    ]) {
      expect(await submit(3, { ...cmd, action })).toMatchObject({
        ok: false,
        code: "INVALID_ACTION",
      });
    }
    expect(await db.select().from(receipts)).toHaveLength(0);
    expect((await read()).snapshot.night.inspections).toEqual({});
    await restart(true);
    const restored = await view(3);
    expect(restored).toMatchObject({
      phase: "night",
      inspection: null,
      self: { card: { inspections: [] } },
    });
    expect(restored.actions).toContain("inspect");
    await next("witch");
    await next("discussion");
    expect((await read()).snapshot.nights[0].inspections).toEqual([]);
    await next("vote");
    await next("dusk");
    await next("night");
    expect((await view(3)).actions).toContain("inspect");
    await act(3, { kind: "inspect", targetSeat: 5 });
    expect((await view(3)).self.card).toMatchObject({
      inspections: [{ seat: 5, camp: "good" }],
    });
  });

  test("S04 改票保留最后选择和剩余 12 秒，重复到期任务只放逐一次", async () => {
    await start({ speechMode: "free" });
    await next("night");
    await next("witch");
    await next("discussion");
    await next("vote");
    await act(1, { kind: "vote", targetSeat: 4 });
    await act(1, { kind: "vote", targetSeat: 3 });
    now += 18000;
    await restart(true);
    expect(await view()).toMatchObject({
      phase: "vote",
      vote: 3,
      deadlineAt: now + 12000,
    });
    expect(await view(4)).not.toHaveProperty("vote");
    const key = runtime.timer(roomId)!;
    now = key.due;
    const run = () => runtime.send(roomId, { type: "tick", key });
    expect(await Promise.all([run(), run()])).toEqual([
      { ok: true },
      { ok: false, code: "STALE_TIMER" },
    ]);
    expect(await view()).toMatchObject({ phase: "lastWords", speaker: 3 });
    await next("dusk");
    expect(await view()).toMatchObject({ day: 1, deadlineAt: now + 20000 });
    now += 7000;
    expect(await pause(true)).toEqual({ ok: true });
    await restart(true);
    expect(await view()).toMatchObject({
      phase: "dusk",
      paused: true,
      remainingMs: 13000,
    });
    expect(await pause(false)).toEqual({ ok: true });
    expect(await view()).toMatchObject({ deadlineAt: now + 13000 });
    await next("night");
    expect(await view()).toMatchObject({ day: 2 });
    expect(
      (await read()).snapshot.history.filter((e) => e.type === "ballot"),
    ).toHaveLength(1);
  });

  const failWrite = (table: string) =>
    db.execute(
      sql`alter table ${sql.identifier(table)} add constraint reject_write check(false) not valid`,
    );
  const allowWrite = (table: string) =>
    db.execute(
      sql`alter table ${sql.identifier(table)} drop constraint reject_write`,
    );
  test("同一出口的 18 名玩家可依次换机，连续错误会限流，过期后恢复", async () => {
    await start({ size: 18 });
    const claim = (secret: string) =>
      runtime.recover(room.code, secret, "same-wifi");
    for (const { personal } of credentials.values()) {
      expect(await claim(personal.code)).toMatchObject({
        ok: true,
        personal: { memberId: personal.memberId },
      });
    }
    const expired = credentials.get(id(1))!.personal.code;
    for (let i = 0; i < 10; i++)
      expect(await claim(expired)).toMatchObject({ code: "INVALID_RECOVERY" });
    expect(await claim(expired)).toMatchObject({ code: "RATE_LIMIT" });
    now += 60000;
    expect(await claim(expired)).toMatchObject({ code: "INVALID_RECOVERY" });
  });
  test("S06 只交付本人凭证，换机事务回滚、并发争抢与旧端撤销", async () => {
    await start();
    const before = await view();
    const old = credentials.get(id(1))!;
    const original = old.personal.code;
    expect(credentials.size).toBe(6);
    expect(
      new Set([...credentials.values()].map((c) => c.personal.code)).size,
    ).toBe(6);
    const stored = JSON.stringify([
      await read(),
      await db.select().from(members),
      await db.select().from(matchPlayers),
      await db.select().from(matchEvents),
      before,
      committed.mock.calls,
    ]);
    for (const { personal, token } of credentials.values()) {
      expect(stored).not.toContain(personal.code);
      expect(stored).not.toContain(token);
    }
    const claim = (code: string) => runtime.recover(room.code, code, "phone");
    expect(await claim(room.inviteId)).toMatchObject({
      code: "INVALID_RECOVERY",
    });
    const renew = () =>
      runtime.send(roomId, {
        type: "regenerate",
        memberId: id(1),
        matchId,
        connectionVersion: 0,
      });
    const generated = await renew();
    if (!generated.ok || !generated.personal) throw Error();
    expect(generated.personal).toMatchObject({ version: 2, memberId: id(1) });
    expect(await claim(original)).toMatchObject({ code: "INVALID_RECOVERY" });
    const fresh = generated.personal.code;
    await failWrite("members");
    await expect(claim(fresh)).rejects.toThrow();
    expect(replaced).not.toHaveBeenCalled();
    await allowWrite("members");
    const results = await Promise.all([
      claim(fresh.toLowerCase()),
      claim(fresh),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(replaced).toHaveBeenCalledExactlyOnceWith(roomId, id(1), 1);
    const winner = results.find((r) => r.ok);
    if (!winner?.personal || !winner.token) throw Error();
    expect(winner.personal.version).toBe(3);
    expect(winner.personal.code).not.toBe(fresh);
    expect(winner.token).not.toBe(old.token);
    expect(await view()).toBeNull();
    expect(await runtime.view(matchId, id(1), 1)).toEqual(before);
    expect(await offline(1)).toMatchObject({ code: "STALE_CONNECTION" });
    expect(await pause(true)).toMatchObject({ code: "STALE_CONNECTION" });
    expect(await submit(1, {})).toMatchObject({ code: "STALE_CONNECTION" });
    expect(await renew()).toMatchObject({ code: "INVALID_RECOVERY" });
    await offline(1, 1);
    expect(await online(1)).toMatchObject({ code: "INVALID_SESSION" });
    expect(
      await runtime.send(roomId, {
        type: "presence",
        memberId: id(1),
        online: true,
        token: winner.token,
      }),
    ).toMatchObject({ ok: true, recoveryVersion: 3, connectionVersion: 3 });
    expect(await claim(fresh)).toMatchObject({ code: "INVALID_RECOVERY" });
  });

  test("重启后可用同局恢复码接回原座，暂停、底牌和其他人的码保持不变", async () => {
    await start();
    await pause(true);
    const before = await view(2);
    const saved = credentials.get(id(2))!;
    await restart(true, false);
    const reply = await runtime.recover(
      room.code,
      saved.personal.code,
      "new device",
    );
    if (!reply.ok || !reply.connectionVersion) throw Error();
    expect(
      await runtime.view(matchId, id(2), reply.connectionVersion),
    ).toMatchObject({
      paused: true,
      self: before.self,
      remainingMs: before.remainingMs,
    });
    expect((await read()).emptyDeadline).toBeNull();
    expect(await online(1)).toMatchObject({ ok: true, recoveryVersion: 1 });
    expect(
      await runtime.recover(
        room.code,
        credentials.get(id(1))!.personal.code,
        "tablet",
      ),
    ).toMatchObject({ ok: true });
  });
  test("S03 分别让各表写入失败，失败不发布，重试只自爆一次", async () => {
    await prepare({ speechMode: "free" });
    for (const table of ["matches", "match_players", "match_events", "rooms"]) {
      await failWrite(table);
      await expect(lobby(1, { type: "start", version: 1 })).rejects.toThrow();
      expect(await db.select().from(matches)).toHaveLength(0);
      expect(await db.select().from(matchPlayers)).toHaveLength(0);
      expect(await db.select().from(matchEvents)).toHaveLength(0);
      expect(runtime.timer(roomId)).toBeNull();
      expect(committed).not.toHaveBeenCalled();
      expect(credentials.size).toBe(0);
      await allowWrite(table);
    }
    const started = await lobby(1, { type: "start", version: 1 });
    if (!started.ok) throw Error(started.code);
    matchId = started.matchId!;
    await next("night");
    await next("witch");
    await next("discussion");
    const before = await read(),
      timer = runtime.timer(roomId);
    const explosion = await envelope({ kind: "explode" });
    committed.mockClear();
    for (const table of [
      "action_receipts",
      "rooms",
      "matches",
      "match_events",
    ]) {
      await failWrite(table);
      await expect(submit(1, explosion)).rejects.toThrow();
      expect(await read()).toStrictEqual(before);
      expect(await db.select().from(receipts)).toHaveLength(0);
      expect(await db.select().from(matchEvents)).toHaveLength(2);
      expect(runtime.timer(roomId)).toEqual(timer);
      expect(committed).not.toHaveBeenCalled();
      await allowWrite(table);
    }
    const results = await Promise.all([
      submit(1, explosion),
      submit(1, explosion),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(results[0]).toMatchObject({ ok: true });
    expect(committed).toHaveBeenCalledTimes(1);
    expect(await db.select().from(receipts)).toHaveLength(1);
    expect(await db.select().from(matchEvents)).toHaveLength(3);
    expect((await read()).snapshot.day).toBe(2);
  });
  test("到期任务写入失败后补结算，旧检查点不能覆盖新阶段", async () => {
    await start();
    await next("night");
    await act(1, { kind: "attack", targetSeat: 6 });
    await next("witch");
    await act(4, { kind: "save" });
    const key = runtime.timer(roomId)!;
    now = key.due;
    const late = await envelope({ kind: "poison", targetSeat: 1 });
    await failWrite("match_events");
    await expect(runtime.send(roomId, { type: "tick", key })).rejects.toThrow();
    expect((await read()).snapshot.players[3].card).toMatchObject({
      antidote: true,
    });
    expect(runtime.timer(roomId)).toEqual(key);
    await allowWrite("match_events");
    expect(await submit(4, late)).toMatchObject({ code: "STALE_PHASE" });
    expect(await view(4)).toMatchObject({
      phase: "speech",
      self: { card: { antidote: false, poison: true } },
    });
    await checkpoint(db, [key], now + 50000);
    expect((await read()).checkpoint).toBe(now);
    expect((await read()).snapshot.nights).toHaveLength(1);
  });
  test("S05 暂停跨重启，60 秒房主保留期仅扣除服务运行时间", async () => {
    await start();
    await next("night");
    const prior = runtime.timer(roomId)!;
    now += 7300;
    expect(await pause(true, 2)).toMatchObject({ code: "FORBIDDEN" });
    await pause(true);
    expect(runtime.timer(roomId)).toBeNull();
    expect(
      await submit(1, await envelope({ kind: "attack", targetSeat: 3 })),
    ).toMatchObject({ code: "PAUSED" });
    await offline(1);
    now += 23000;
    await restart(true, false);
    expect((await db.select().from(members)).every((p) => !p.online)).toBe(
      true,
    );
    await online(4);
    await online(2);
    const key = runtime.timer(roomId)!;
    expect(key).toMatchObject({ kind: "host", due: now + HOST_MS - 23000 });
    expect(await view(2)).toMatchObject({
      hostId: id(1),
      paused: true,
      deadlineAt: null,
      remainingMs: 22700,
      actions: [],
    });
    now = key.due;
    await runtime.send(roomId, { type: "tick", key });
    expect(await view(2)).toMatchObject({
      hostId: id(2),
      paused: true,
      remainingMs: 22700,
    });
    await online(1);
    expect(await offline(1, 0)).toMatchObject({ code: "STALE_CONNECTION" });
    expect(await pause(false, 1)).toMatchObject({ code: "FORBIDDEN" });
    await pause(false, 2);
    expect(await view()).toMatchObject({
      phase: "night",
      deadlineAt: now + 22700,
    });
    expect(
      await runtime.send(roomId, { type: "tick", key: prior }),
    ).toMatchObject({ code: "STALE_TIMER" });
  });
  test("S08 全员离线 29 分钟后重启，1 分钟后中止，无复盘", async () => {
    await start();
    await pause(true);
    for (let i = 1; i <= 6; i++) await offline(i);
    now += EMPTY_MS - 60000;
    await restart(true, false);
    const key = runtime.timer(roomId)!;
    expect(key).toMatchObject({ kind: "empty", due: now + 60000 });
    now = key.due;
    expect(await runtime.send(roomId, { type: "tick", key })).toEqual({
      ok: true,
    });
    expect(await runtime.view(matchId, id(1), version(1))).toBeNull();
    expect(await db.select().from(matchPlayers)).toHaveLength(0);
    expect(await db.select().from(matchEvents)).toHaveLength(0);
    expect((await db.select().from(rooms))[0].status).toBe("closed");
  });

  test("S04 链式开枪中途重启，不重复开枪或泄露下一位枪手", async () => {
    await start({
      size: 9,
      sheriff: false,
      counts: { wolf: 1, wolfKing: 1, hunter: 2, witch: 1, villager: 4 },
    });
    await next("night");
    expect((await view(4)).self.card.role).toBe("hunter");
    await act(1, { kind: "attack", targetSeat: 4 });
    await next("witch");
    await next("shot");
    const first = await act(4, { kind: "shoot", targetSeat: 2 });
    now += 4600;
    await runtime.flush();
    await restart(false);
    expect(await view(2)).toMatchObject({
      phase: "shot",
      actions: ["shoot"],
      deadlineAt: now + 15400,
    });
    expect(await view(6)).toMatchObject({ phase: "resolution", actions: [] });
    expect(await submit(4, first)).toEqual({
      ok: true,
      actionId: first.actionId,
    });
    await act(2, { kind: "shoot", targetSeat: 5 });
    await act(5, { kind: "shoot", targetSeat: null });
    expect(
      (await read()).snapshot.history.filter((e) => e.type === "shot"),
    ).toHaveLength(2);
  });
  test("警选被自爆打断后恢复原候选人，第二夜猎人结算后才续选", async () => {
    await start({ size: 12 });
    await next("night");
    await next("witch");
    await next("nomination");
    for (const seat of [5, 6, 7, 8])
      await act(seat, { kind: "nominate", running: true });
    await next("campaign");
    expect(await view()).toMatchObject({ speaker: 8 });
    await act(1, { kind: "explode" });
    await restart(false);
    expect(await view(2)).toMatchObject({
      phase: "night",
      day: 2,
      election: { interrupted: true },
    });
    await act(2, { kind: "attack", targetSeat: 7 });
    await next("witch");
    await next("shot");
    await act(7, { kind: "shoot", targetSeat: 2 });
    expect(await view(4)).toMatchObject({
      phase: "campaign",
      speaker: 6,
      choices: [5, 6, 8],
    });
    await act(3, { kind: "explode" });
    expect(await view(4)).toMatchObject({
      phase: "night",
      day: 3,
      sheriff: null,
    });
  });
  test("不兼容的快照只冻结并报告，不重新发牌", async () => {
    await start();
    const original = await read();
    await db
      .update(matches)
      .set({ schemaVersion: 999 })
      .where(eq(matches.id, matchId));
    expect(await restart(false, false)).toEqual([roomId]);
    expect(report).toHaveBeenCalledOnce();
    expect(runtime.timer(roomId)).toBeNull();
    expect((await db.select().from(members)).every((p) => !p.online)).toBe(
      true,
    );
    expect(await runtime.view(matchId, id(1), version(1))).toBeNull();
    expect((await read()).snapshot).toEqual(original.snapshot);
  });
  test("复盘只允许当局成员访问，第 7 天到期，清理旧局不影响新局", async () => {
    await start({ drawAfterCycles: 1, speechMode: "free" });
    const first = matchId;
    await next("night");
    await next("witch");
    await next("discussion");
    await next("vote");
    await next("result");
    expect(await view()).toMatchObject({ phase: "result" });
    const oldCode = credentials.get(id(1))!.personal.code;
    expect(
      (await db.select().from(matchPlayers)).every(
        (p) => p.recoveryDigest === null,
      ),
    ).toBe(true);
    expect(await runtime.recover(room.code, oldCode, "phone")).toMatchObject({
      code: "INVALID_RECOVERY",
    });
    expect(await runtime.view(first, randomUUID(), 0)).toBeNull();
    expect(await lobby(1, { type: "rematch", matchId })).toEqual({
      ok: true,
      version: 2,
    });
    for (const p of room.members)
      await lobby(p.seat, { type: "ready", version: 2, ready: true });
    const ack = await lobby(1, { type: "start", version: 2 });
    if (!ack.ok) throw Error(ack.code);
    matchId = ack.matchId!;
    expect(matchId).not.toBe(first);
    expect(await runtime.recover(room.code, oldCode, "phone")).toMatchObject({
      code: "INVALID_RECOVERY",
    });
    wall += RETENTION_MS - 1;
    await cleanExpired(db, clock.wall());
    expect(await runtime.view(first, id(3), version(3))).toMatchObject({
      phase: "result",
    });
    wall++;
    expect(await runtime.view(first, id(3), version(3))).toBeNull();
    await cleanExpired(db, clock.wall());
    expect(await db.select().from(matches)).toHaveLength(1);
    expect(
      await db.select().from(matchEvents).where(eq(matchEvents.matchId, first)),
    ).toHaveLength(0);
    expect(await view()).toMatchObject({ phase: "deal", matchId });
  });

  test("离线发言等待 10 秒，重连不重置发言，暂停与重启保留剩余等待时间", async () => {
    await start();
    await next("night");
    await next("witch");
    await next("speech");
    const who = (await read()).snapshot.speech.order[0];
    expect(who).toBe(6);
    const original = runtime.timer(roomId)!;
    await offline(who);
    expect(runtime.timer(roomId)).toMatchObject({
      kind: "speaker",
      due: now + 10000,
    });
    now += 3000;
    const connection = await online(who);
    if (!connection.ok) throw Error(connection.code);
    expect(runtime.timer(roomId)).toMatchObject({
      kind: "game",
      due: original.due,
    });
    await offline(who, connection.connectionVersion);
    now += 4000;
    await pause(true);
    await restart(true, false);
    await online(1);
    await online(5);
    now += 9000;
    await pause(false);
    expect(runtime.timer(roomId)).toMatchObject({
      kind: "speaker",
      due: now + 6000,
    });
    await next("speech");
    expect(await view(1)).toMatchObject({ speaker: 5 });
  });
  test("中止投票锁定存活名单，投票超时后恢复原倒计时，冷却两分钟", async () => {
    await start();
    const initiate = () =>
      runtime.send(roomId, {
        type: "abort",
        memberId: id(1),
        matchId,
        connectionVersion: version(1),
      });
    const previous = runtime.timer(roomId)!.due;
    now += 5000;
    expect(await initiate()).toEqual({ ok: true });
    const poll = (await view()).poll!;
    expect(poll).toMatchObject({ required: 4, deadline: now + 30000 });
    expect(await pause(false)).toMatchObject({ code: "POLL_ACTIVE" });
    expect((await view(4)).actions).toEqual([]);
    const ballot = {
      type: "ballot" as const,
      memberId: id(1),
      matchId,
      pollId: poll.id,
      agree: true,
      connectionVersion: 0,
    };
    expect(await runtime.send(roomId, ballot)).toEqual({ ok: true });
    expect(
      await runtime.send(roomId, { ...ballot, agree: false }),
    ).toMatchObject({ code: "ALREADY_VOTED" });
    expect((await view(2)).poll?.vote).toBeUndefined();
    const key = runtime.timer(roomId)!;
    expect(key.kind).toBe("poll");
    now = key.due;
    expect(await runtime.send(roomId, ballot)).toMatchObject({
      code: "STALE_POLL",
    });
    expect(await view()).toMatchObject({
      paused: false,
      deadlineAt: previous + 30000,
      cooldownUntil: now + 120000,
    });
    expect(await initiate()).toMatchObject({ code: "COOLDOWN" });
    await pause(true);
    now += 120000;
    expect(await initiate()).toEqual({ ok: true });
    now += 10000;
    await restart(true);
    const restored = runtime.timer(roomId)!;
    expect(restored).toMatchObject({ kind: "poll", due: now + 20000 });
    now = restored.due;
    await runtime.send(roomId, { type: "tick", key: restored });
    expect(await view()).toMatchObject({ paused: true, remainingMs: 25000 });
    expect((await view()).poll).toBeUndefined();
  });
  test("真实时钟恢复后定时推进，心跳检查点自动更新", async () => {
    await start();
    now += 29750;
    await runtime.stop();
    runtime = new MatchRuntime(db);
    await runtime.start();
    await vi.waitFor(
      async () => expect((await read()).snapshot.phase).toBe("night"),
      { timeout: 3000 },
    );
    const first = await read();
    await vi.waitFor(
      async () =>
        expect((await read()).checkpoint).toBeGreaterThan(first.checkpoint),
      { timeout: 3000 },
    );
    expect((await read()).revision).toBe(first.revision);
  });

  test("第 29 分钟重连取消全员离线任务，旧计时器不能中止已恢复的房间", async () => {
    await start();
    await pause(true);
    for (const p of room.members) await offline(p.seat);
    const old = runtime.timer(roomId)!;
    now += EMPTY_MS - 60000;
    await online(4);
    expect(await view(4)).toMatchObject({ paused: true, hostId: id(4) });
    now = old.due;
    expect(
      await runtime.send(roomId, { type: "tick", key: old }),
    ).toMatchObject({ code: "STALE_TIMER" });
    expect(runtime.timer(roomId)).toBeNull();
    expect(await pause(false, 4)).toEqual({ ok: true });
    expect(await view(4)).toMatchObject({ phase: "deal", paused: false });
  });
  test("截止前已入队的选票有效，旧计时任务只重排不重复通知", async () => {
    await start({ speechMode: "free" });
    await next("night");
    await next("witch");
    await next("discussion");
    await next("vote");
    const key = runtime.timer(roomId)!;
    const vote = await envelope({ kind: "vote", targetSeat: 1 });
    committed.mockClear();
    now = key.due - 1;
    const early = submit(2, vote);
    now = key.due;
    const expired = runtime.send(roomId, { type: "tick", key });
    expect(await early).toMatchObject({ ok: true });
    expect(await expired).toMatchObject({ code: "STALE_TIMER" });
    expect(committed).toHaveBeenCalledTimes(1);
    await next("lastWords");
    expect(await view(2)).toMatchObject({ speaker: 1 });
  });
});
