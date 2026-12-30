import { describe, expect, test } from "vitest";
import { Table } from "./test-table";

const nominate = (t: Table, ...seats: number[]) => {
  for (const seat of seats) t.act(seat, { kind: "nominate", running: true });
};
const speeches = (t: Table, ...seats: number[]) => {
  for (const seat of seats) {
    expect(t.view(1).speaker).toBe(seat);
    t.act(seat, { kind: "endSpeech" });
  }
};

test("9 人局 · 手动开启警选，首夜遇袭的猎人当选，开枪后传徽，警长票放逐一狼，次夜好人胜", () => {
  const t = new Table({ size: 9, sheriff: true });
  t.expire("night");
  t.act(1, { kind: "attack", targetSeat: 6 });
  t.expire("witch");
  expect(t.expire("nomination")).toEqual([]);
  const before = t.view(7);
  expect(before.alive).toHaveLength(9);
  expect(before.history).toEqual([]);
  expect(before.deadlineAt).toBe(t.clock.now + 30000);
  nominate(t, 1, 6, 9);
  expect(t.view(6).running).toBe(true);
  expect(t.view(7)).toEqual(before);
  expect(t.expire("campaign")).toEqual([
    { type: "nominations", day: 1, seats: [1, 6, 9] },
  ]);
  speeches(t, 1, 6, 9);
  expect(t.state.deadlineAt).toBe(t.clock.now + 15000);
  t.act(1, { kind: "withdraw" });
  t.expire("sheriffVote");
  for (const seat of [1, 6, 9]) t.reject(seat, { kind: "vote", targetSeat: 6 });
  t.reject(3, { kind: "vote", targetSeat: 1 }, "INVALID_TARGET");
  const voter = t.view(4);
  t.act(2, { kind: "vote", targetSeat: 6 });
  t.act(3, { kind: "vote", targetSeat: 9 });
  expect(t.view(4)).toEqual(voter);
  t.expire("sheriffPkSpeech");
  speeches(t, 6, 9);
  t.reject(1, { kind: "vote", targetSeat: 9 });
  t.act(4, { kind: "vote", targetSeat: 6 });
  const events = t.expire("shot");
  expect(events.map((e) => e.type)).toEqual([
    "sheriffBallot",
    "sheriff",
    "dawn",
  ]);
  expect(t.view(6).actions).toEqual(["shoot"]);
  expect(t.view(7)).toMatchObject({
    sheriff: 6,
    actions: [],
    revealed: [],
    deadlineAt: t.clock.now + 20000,
  });
  t.reject(1, { kind: "shoot", targetSeat: 2 });
  expect(t.act(6, { kind: "shoot", targetSeat: 1 }).events).toEqual([
    { type: "shot", day: 1, seat: 6, targetSeat: 1 },
  ]);
  expect(t.state).toMatchObject({
    phase: "badge",
    deadlineAt: t.clock.now + 20000,
  });
  t.reject(6, { kind: "badge", targetSeat: 1 }, "INVALID_TARGET");
  t.act(6, { kind: "badge", targetSeat: 8 });
  speeches(t, 6);
  expect(t.state).toMatchObject({
    phase: "direction",
    sheriff: 8,
    deadlineAt: t.clock.now + 15000,
  });
  t.reject(3, { kind: "direction", direction: "left" });
  t.act(8, { kind: "direction", direction: "right" });
  speeches(t, 7, 5, 4, 3, 2, 9, 8);
  t.act(8, { kind: "vote", targetSeat: 2 });
  t.act(2, { kind: "vote", targetSeat: 3 });
  expect(t.expire("lastWords")).toMatchObject([{ type: "ballot", exiled: 2 }]);
  speeches(t, 2);
  expect(t.state.phase).toBe("dusk");
  t.expire("night");
  t.act(3, { kind: "attack", targetSeat: 7 });
  t.expire("witch");
  t.act(5, { kind: "poison", targetSeat: 3 });
  t.expire("result");
  expect(t.view(9).result?.outcome.winner).toBe("good");
});

test("12 人局 · 退水与首爆后，先结算第二夜猎人开枪，再续选，二爆吞警徽", () => {
  const t = new Table({ size: 12 });
  t.expire("night");
  t.expire("witch");
  t.expire("nomination");
  nominate(t, 5, 6, 7, 8, 9, 10);
  t.expire("campaign");
  t.act(8, { kind: "withdraw" });
  speeches(t, 5);
  expect(t.view(10).speaker).toBe(6);
  const first = t.act(1, { kind: "explode" });
  expect(first.events.map((e) => e.type)).toEqual(["explosion", "dawn"]);
  expect(t.state).toMatchObject({ phase: "night", day: 2 });
  t.state = JSON.parse(JSON.stringify(t.state));
  t.act(2, { kind: "attack", targetSeat: 7 });
  t.expire("witch");
  t.expire("shot");
  t.act(7, { kind: "shoot", targetSeat: 2 });
  expect(t.view(9)).toMatchObject({
    phase: "campaign",
    speaker: 9,
    choices: [5, 6, 9, 10],
    election: { withdrawn: [8], interrupted: true },
  });
  t.act(3, { kind: "explode" });
  expect(t.state).toMatchObject({
    sheriff: null,
    election: null,
    phase: "night",
    day: 3,
  });
  t.expire("witch");
  t.act(6, { kind: "poison", targetSeat: 4 });
  t.expire("result");
  expect(t.state.outcome?.winner).toBe("good");
  expect(t.state.history.filter((e) => e.type === "nominations")).toHaveLength(
    1,
  );
  expect(t.state.history.filter((e) => e.type === "dawn")).toHaveLength(3);
});

