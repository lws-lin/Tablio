import { randomUUID } from "node:crypto";
import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { sql } from "drizzle-orm";
import { player } from "@tablio/testkit";
import { defaultBoard } from "@tablio/werewolf";
import type { Action, ActionEnvelope } from "@tablio/contracts/werewolf";
import { createApp } from "../app";
import { openDatabase, migrateDatabase, type Database } from "./database";
import { matches, matchEvents, matchPlayers } from "./schema";

const dbUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!dbUrl)("正式房 Socket.IO", () => {
  let db: Database,
    app: ReturnType<typeof createApp>,
    schema: string,
    url: string;
  const peers: ReturnType<typeof player>[] = [];
  const connect = () => {
    const p = player(url);
    peers.push(p);
    return p;
  };
  async function boot() {
    app = createApp(500, undefined, db);
    url = await app.listen({ port: 0, host: "127.0.0.1" });
  }
  beforeEach(async () => {
    schema = "formal_" + randomUUID().replaceAll("-", "");
    db = openDatabase(dbUrl!, schema);
    await db.execute(sql`create schema ${sql.identifier(schema)}`);
    await migrateDatabase(db, schema);
    await boot();
  });
  afterEach(async () => {
    peers.splice(0).forEach((p) => p.close());
    await app.close();
    await db.execute(sql`drop schema ${sql.identifier(schema)} cascade`);
    await db.$client.end();
  });
  async function table() {
    const a = connect();
    await a.send({ type: "create", name: "甲" });
    await expect.poll(() => a.room()).toBeTruthy();
    const { code } = a.room()!;
    for (let i = 2; i <= 6; i++)
      expect(
        (await connect().send({ type: "join", code, name: "玩家" + i })).ok,
      ).toBe(true);
    return a;
  }
  async function deal(version = 1) {
    const group = peers.slice(0, 6);
    for (const p of group)
      expect(await p.send({ type: "ready", ready: true, version })).toEqual({
        ok: true,
      });
    expect(await group[0].send({ type: "start", version })).toEqual({
      ok: true,
    });
    await expect
      .poll(() => group.every((p) => p.view()?.phase === "deal"))
      .toBe(true);
    return group[0].view()!.matchId;
  }
  test("线下模式清空准备，指定播报人跟随成员，不泄露夜间在线状态", async () => {
    const a = await table();
    const b = peers[1];
    await expect.poll(() => a.room()?.members.length).toBe(6);
    const { hostId, members, mode } = a.room()!;
    expect(mode).toBe("online");
    const assign = { type: "narrator" as const, id: members[1].id };
    expect((await a.send(assign)).ok).toBe(false);
    await b.send({ type: "ready", ready: true, version: 1 });
    expect((await b.send({ type: "settings", mode: "local" })).ok).toBe(false);
    expect((await a.send({ type: "settings", mode: "local" })).ok).toBe(true);
    await expect.poll(() => a.room()?.narratorId).toBe(hostId);
    expect(a.room()?.members.some((m) => m.ready)).toBe(false);
    expect((await b.send(assign)).ok).toBe(false);
    expect((await a.send(assign)).ok).toBe(true);
    const matchId = await deal(2);
    expect(b.view()?.narratorId).toBe(assign.id);
    expect(peers[2].view()?.narratorId).toBeUndefined();
    expect((await b.send({ ...assign, matchId, id: hostId })).ok).toBe(false);
    expect((await a.send({ ...assign, matchId, id: members[2].id })).ok).toBe(
      false,
    );
    expect((await a.send({ type: "settings", mode: "online" })).ok).toBe(false);
    expect((await a.send({ type: "narrator", id: hostId, matchId })).ok).toBe(
      true,
    );
    await expect.poll(() => a.view()?.narratorId).toBe(hostId);
    await expect.poll(() => b.view()?.narratorId).toBeUndefined();
    for (const p of peers) await p.send(act(p, { kind: "confirm" }));
    await expect
      .poll(() => a.view())
      .toMatchObject({ nightStep: { kind: "sleep" } });
    const { phaseId, deadlineAt } = a.view()!;
    const receipt = { type: "match.narrated" as const, matchId, phaseId };
    expect((await b.send(receipt)).ok).toBe(false);
    expect((await a.send({ ...receipt, phaseId: phaseId - 1 })).ok).toBe(false);
    expect(
      (await a.send({ type: "match.pause", matchId, paused: true })).ok,
    ).toBe(true);
    expect((await a.send(receipt)).ok).toBe(false);
    expect(
      (await a.send({ type: "match.pause", matchId, paused: false })).ok,
    ).toBe(true);
    expect((await a.send(receipt)).ok).toBe(true);
    await expect
      .poll(() => b.view()?.deadlineAt ?? Infinity)
      .toBeLessThan(deadlineAt!);
    await expect
      .poll(() => b.view(), { timeout: 3500 })
      .toMatchObject({ nightStep: { kind: "open", role: "wolf" } });
    expect((await a.send(receipt)).ok).toBe(false);
  });
  test("播报成员退出后由房主接手，切回线上不再指定设备", async () => {
    const a = connect(),
      b = connect();
    await a.send({ type: "create", name: "甲", mode: "local" });
    await expect.poll(() => a.room()?.mode).toBe("local");
    await b.send({ type: "join", name: "乙", code: a.room()!.code });
    await expect.poll(() => a.room()?.members.length).toBe(2);
    const id = a.room()!.members[1].id;
    await a.send({ type: "narrator", id });
    await expect.poll(() => a.room()?.narratorId).toBe(id);
    await b.send({ type: "seat", seat: 4 });
    await expect.poll(() => a.room()?.members[1].seat).toBe(4);
    expect(a.room()?.narratorId).toBe(id);
    await b.send({ type: "leave" });
    await expect.poll(() => a.room()?.narratorId).toBe(a.room()!.hostId);
    await a.send({ type: "settings", mode: "online" });
    await expect.poll(() => a.room()?.mode).toBe("online");
    expect(a.room()?.narratorId).toBeUndefined();
  });
  test("发牌消息丢失后用预留会话找回同一身份，不能使用准备房旧令牌", async () => {
    const a = connect();
    const created = await a.send({ type: "create", name: "房主" });
    if (!created.ok || !created.session?.standbyToken) throw Error();
    await expect.poll(() => a.room()).toBeTruthy();
    const { token, standbyToken } = created.session;
    const { code } = a.room()!;
    for (let i = 1; i < 6; i++)
      await connect().send({ type: "join", name: "同桌" + i, code });
    const phone = connect();
    expect((await phone.send({ type: "resume", token: standbyToken })).ok).toBe(
      false,
    );
    await deal();
    const original = a.view()!;
    await a.send({ type: "leave" });
    expect((await phone.send({ type: "resume", token })).ok).toBe(false);
    expect((await phone.send({ type: "resume", token: standbyToken })).ok).toBe(
      true,
    );
    await expect.poll(() => phone.view()?.self).toEqual(original.self);
    expect(
      (await phone.send({ type: "regenerate", matchId: original.matchId })).ok,
    ).toBe(true);
    await expect.poll(() => phone.codes.length).toBe(1);
    expect(phone.codes[0].code).not.toBe(a.codes[0].code);
  });
  test("正式准备房锁定、换座、转让、踢人、邀请与离线回收", async () => {
    const a = connect(),
      b = connect(),
      c = connect();
    await a.send({ type: "create", name: "甲" });
    await expect.poll(() => a.room()).toBeTruthy();
    const invite = {
      type: "invite" as const,
      name: "甲",
      inviteId: a.room()!.inviteId,
    };
    await a.send({ type: "settings", locked: true });
    expect((await b.send(invite)).ok).toBe(false);
    await a.send({ type: "settings", locked: false });
    const result = await b.send(invite);
    if (!result.ok || !result.session) throw Error();
    await b.send({ type: "seat", seat: 5 });
    await expect.poll(() => a.room()?.members.at(-1)?.seat).toBe(5);
    await a.send({ type: "transfer", id: result.session.id });
    await b.send({ type: "kick", id: a.room()!.members[0].id });
    await expect.poll(() => a.removed.length).toBe(1);
    await c.send(invite);
    b.close();
    await expect.poll(() => c.room()?.members.length).toBe(1);
    expect(c.room()?.hostId).toBe(c.room()?.members[0].id);
    await c.send({ type: "close" });
    expect((await a.send(invite)).ok).toBe(false);
  });
  function act(p: ReturnType<typeof player>, action: Action): ActionEnvelope {
    const { matchId, phaseId } = p.view()!;
    return {
      type: "match.action",
      actionId: randomUUID(),
      matchId,
      phaseId,
      action,
    };
  }
  test("准备绑定配置版本，加入、换座和管理权限在开局时锁定", async () => {
    const host = await table(),
      b = peers[1];
    expect(
      (await b.send({ type: "configure", version: 1, board: defaultBoard(9) }))
        .ok,
    ).toBe(false);
    expect(
      await host.send({
        type: "configure",
        version: 1,
        board: defaultBoard(5),
      }),
    ).toMatchObject({ code: "OCCUPIED_SEAT" });
    await b.send({ type: "ready", ready: true, version: 1 });
    await host.send({ type: "configure", version: 1, board: defaultBoard(6) });
    await expect.poll(() => b.room()?.configVersion).toBe(2);
    expect(b.room()?.members.some((m) => m.ready)).toBe(false);
    expect(
      await b.send({ type: "ready", ready: true, version: 1 }),
    ).toMatchObject({ code: "STALE_CONFIG" });
    await deal(2);
    for (const type of ["close", "reset", "settings"] as const)
      expect((await host.send({ type })).ok).toBe(false);
    expect(
      (await host.send({ type: "kick", id: host.room()!.members[1].id })).ok,
    ).toBe(false);
    expect(
      (
        await connect().send({
          type: "invite",
          name: "新人",
          inviteId: host.room()!.inviteId,
        })
      ).ok,
    ).toBe(false);
    const seat = b.view()!.self.seat;
    expect(await b.send({ type: "leave" })).toEqual({ ok: true, parked: true });
    const next = connect();
    expect((await next.send({ type: "resume", token: b.token() })).ok).toBe(
      true,
    );
    await expect.poll(() => next.view()?.self.seat).toBe(seat);
  });
  test("夜间投影隔离、去重、旧端撤销与停服恢复", async () => {
    const host = await table();
    const matchId = await deal();
    const group = [...peers];
    const [wolf, mate] = group.filter(
      (p) => p.view()!.self.card.role === "wolf",
    );
    const town = group.find((p) => p.view()!.self.card.role === "villager")!;
    expect(group.every((p) => p.codes.length === 1)).toBe(true);
    for (const p of group) await p.send(act(p, { kind: "confirm" }));
    await expect
      .poll(() => group.every((p) => p.view()?.phase === "night"))
      .toBe(true);
    const total = town.views.length,
      snapshots = town.snapshots.length;
    const chat = act(wolf, { kind: "wolfChat", text: "暗号" });
    const forged = { ...chat, memberId: mate.room()!.members[0].id };
    expect((await wolf.send(forged)).ok).toBe(false);
    expect(await wolf.send(chat)).toEqual({
      ok: true,
      actionId: chat.actionId,
    });
    expect(await wolf.send(chat)).toEqual({
      ok: true,
      actionId: chat.actionId,
    });
    expect(
      await wolf.send({ ...chat, action: { kind: "wolfChat", text: "改写" } }),
    ).toMatchObject({ code: "CONFLICT" });
    expect((await town.send(chat)).ok).toBe(false);
    await wolf.send(
      act(wolf, { kind: "attack", targetSeat: town.view()!.self.seat }),
    );
    await expect
      .poll(() => mate.view())
      .toMatchObject({
        wolfTeam: {
          chat: [{ seat: wolf.view()!.self.seat, text: "暗号" }],
          votes: [
            {
              seat: wolf.view()!.self.seat,
              targetSeat: town.view()!.self.seat,
            },
          ],
        },
      });
    const phone = connect(),
      oldToken = wolf.token();
    const recover = {
      type: "recover" as const,
      code: host.room()!.code,
      recoveryCode: wolf.codes[0].code,
    };
    const result = await phone.send(recover);
    if (!result.ok || !result.session) throw Error();
    await expect.poll(() => phone.view()?.self).toEqual(wolf.view()!.self);
    expect(wolf.removed).toHaveLength(1);
    expect(
      (await wolf.send(act(wolf, { kind: "wolfChat", text: "无效" }))).ok,
    ).toBe(false);
    expect((await wolf.send(recover)).ok).toBe(false);
    const count = wolf.views.length;
    await mate.send(act(mate, { kind: "wolfChat", text: "新消息" }));
    await expect.poll(() => JSON.stringify(phone.view())).toContain("新消息");
    expect(wolf.views.length).toBe(count);
    mate.close();
    const currentHost = host === wolf ? phone : host === mate ? null : host;
    if (currentHost)
      await currentHost.send({ type: "match.pause", matchId, paused: true });
    await expect.poll(() => phone.view()?.paused).toBe(!!currentHost);
    expect(town.views.length).toBe(total + Number(!!currentHost));
    expect(town.snapshots.length).toBe(snapshots);
    expect(JSON.stringify(town.views)).not.toMatch(
      /暗号|新消息|wolfTeam|attackTarget|offline|sessionDigest|generation|revision/,
    );
    await app.close();
    await boot();
    const restored = connect();
    expect((await restored.send({ type: "resume", token: oldToken })).ok).toBe(
      false,
    );
    expect(
      (await restored.send({ type: "resume", token: result.session.token })).ok,
    ).toBe(true);
    await expect
      .poll(() => restored.view())
      .toMatchObject({
        matchId,
        phase: "night",
        paused: !!currentHost,
        self: wolf.view()!.self,
      });
  });
  test("离线玩家仍计入中止门槛，通过后无复盘", async () => {
    const host = await table();
    const matchId = await deal();
    expect((await peers[1].send({ type: "match.abort", matchId })).ok).toBe(
      false,
    );
    await host.send({ type: "match.abort", matchId });
    await expect.poll(() => peers[1].view()?.poll?.required).toBe(4);
    const ballot = {
      type: "match.ballot" as const,
      matchId,
      pollId: peers[1].view()!.poll!.id,
      agree: true,
    };
    await host.send({ type: "leave" });
    for (const p of peers.slice(1, 4))
      expect((await p.send(ballot)).ok).toBe(true);
    await expect.poll(() => peers[1].view()?.poll?.yes).toBe(3);
    expect((await db.select().from(matches)).length).toBe(1);
    await peers[4].send(ballot);
    await expect.poll(() => peers[1].removed[0]).toContain("中止");
    for (const table of [matches, matchEvents, matchPlayers])
      expect(await db.select().from(table)).toHaveLength(0);
  });
  test("六人夜间提交齐后立即同步下一阶段，查验、刀口与用药只下发本人", async () => {
    const host = await table();
    await expect.poll(() => host.room()?.board?.witchDoublePotion).toBe(true);
    await deal();
    const role = (name: string) =>
      peers.find((p) => p.view()?.self.card.role === name)!;
    const [wolf, mate] = peers.filter(
      (p) => p.view()?.self.card.role === "wolf",
    );
    const witch = role("witch"),
      seer = role("seer"),
      villager = role("villager");
    const seat = villager.view()!.self.seat;
    for (const peer of peers) await peer.send(act(peer, { kind: "confirm" }));
    await expect
      .poll(() => peers.every((p) => p.view()?.phase === "night"))
      .toBe(true);
    expect(
      (await wolf.send(act(wolf, { kind: "attack", targetSeat: seat }))).ok,
    ).toBe(true);
    const inspect = act(seer, { kind: "inspect", targetSeat: seat });
    expect(await seer.send(inspect)).toEqual({
      ok: true,
      actionId: inspect.actionId,
    });
    const result = { inspections: [{ seat, camp: "good" }] };
    await expect
      .poll(() => seer.view())
      .toMatchObject({
        phase: "night",
        inspection: seat,
        self: { card: result },
      });
    expect(seer.view()!.actions).not.toContain("inspect");
    await mate.send(act(mate, { kind: "wolfChat", text: "跟我投" }));
    await expect
      .poll(() => wolf.view())
      .toMatchObject({
        phase: "night",
        wolfTeam: { chat: [{ text: "跟我投" }] },
      });
    expect(
      (await mate.send(act(mate, { kind: "attack", targetSeat: seat }))).ok,
    ).toBe(true);
    await expect
      .poll(() => peers.every((p) => p.view()?.phase === "witch"))
      .toBe(true);
    expect(witch.view()).toMatchObject({ attackTarget: seat });
    expect(seer.view()!.self.card).toMatchObject(result);
    const both = {
      kind: "saveAndPoison",
      targetSeat: wolf.view()!.self.seat,
    } as const;
    expect(witch.view()!.actions).toContain(both.kind);
    expect((await witch.send(act(witch, both))).ok).toBe(true);
    await expect.poll(() => witch.view()).toMatchObject({ potion: both });
    await witch.send(act(witch, { kind: "save" }));
    await expect
      .poll(() => witch.view())
      .toMatchObject({ phase: "witch", potion: { kind: "save" } });
    expect((await witch.send(act(witch, { kind: "finishPotion" }))).ok).toBe(
      true,
    );
    await expect
      .poll(() => peers.every((p) => p.view()?.phase === "speech"))
      .toBe(true);
    for (const p of peers) {
      if (p !== witch)
        expect(JSON.stringify(p.views)).not.toMatch(
          /attackTarget|"potion"|potionFinished|saveAndPoison|finishPotion/,
        );
      if (p !== seer)
        expect(JSON.stringify([p.views, p.snapshots])).not.toMatch(
          /inspection|"camp"/,
        );
    }
    expect(villager.view()).toMatchObject({
      history: [{ type: "dawn", deaths: [] }],
    });
    expect(witch.view()!.self.card).toMatchObject({
      antidote: false,
      poison: true,
    });
  }, 10000);
});
