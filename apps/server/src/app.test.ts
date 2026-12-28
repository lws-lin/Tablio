import { expect, test } from "vitest";
import { player } from "@tablio/testkit";
import { createApp } from "./app";
test("六人房同步、座位冲突、满房和断线恢复", async () => {
  const app = createApp();
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const peers = Array.from({ length: 7 }, () => player(url));
  const [a, b] = peers;
  try {
    const created = await a.send({ type: "create", name: "甲" });
    if (!created.ok || !created.session) throw Error("创建失败");
    await expect.poll(() => a.room()).toBeTruthy();
    const code = a.room()!.code;
    expect((await a.send({ type: "seat", seat: 4 })).ok).toBe(true);
    for (let i = 1; i <= 5; i++)
      expect(
        (await peers[i].send({ type: "join", name: String(i), code })).ok,
      ).toBe(true);
    expect((await b.send({ type: "seat", seat: 4 })).ok).toBe(false);
    expect((await peers[6].send({ type: "join", name: "额外", code })).ok).toBe(
      false,
    );
    await a.send({ type: "ready", ready: true });
    await expect.poll(() => b.room()?.members[0].ready).toBe(true);
    expect(JSON.stringify(b.room())).not.toContain(created.session.token);
    a.close();
    await expect.poll(() => b.room()?.members[0].online).toBe(false);
    expect(
      (await peers[6].send({ type: "resume", token: created.session.token }))
        .ok,
    ).toBe(true);
    await expect
      .poll(() => b.room()?.members[0])
      .toMatchObject({ seat: 4, online: true, ready: false });
    await peers[6].send({ type: "leave" });
    await expect.poll(() => b.room()?.members.length).toBe(5);
  } finally {
    peers.forEach((p) => p.close());
    await app.close();
  }
});
test("断线超过宽限期自动释放座位", async () => {
  const app = createApp(50);
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const a = player(url),
    b = player(url);
  try {
    await a.send({ type: "create", name: "甲" });
    await expect.poll(() => a.room()).toBeTruthy();
    await b.send({ type: "join", name: "乙", code: a.room()!.code });
    await expect.poll(() => a.room()?.members.length).toBe(2);
    b.close();
    await expect.poll(() => a.room()?.members.length).toBe(1);
  } finally {
    a.close();
    b.close();
    await app.close();
  }
});

test("注册不同人数游戏、房主权限、锁房、跨房切换和销毁", async () => {
  const app = createApp(120, [
    { id: "pair", capacity: 2, title: "双人测试", genre: "测试", rules: [] },
  ]);
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const a = player(url),
    b = player(url),
    c = player(url);
  try {
    expect(
      (await a.send({ type: "create", gameId: "unknown", name: "甲" })).ok,
    ).toBe(false);
    await a.send({ type: "create", gameId: "pair", name: "甲" });
    await expect.poll(() => a.room()?.capacity).toBe(2);
    const { inviteId, code, hostId } = a.room()!;
    const invite = { type: "invite" as const, name: "甲", inviteId };
    expect((await a.send({ type: "start" })).ok).toBe(false);
    await b.send(invite);
    await expect.poll(() => a.room()?.members.length).toBe(2);
    expect(a.room()?.members[1].name).not.toBe("甲");
    expect((await c.send(invite)).ok).toBe(false);
    for (const type of ["close", "start", "settings", "reset"] as const)
      expect((await b.send({ type })).ok).toBe(false);
    expect((await b.send({ type: "kick", id: hostId })).ok).toBe(false);
    await a.send({ type: "settings", locked: true, allowSeats: false });
    await b.send({ type: "leave" });
    expect((await a.send({ type: "seat", seat: 2 })).ok).toBe(false);
    expect((await c.send({ type: "join", code, name: "丙" })).ok).toBe(false);
    await c.send({ type: "create", name: "丙" });
    await expect.poll(() => c.room()).toBeTruthy();
    const original = c.room()!.inviteId;
    expect((await c.send({ ...invite, replace: true })).ok).toBe(false);
    expect(c.room()?.inviteId).toBe(original);
    await a.send({ type: "settings", locked: false });
    await c.send({ ...invite, replace: true });
    await expect.poll(() => a.room()?.members.length).toBe(2);
    expect((await b.send({ ...invite, inviteId: original })).ok).toBe(false);
    await a.send({ type: "ready", ready: true });
    await c.send({ type: "ready", ready: true });
    await a.send({ type: "start" });
    await expect.poll(() => c.room()?.phase).toBe("waiting");
    expect((await c.send({ type: "ready", ready: false })).ok).toBe(false);
    await a.send({ type: "reset" });
    await expect
      .poll(() => c.room()?.members.every((m) => !m.ready))
      .toBe(true);
    await a.send({ type: "transfer", id: a.room()!.members[1].id });
    expect((await a.send({ type: "close" })).ok).toBe(false);
    await c.send({ type: "kick", id: hostId });
    expect((await a.send({ type: "ready", ready: true })).ok).toBe(false);
    await c.send({ type: "close" });
    expect((await b.send(invite)).ok).toBe(false);
  } finally {
    a.close();
    b.close();
    c.close();
    await app.close();
  }
});
test("锁房不阻止恢复原座，房主超时后按座位转交", async () => {
  const app = createApp(400);
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const a = player(url),
    b = player(url),
    c = player(url),
    d = player(url);
  try {
    const res = await a.send({ type: "create", name: "甲" });
    if (!res.ok || !res.session) throw Error();
    await expect.poll(() => a.room()).toBeTruthy();
    const { code, hostId } = a.room()!;
    await b.send({ type: "join", name: "乙", code });
    await c.send({ type: "join", name: "丙", code });
    await b.send({ type: "seat", seat: 6 });
    await a.send({ type: "settings", locked: true });
    a.close();
    await expect.poll(() => b.room()?.members[0].online).toBe(false);
    expect(
      (await d.send({ type: "resume", token: res.session.token })).ok,
    ).toBe(true);
    await expect.poll(() => d.room()?.hostId).toBe(hostId);
    d.close();
    await expect
      .poll(() => b.room()?.hostId)
      .toBe(c.room()?.members.find((m) => m.name === "丙")?.id);
  } finally {
    a.close();
    b.close();
    c.close();
    d.close();
    await app.close();
  }
});
