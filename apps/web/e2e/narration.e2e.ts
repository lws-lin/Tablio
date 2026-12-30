import { expect, test, type Page } from "@playwright/test";
import { monitorMusic, music, recordSpeech } from "./match";

const local = "/simulate?mode=local";
const settings = (page: Page) =>
  page.getByRole("button", { name: "播报设置", exact: true });
const lines = (page: Page) =>
  page.evaluate(() => Reflect.get(window, "narrationLines"));
const loadVoices = (page: Page) =>
  page.evaluate(() => Reflect.get(window, "loadVoices")());

test("中文音色延迟加载，试听自动优选和手动设置，刷新后线下模拟沿用音色与语速", async ({
  page,
}) => {
  // Deliberately list a standard voice before the premium one. No OS voices
  // or audio output are required, even while testing a delayed voiceschanged.
  const extra = (
    "云溪 晴岚 若楠 晓伊 晓梦 云扬 云希 晓辰 晓涵 晓墨 晓秋 晓睿 " +
    "晓双 晓萱 晓颜 晓悠 云夏 云泽 晓柔 晓北 书言 文澜 逸凡 丹青"
  ).split(" ");
  await page.addInitScript((extra) => {
    function Utterance(this: SpeechSynthesisUtterance, text = "") {
      Object.assign(this, { text, rate: 1, voice: null, lang: "" });
    }
    const voices: SpeechSynthesisVoice[] = [];
    const narrationLines: { text: string; rate: number; voice?: string }[] = [];
    const synth = Object.assign(new EventTarget(), {
      getVoices: () => voices.slice(),
      cancel: () => {},
      onvoiceschanged: null as ((event: Event) => void) | null,
      speak: (line: SpeechSynthesisUtterance) => {
        narrationLines.push({
          text: line.text,
          rate: line.rate,
          voice: line.voice?.name,
        });
        line.onend?.call(line, {} as SpeechSynthesisEvent);
      },
    });
    function loadVoices() {
      for (const name of ["晓晓", "Tingting (Premium)", "Samantha", ...extra]) {
        voices.push({
          name,
          voiceURI: "local-" + name,
          lang: name === "Samantha" ? "en-US" : "zh-CN",
          default: false,
          localService: true,
        });
      }
      const event = new Event("voiceschanged");
      synth.dispatchEvent(event);
      synth.onvoiceschanged?.(event);
    }
    Object.defineProperties(window, {
      speechSynthesis: { value: synth },
      SpeechSynthesisUtterance: { value: Utterance },
    });
    Object.assign(window, { loadVoices, narrationLines });
  }, extra);

  await page.setViewportSize({ width: 360, height: 660 });
  await page.goto(local);
  await settings(page).click();
  const dialog = page.getByRole("dialog", { name: "播报设置" });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate((el) => el.matches("dialog:modal"))).toBe(true);
  const rate = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  for (const speed of ["1×", "1.15×", "1.3×", "1.5×"])
    await expect(rate(speed)).toHaveAttribute(
      "aria-pressed",
      String(speed === "1.15×"),
    );
  const standard = dialog.getByRole("button", { name: /晓晓/ });
  const preview = dialog.getByRole("button", { name: "试听", exact: true });
  const done = dialog.getByRole("button", { name: "完成", exact: true });
  await expect(standard).toHaveCount(0);
  await loadVoices(page);
  await expect(standard).toBeVisible();
  await expect(dialog.getByRole("button", { name: /自动选择/ })).toBeVisible();
  await expect(dialog).not.toContainText("Samantha");
  expect(await lines(page)).toEqual([]);
  await preview.click();
  const defaultLine = {
    text: expect.stringMatching(/\S/),
    rate: 1.15,
    voice: "Tingting (Premium)",
  };
  await expect.poll(() => lines(page)).toEqual([defaultLine]);

  const options = dialog.getByRole("button", {
    name: new RegExp(extra.join("|")),
  });
  await expect(options).toHaveCount(extra.length);
  await options.first().scrollIntoViewIfNeeded();
  await expect(options.last()).not.toBeInViewport();
  await options.last().scrollIntoViewIfNeeded();
  await expect(options.last()).toBeInViewport({ ratio: 1 });
  await expect(options.first()).not.toBeInViewport();
  await expect(done).toBeInViewport({ ratio: 1 });
  await standard.click();
  await rate("1.3×").click();
  await expect(rate("1.3×")).toHaveAttribute("aria-pressed", "true");
  expect(await lines(page)).toEqual([defaultLine]);
  await preview.click();
  const chosenLine = {
    text: expect.stringMatching(/\S/),
    rate: 1.3,
    voice: "晓晓",
  };
  await expect.poll(() => lines(page)).toEqual([defaultLine, chosenLine]);
  await standard.scrollIntoViewIfNeeded();
  await expect(standard).toBeInViewport({ ratio: 1 });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.screenshot({
    path: "test-results/simulation/narration.png",
    animations: "disabled",
  });
  await done.click();
  await expect(dialog).toBeHidden();
  expect(await lines(page)).toHaveLength(2);

  await page.reload();
  await expect(settings(page)).toBeVisible();
  await loadVoices(page);
  expect(await lines(page)).toEqual([]);
  await page.getByRole("button", { name: "开始模拟" }).click();
  await expect
    .poll(() => lines(page))
    .toEqual([{ ...chosenLine, text: "请查看并确认身份。" }]);
});

