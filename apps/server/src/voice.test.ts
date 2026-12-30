import { describe, expect, test, vi } from "vitest";
import {
  voiceSamples,
  type MatchView,
  type VoiceGrant,
} from "@tablio/contracts";
import { rights, VoiceLink, VoiceRoom } from "./voice";

const table = { channel: "table", talk: true } as const;
const wolf = { channel: "wolves", talk: true } as const;
const listen = { channel: "table", talk: false } as const;
const pcm = Buffer.alloc(voiceSamples * 2);

function seat(
  phase: MatchView["phase"],
  seat = 1,
  changes: Partial<NonNullable<Parameters<typeof rights>[0]>> = {},
) {
  return rights({
    mode: "online",
    phase,
    self: { seat },
    alive: [1, 2],
    actions: [],
    paused: false,
    ...changes,
  });
}
describe("线上语音权限", () => {
  test("准备房和复盘允许全员发言，讨论只有存活玩家发言", () => {
    expect(rights()).toEqual(table);
    expect(seat("result", 3)).toEqual(table);
    expect(seat("discussion", 1)).toEqual(table);
    expect(seat("discussion", 3)).toEqual(listen);
  });
  test("警选、PK、插麦和遗言按引擎指定的发言位开麦", () => {
    for (const phase of [
      "speech",
      "campaign",
      "sheriffPkSpeech",
      "pkSpeech",
    ] as const) {
      expect(seat(phase, 1, { speaker: 2 })).toEqual(listen);
      expect(seat(phase, 2, { speaker: 2 })).toEqual(table);
    }
    expect(seat("lastWords", 3, { speaker: 3 })).toEqual(table);
    expect(seat("lastWords", 1, { speaker: 3 })).toEqual(listen);
  });
  test("只有获准狼聊的存活玩家有夜聊频道，线下、投票、暂停和其他操作阶段均不接通", () => {
    expect(seat("night", 1, { actions: ["wolfChat"] })).toEqual(wolf);
    expect(seat("night", 1, { actions: ["inspect"] })).toBeUndefined();
    expect(seat("night", 3, { actions: ["wolfChat"] })).toBeUndefined();
    expect(
      seat("night", 1, { mode: "local", actions: ["wolfChat"] }),
    ).toBeUndefined();
    expect(
      seat("discussion", 1, {
        poll: { id: "poll", deadline: 1, required: 2, yes: 1, canVote: true },
      }),
    ).toBeUndefined();
    expect(seat("speech", 1, { speaker: 1, paused: true })).toBeUndefined();
    for (const phase of [
      "deal",
      "witch",
      "vote",
      "sheriffVote",
      "resolution",
      "nomination",
      "badge",
      "shot",
      "direction",
      "pkVote",
      "dusk",
    ] as const)
      expect(seat(phase)).toBeUndefined();
  });
});

