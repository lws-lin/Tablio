import { expect, test } from "vitest";
import { mandarinVoices, pickVoice, spokenText, voiceId } from "./narrator";
import { phasePrompt, publicAnnouncement } from "./narration";

test("字幕保留座位数字，朗读时连读一至十八号和连续出局名单", () => {
  const caption = phasePrompt("speech", 12);
  expect(caption).toBe("请 12 号玩家发言。");
  expect(spokenText(caption)).toBe("请十二号玩家发言。");
  const deaths = publicAnnouncement({
    type: "dawn",
    day: 1,
    deaths: [1, 9, 10, 11, 18],
  });
  expect(spokenText(deaths)).toBe("昨晚一号、九号、十号、十一号、十八号出局。");
  expect(spokenText("第 2 夜")).toBe("第 2 夜");
});

test("仅列普通话音色，优先本机增强音色，用户选择优先且失效后可回退", () => {
  const standard = {
    name: "婷婷",
    lang: "zh-CN",
    voiceURI: "tingting",
    localService: true,
    default: true,
  };
  const premium = {
    ...standard,
    lang: "cmn_Hans_CN",
    name: "婷婷（增强）",
    voiceURI: "",
    default: false,
  };
  const remote = {
    ...standard,
    name: "晓晓 Natural",
    voiceURI: "xiaoxiao",
    localService: false,
  };
  const voices = mandarinVoices([
    { ...standard, lang: "zh-HK" },
    { ...standard, lang: "en-US" },
    remote,
    standard,
    premium,
  ]);
  expect(voices).toEqual([premium, standard, remote]);
  expect(voiceId(premium)).toBe("cmn_Hans_CN/婷婷（增强）");
  expect(pickVoice(voices, "")).toBe(premium);
  expect(pickVoice(voices, "xiaoxiao")).toBe(remote);
  expect(pickVoice(voices, "missing")).toBe(premium);
  expect(pickVoice([], "missing")).toBeUndefined();
});
