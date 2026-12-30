import { expect, test } from "vitest";
import {
  nightInstruction,
  phasePrompt,
  publicAnnouncement,
  resultAnnouncement,
  victory,
} from "./narration";

test("线下开眼与闭眼口令只包含公开角色和操作说明", () => {
  for (const [role, name] of [
    ["guard", "守卫"],
    ["wolf", "狼人"],
    ["seer", "预言家"],
    ["witch", "女巫"],
  ] as const) {
    const { prompt } = nightInstruction({ kind: "open", role });
    expect(prompt).toContain(name + "请睁眼");
    expect(prompt).not.toMatch(/号|死亡|出局|\d/);
    expect(nightInstruction({ kind: "close", role }).prompt).toBe(
      name + "请闭眼。",
    );
  }
  expect(nightInstruction({ kind: "report", role: "seer" }).prompt).toBe(
    "预言家请确认查验结果。",
  );
});

test("开枪前统一播报等待，只有公开开枪后才出现枪手座位", () => {
  expect(phasePrompt("shot")).toBe(phasePrompt("resolution"));
  expect(phasePrompt("shot")).not.toMatch(/号|开枪|猎人|狼王/);
  expect(
    publicAnnouncement({ type: "shot", day: 1, seat: 3, targetSeat: 6 }),
  ).toBe("3 号开枪带走 6 号。");
});

test("警选不提前宣布死讯，按实际天亮事件播报，平票进入加赛", () => {
  expect(phasePrompt("nomination")).not.toMatch(/平安|出局/);
  expect(publicAnnouncement({ type: "dawn", day: 1, deaths: [] })).toContain(
    "平安夜",
  );
  expect(
    publicAnnouncement({ type: "dawn", day: 2, deaths: [4, 5] }),
  ).toContain("4 号、5 号出局");
  expect(
    publicAnnouncement({
      type: "ballot",
      day: 2,
      round: 1,
      votes: [],
      exiled: null,
      tied: [2, 3],
    }),
  ).toBe("");
  expect(phasePrompt("pkSpeech", 3)).toContain("3 号发言");
});

test("六种结束原因与复盘一致，最后一条公共事件不重复播报胜负", () => {
  for (const outcome of [
    { winner: "good", reason: "wolvesEliminated" },
    { winner: "wolves", reason: "parity" },
    { winner: "wolves", reason: "eliminateGroup" },
    { winner: "wolves", reason: "eliminateAll" },
    { winner: "draw", reason: "simultaneous" },
    { winner: "draw", reason: "peacefulCycles" },
  ] as const) {
    expect(publicAnnouncement({ type: "finished", day: 2, outcome })).toBe("");
    expect(resultAnnouncement(outcome)).toBe(
      "本局结束。" + victory(outcome).replace(" · ", "。") + "。",
    );
  }
});