test("警选 PK 自爆后只保留原 PK 候选人，按剩余顺序发言并复投", () => {
  const t = new Table({ size: 12 });
  t.expire("night");
  t.expire("witch");
  t.expire("nomination");
  nominate(t, 6, 7, 8, 9);
  t.expire("campaign");
  speeches(t, 6, 7, 8, 9);
  t.expire("sheriffVote");
  for (const seat of [2, 3, 4])
    t.act(seat, { kind: "vote", targetSeat: seat + 5 });
  t.expire("sheriffPkSpeech");
  expect(t.view(4).speaker).toBe(7);
  t.act(1, { kind: "explode" });
  t.act(2, { kind: "attack", targetSeat: 8 });
  t.expire("witch");
  t.expire("sheriffPkSpeech");
  expect(t.view(4)).toMatchObject({ choices: [7, 9], speaker: 9 });
  speeches(t, 9);
  t.reject(6, { kind: "vote", targetSeat: 7 });
  t.reject(4, { kind: "vote", targetSeat: 6 }, "INVALID_TARGET");
  t.act(4, { kind: "vote", targetSeat: 7 });
  t.expire("direction");
  expect(t.state.sheriff).toBe(7);
  t.clock.randomBelow = () => 1;
  t.expire("speech");
  expect(t.state.speech.order).toEqual([6, 5, 4, 3, 2, 12, 11, 10, 9, 7]);
});

describe("R08 上警和退水", () => {
  function setup() {
    const t = new Table({ sheriff: true, speechMode: "free" });
    t.expire("night");
    t.expire("witch");
    t.expire("nomination");
    return t;
  }
  test.each([0, 1, 6])("%i 人上警直接结束", (n) => {
    const t = setup();
    nominate(t, 6);
    t.act(6, { kind: "nominate", running: false });
    nominate(t, ...Array.from({ length: n }, (_, i) => i + 1));
    t.expire("discussion");
    expect(t.state.sheriff).toBe(n === 1 ? 1 : null);
  });
  test.each([0, 1])("退水剩 %i 人", (remaining) => {
    const t = setup();
    nominate(t, 3, 4);
    t.expire("campaign");
    t.act(3, { kind: "withdraw" });
    speeches(t, 4);
    if (remaining === 0) t.act(4, { kind: "withdraw" });
    else t.expire("discussion");
    expect(t.state.phase).toBe("discussion");
    expect(t.state.sheriff).toBe(remaining === 1 ? 4 : null);
  });
  test.each(["abstain", "tie"])("无人当选 %s", (mode) => {
    const t = setup();
    nominate(t, 3, 4);
    t.expire("campaign");
    speeches(t, 3, 4);
    t.expire("sheriffVote");
    if (mode === "tie") {
      const tie = () => {
        t.act(1, { kind: "vote", targetSeat: 3 });
        t.act(2, { kind: "vote", targetSeat: 4 });
      };
      tie();
      t.expire("sheriffPkSpeech");
      speeches(t, 3, 4);
      tie();
    }
    t.expire("discussion");
    expect(t.state.sheriff).toBeNull();
  });
  test("R12 警长进入放逐 PK 无票，复投被放逐后传徽超时自动撕徽", () => {
    const t = setup();
    nominate(t, 2);
    t.expire("discussion");
    t.expire("vote");
    t.act(1, { kind: "vote", targetSeat: 2 });
    t.act(5, { kind: "vote", targetSeat: 4 });
    t.expire("pkSpeech");
    speeches(t, 2, 4);
    t.reject(2, { kind: "vote", targetSeat: 4 });
    t.act(5, { kind: "vote", targetSeat: 2 });
    t.expire("badge");
    expect(t.expire("lastWords")).toEqual([
      { type: "badge", day: 1, seat: 2, targetSeat: null },
    ]);
    expect(t.state.sheriff).toBeNull();
    t.expire("dusk");
    expect(t.state.deadlineAt).toBe(t.clock.now + 20000);
  });
  test("R17 狼人警长自爆直接撕徽，不留遗言", () => {
    const t = setup();
    nominate(t, 1);
    t.expire("discussion");
    expect(t.act(1, { kind: "explode" }).events.at(-1)).toEqual({
      type: "badge",
      day: 1,
      seat: 1,
      targetSeat: null,
    });
    expect(t.state).toMatchObject({ phase: "night", sheriff: null });
  });
});
