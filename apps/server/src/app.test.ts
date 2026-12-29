import { expect, test } from "vitest";
import { player } from "@tablio/testkit";
import { createApp } from "./app";

test("拒绝外部地址、伪造图片和过大的头像，保留原昵称", async () => {
  const app = createApp();
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const host = player(url);
  try {
    await host.send({ type: "create", name: "小林" });
    for (const avatar of [
      "https://example.com/avatar.jpg",
      "data:image/svg+xml;base64,PHN2Zy8+",
      "data:image/jpeg;base64,/9j/A=== ",
      "data:image/jpeg;base64,/9j/" + "A".repeat(13000),
    ]) {
      expect(
        (await host.send({ type: "rename", name: "小王", avatar })).ok,
      ).toBe(false);
    }
    await host.send({ type: "seat", seat: 2 });
    await expect
      .poll(() => host.room()?.members[0])
      .toMatchObject({ name: "小林", seat: 2 });
  } finally {
    host.close();
    await app.close();
  }
});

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

test("恢复码仅发本人，换机轮换，旧端与旧局不能再用", async () => {
  const app = createApp();
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const peers = Array.from({ length: 9 }, () => player(url));
  const [host, other, , , , , phone, tablet, stranger] = peers;
  try {
    const start = await host.send({ type: "create", name: "甲" });
    if (!start.ok || !start.session) throw Error();
    await expect.poll(() => host.room()).toBeTruthy();
    const { code, hostId, inviteId } = host.room()!;
    for (let i = 1; i < 6; i++)
      await peers[i].send({ type: "join", name: String(i), code });
    await host.send({ type: "settings", locked: true });
    for (const peer of peers.slice(0, 6))
      await peer.send({ type: "ready", ready: true });
    expect(await host.send({ type: "start" })).toEqual({ ok: true });
    await expect
      .poll(() => peers.map((p) => p.codes.length))
      .toEqual([1, 1, 1, 1, 1, 1, 0, 0, 0]);
    const matchId = host.room()!.matchId!;
    const codes = peers.slice(0, 6).map((p) => p.codes[0].code);
    expect(new Set(codes).size).toBe(6);
    for (const [i, secret] of codes.entries()) {
      expect(peers[i].codes[0].memberId).toBe(host.room()!.members[i].id);
      expect(JSON.stringify(host.room())).not.toContain(secret);
    }
    expect(
      (await phone.send({ type: "invite", inviteId, name: "甲" })).ok,
    ).toBe(false);
    const recover = (recoveryCode: string) => ({
      type: "recover" as const,
      code,
      recoveryCode,
    });
    const forged = {
      type: "regenerate" as const,
      matchId,
      memberId: other.codes[0].memberId,
    };
    expect((await host.send(forged)).ok).toBe(false);
    expect((await host.send({ type: "regenerate", matchId })).ok).toBe(true);
    await expect.poll(() => host.codes.length).toBe(2);
    expect(other.codes).toHaveLength(1);
    expect((await phone.send(recover(codes[0]))).ok).toBe(false);
    const fresh = host.codes[1].code;
    const result = await phone.send(recover(fresh));
    if (!result.ok || !result.session) throw Error();
    expect(result.session.id).toBe(hostId);
    expect(result.session.token).not.toBe(start.session.token);
    await expect.poll(() => phone.codes.length).toBe(1);
    expect(phone.codes[0].code).not.toBe(fresh);
    expect((await host.send({ type: "reset" })).ok).toBe(false);
    expect((await stranger.send(recover(fresh))).ok).toBe(false);
    host.close();
    expect(phone.room()!.members[0]).toMatchObject({
      id: hostId,
      seat: 1,
      name: "甲",
      online: true,
    });
    const newCode = phone.codes[0].code;
    phone.close();
    await expect.poll(() => other.room()?.members[0].online).toBe(false);
    expect(
      (await stranger.send({ type: "resume", token: start.session.token })).ok,
    ).toBe(false);
    expect((await tablet.send(recover(newCode))).ok).toBe(true);
    await expect.poll(() => tablet.codes.length).toBe(1);
    expect((await tablet.send({ type: "reset" })).ok).toBe(true);
    expect((await tablet.send({ type: "regenerate", matchId })).ok).toBe(false);
    expect((await stranger.send(recover(tablet.codes[0].code))).ok).toBe(false);
    for (let n = 0; n < 10; n++) await stranger.send(recover(fresh));
    expect(await stranger.send(recover(fresh))).toMatchObject({
      ok: false,
      error: "尝试次数过多，请稍后再试",
    });
  } finally {
    peers.forEach((p) => p.close());
    await app.close();
  }
});
