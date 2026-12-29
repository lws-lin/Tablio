import { expect, test } from "vitest";
import { phasePrompt, publicAnnouncement } from "./narration";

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