test("不支持语音合成时不显示设置，线下模拟仍能按公共字幕推进", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperties(window, {
      speechSynthesis: { value: undefined },
      SpeechSynthesisUtterance: { value: undefined },
    });
  });
  await page.goto(local);
  const start = page.getByRole("button", { name: "开始模拟" });
  await expect(start).toBeVisible();
  await expect(settings(page)).toHaveCount(0);
  await start.click();
  await expect(page.getByRole("status")).toContainText("请查看并确认身份");
  await expect(settings(page)).toHaveCount(0);
  await page.getByRole("button", { name: "下一阶段" }).click();
  await expect(page.getByRole("status")).toContainText("天黑了，请闭眼");
});

// Hold the public night report beyond a bot's turn. Recording speak() alone
// would pass even when the next phase cancels it before anyone hears it.
for (const save of [false, true]) {
  test(`线下原速模拟${save ? "手动推进平安夜" : "机器人结束遗言"}不截断昨夜播报`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const lines: string[] = [];
      let report: SpeechSynthesisUtterance | undefined;
      Object.assign(window, {
        narrationLines: lines,
        finishDawn() {
          const line = report;
          report = undefined;
          line?.onend?.call(line, {} as SpeechSynthesisEvent);
        },
      });
      Object.defineProperty(window, "speechSynthesis", {
        value: {
          getVoices: () => [],
          cancel() {
            if (report) lines.push("打断死讯");
            report = undefined;
          },
          speak(line: SpeechSynthesisUtterance) {
            lines.push(line.text);
            if (line.text.includes("昨晚")) report = line;
            else line.onend?.call(line, {} as SpeechSynthesisEvent);
          },
        },
      });
    });
    await page.goto(local);
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    const next = () => click("下一阶段");
    const stage = (name: string) =>
      expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await click("女巫");
    await click("开始模拟");
    await click("暂停");
    for (let i = 0; i < 10; i++) await next();
    await stage("女巫行动");
    await click("开始行动");
    const antidote = page.getByRole("button", { name: /^救 \d+ 号$/ });
    const seat = Number((await antidote.innerText()).match(/\d+/)![0]);
    if (save) await antidote.click();
    else await click("不用药");
    await click("完成");
    await stage("女巫请闭眼");
    await next();
    await stage("天亮请睁眼");
    await click("全员托管");
    await click("继续");
    await expect
      .poll(async () => (await lines(page)).at(-1))
      .toContain("天亮了");
    expect((await lines(page)).join("")).not.toContain("昨晚");
    if (save) await next();
    await stage(save ? "轮流发言" : "发表遗言");
    const report = save
      ? "昨晚是平安夜。"
      : "昨晚" + "零一二三四五六"[seat] + "号出局。";
    const status = page.getByRole("status");
    await expect(status).toContainText(
      save ? "昨晚是平安夜" : "昨晚 " + seat + " 号出局",
    );
    if (save) await next();
    else await stage("轮流发言");
    await expect(status).toContainText("玩家发言");
    expect(await lines(page)).not.toContain("打断死讯");
    expect((await lines(page)).at(-1)).toBe(report);
    const speaker = Number((await status.innerText()).match(/请 (\d+) 号/)![1]);
    await page.evaluate(() => Reflect.get(window, "finishDawn")());
    await expect
      .poll(async () => (await lines(page)).at(-1))
      .toBe("请" + "零一二三四五六"[speaker] + "号玩家发言。");
    expect(
      (await lines(page)).filter((line: string) => line.includes("昨晚")),
    ).toEqual([report]);
  });
}

test("夜间音乐可试听并保留本机开关，静音、暂停、加速时不播放", async ({
  page,
}) => {
  await monitorMusic(page);
  await recordSpeech(page, false);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const playing = (n: number) =>
    expect.poll(async () => (await music(page)).playing).toBe(n);
  await page.goto(local);
  await settings(page).click();
  const toggle = page.getByRole("switch", { name: "夜间音乐" });
  await expect(toggle).toBeChecked();
  await click("试听音乐");
  await playing(1);
  expect((await music(page)).duration).toBeCloseTo(26.67, 1);
  await toggle.click();
  await playing(0);
  await click("完成");
  await page.reload();
  await settings(page).click();
  await expect(toggle).not.toBeChecked();
  await click("完成");
  await click("开始模拟");
  await click("下一阶段");
  await expect(page.getByRole("heading", { name: "天黑请闭眼" })).toBeVisible();
  await playing(0);
  await settings(page).click();
  await toggle.click();
  await click("完成");
  await playing(1);
  await click("静音");
  await playing(0);
  await click("开启播报");
  await playing(1);
  await click("暂停");
  await playing(0);
  await click("继续");
  await playing(1);
  await click("计时速度 1 倍");
  await playing(0);
});