function connect(
  room: VoiceRoom,
  n: number,
  access: Omit<VoiceGrant, "id">,
  stage = "game/1",
) {
  const play = vi.fn();
  const status = vi.fn();
  const link = new VoiceLink(room, status, play);
  const { id } = link.update(stage, n, access, 10000)!;
  link.listen(id, true, 1);
  return { play, link, id, status };
}
describe("音频转发", () => {
  test("18 人只发给同阶段同频道的听众，不回传、串台或接受无发言权的上行", async () => {
    const room = new VoiceRoom();
    const group = Array.from({ length: 18 }, (_, i) =>
      connect(room, i + 1, i < 2 ? wolf : listen),
    );
    const [a, b, c] = group;
    await Promise.resolve();
    a.link.send(a.id, pcm, 100);
    expect(b.play).toHaveBeenCalledExactlyOnceWith(b.id, 1, pcm);
    expect(group.filter((p) => p.play.mock.calls.length)).toEqual([b]);
    c.link.send(c.id, pcm, 110);
    b.link.update("game/2", 2, wolf);
    a.link.send(a.id, pcm, 120);
    expect(group.flatMap((p) => p.play.mock.calls)).toHaveLength(1);
  });
  test("暂停恢复后旧授权失效，拒收错误凭证、未订阅、超时、错误格式与超速帧", async () => {
    const room = new VoiceRoom();
    const a = connect(room, 1, table),
      b = connect(room, 2, listen);
    a.link.update("game/1", 1);
    const next = a.link.update("game/1", 1, table, 300)!;
    expect(next.id).not.toBe(a.id);
    a.link.send(next.id, pcm, 100);
    a.link.listen(next.id, true, 2);
    await Promise.resolve();
    a.link.send(a.id, pcm, 100);
    a.link.send(b.id, pcm, 100);
    a.link.send(next.id, Buffer.alloc(12), 100);
    a.link.send(next.id, "not a frame", 100);
    b.link.listen(b.id, false);
    a.link.send(next.id, pcm, 100);
    b.link.listen(b.id, true);
    expect(b.play).not.toHaveBeenCalled();
    for (let i = 0; i < 10; i++) a.link.send(next.id, pcm, 140);
    expect(b.play).toHaveBeenCalledTimes(5);
    a.link.send(next.id, pcm, 180);
    a.link.send(next.id, pcm, 300);
    expect(b.play).toHaveBeenCalledTimes(6);
  });
});

describe("每房最多三个麦位", () => {
  test.each([table, wolf])(
    "$channel 频道满麦后拒绝排队玩家发送，闭麦、离开和取消排队按顺序补位",
    async (access) => {
      const room = new VoiceRoom();
      const players = Array.from({ length: 6 }, (_, i) =>
        connect(room, i + 1, access),
      );
      const [a, b, c, d, e, f] = players;
      const listener = connect(room, 7, { ...access, talk: false });
      const sendAll = async () => {
        await Promise.resolve();
        listener.play.mockClear();
        for (const p of players) p.link.send(p.id, pcm, 100);
        return listener.play.mock.calls.map((args) => args[1]);
      };
      expect(await sendAll()).toEqual([1, 2, 3]);
      expect(d.status).toHaveBeenLastCalledWith({
        id: d.id,
        request: 1,
        position: 1,
      });
      e.link.listen(e.id, true);
      a.link.listen(a.id, true);
      expect(await sendAll()).toEqual([2, 3, 4]);
      expect(f.status).toHaveBeenLastCalledWith({
        id: f.id,
        request: 1,
        position: 1,
      });
      a.link.listen(a.id, true, 2);
      a.link.listen(a.id, true, 2);
      b.link.close();
      expect(await sendAll()).toEqual([3, 4, 6]);
      expect(f.status).toHaveBeenLastCalledWith({
        id: f.id,
        request: 1,
        position: 0,
      });
      expect(a.status).toHaveBeenLastCalledWith({
        id: a.id,
        request: 2,
        position: 1,
      });
      c.link.listen(c.id, false);
      expect(await sendAll()).toEqual([1, 4, 6]);
      expect(room.members.size).toBe(6);
    },
  );
  test("满员时每房独立分配，阶段切换不补发上一轮的开麦许可", async () => {
    const room = new VoiceRoom();
    const players = Array.from({ length: 18 }, (_, i) =>
      connect(room, i + 1, table),
    );
    const other = connect(new VoiceRoom(), 1, table);
    await Promise.resolve();
    expect(other.status).toHaveBeenCalledWith({
      id: other.id,
      request: 1,
      position: 0,
    });
    expect(players[17].status).toHaveBeenCalledWith({
      id: players[17].id,
      request: 1,
      position: 15,
    });
    for (const p of players) p.link.update("game/2", 1);
    await Promise.resolve();
    expect(players[3].status).toHaveBeenCalledTimes(1);
    for (const p of players) p.link.listen(p.id, true, 2);
    const fresh = connect(room, 1, table, "game/3");
    await Promise.resolve();
    expect(fresh.status).toHaveBeenCalledWith({
      id: fresh.id,
      request: 1,
      position: 0,
    });
  });
});
