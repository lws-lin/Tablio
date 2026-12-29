import { test, expect, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const folder = "test-results/six-player";
async function capture(page: Page, stage: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: folder + "/" + stage + ".png",
    animations: "disabled",
    fullPage: true,
  });
}
const phase = (page: Page, name: string) =>
  expect(page.getByRole("heading", { name, exact: true })).toBeVisible({
    timeout: 18000,
  });
const spoken = (page: Page) =>
  page.evaluate(() => Reflect.get(window, "lines") as string[]);

test("不支持语音的设备保留文字提示，切换游玩模式全员重新准备", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "speechSynthesis", { value: undefined }),
  );
  await page.goto("/");
  await button(page, "线下同桌").click();
  await button(page, "创建房间").click();
  await expect(page.getByText(/本机不支持语音/)).toBeVisible();
  await expect(button(page, "试听")).toHaveCount(0);
  await button(page, "准备好了").click();
  await expect(button(page, "取消准备")).toBeVisible();
  await button(page, "房间设置").click();
  await button(page, "线上异地").click();
  await expect(button(page, "线上异地")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button(page, "完成").click();
  await expect(button(page, "准备好了")).toBeVisible();
  await expect(page.getByText(/本机不支持语音/)).toHaveCount(0);
});

test("六人同桌，指定一台设备主持，实际发牌、夜间、遗言、投票和复盘", async ({
  page,
  browser,
}) => {
  test.setTimeout(90000);
  const names = ["狮子", "橘子", "可乐", "小满", "阿岚", "团子"];
  const players = [
    page,
    ...(await Promise.all(names.slice(1).map(() => browser.newPage()))),
  ];
  const device = players[1];
  try {
    for (const [i, p] of players.entries()) {
      await p.setViewportSize({ width: 390, height: 844 });
      // Record calls at the browser audio boundary. Never send test speech to
      // the user's speakers. All six players, actions and timers use the real API.
      await p.addInitScript((name) => {
        localStorage.setItem("tablio.nickname", name);
        const lines: string[] = [];
        Object.assign(window, { lines });
        Object.defineProperty(window, "speechSynthesis", {
          value: {
            getVoices: () => [],
            cancel: () => {},
            speak: (utterance: SpeechSynthesisUtterance) => {
              lines.push(utterance.text);
              utterance.onend?.call(utterance, {} as SpeechSynthesisEvent);
            },
          },
        });
      }, names[i]);
      await p.goto(i === 0 ? "/" : page.url());
      if (i === 0) {
        await expect(button(page, "线上异地")).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await capture(page, "00-online");
        await button(page, "线下同桌").click();
        await capture(page, "01-create");
        await button(page, "创建房间").click();
      }
      await expect(p.locator("h2")).toHaveText(/^\d{6}$/);
    }
    await expect(button(page, "试听")).toBeVisible();
    await button(page, "房间设置").click();
    await page.locator("summary").filter({ hasText: "播报设备" }).click();
    await button(page, "2 号 · 橘子").click();
    await expect(button(device, "试听")).toBeVisible();
    await page.locator("summary").filter({ hasText: "播报设备" }).click();
    await capture(page, "02-device");
    await button(page, "完成").click();
    await button(device, "试听").click();
    await expect.poll(() => spoken(device)).toHaveLength(1);
    await page.getByRole("button", { name: /配置板子/ }).click();
    await page.getByRole("tab", { name: "计时" }).click();
    for (const [name, seconds] of [
      ["夜间行动", "12"],
      ["女巫", "8"],
      ["投票", "7"],
    ]) {
      await page.getByRole("spinbutton", { name, exact: true }).fill(seconds);
    }
    await button(page, "保存板子").click();
    await expect(page.getByRole("button", { name: /配置板子/ })).toContainText(
      "自定义",
    );
    await Promise.all(players.map((p) => button(p, "准备好了").click()));
    await expect(button(page, "开始游戏")).toBeEnabled();
    await capture(page, "03-ready");
    await button(page, "开始游戏").click();
    await phase(device, "查收身份牌");
    await capture(device, "04-deal");
    await button(device, "静音").click();
    await button(device, "开启播报").click();
    await Promise.all(players.map((p) => button(p, "查看身份").click()));
    const roles = await Promise.all(
      players.map((p) => p.locator("section h2").innerText()),
    );
    const wolves = players.filter((_, i) => roles[i] === "普通狼人");
    expect(wolves).toHaveLength(2);
    const seer = players[roles.indexOf("预言家")],
      witch = players[roles.indexOf("女巫")];
    const seat = (p: Page) => players.indexOf(p) + 1;
    const victim = roles.indexOf("平民") + 1;
    await capture(seer, "05-role");
    await Promise.all(players.map((p) => button(p, "确认身份").click()));
    await phase(device, "夜间行动");
    await capture(device, "06-night");
    const choose = async (p: Page, action: string, n: number) => {
      await p
        .locator("section button[aria-pressed]")
        .nth(n - 1)
        .click();
      await button(p, action + " " + n + " 号").click();
    };
    for (const wolf of wolves) {
      await button(wolf, "身份与行动").click();
      await choose(wolf, "袭击", victim);
    }
    await button(wolves[0], "跟我投").click();
    await expect(wolves[1].getByText(/号.*跟我投/)).toBeVisible();
    await capture(wolves[1], "07-wolves");
    await button(seer, "身份与行动").click();
    await choose(seer, "查验", seat(wolves[1]));
    await expect(seer.getByText(/查验目标/)).toContainText(
      seat(wolves[1]) + " 号",
    );
    await capture(seer, "08-seer");
    await phase(witch, "女巫行动");
    await button(witch, "身份与行动").click();
    await expect(witch.getByText(/今晚遇袭/)).toContainText(victim + " 号");
    await capture(witch, "09-witch");
    await choose(witch, "用毒药", seat(wolves[0]));
    await expect(witch.getByText(/当前选择/)).toContainText("毒");
    await capture(witch, "10-potion");
    await phase(device, "发表遗言");
    await capture(device, "11-dawn");
    async function endTurn(kind: string) {
      const line = page.getByRole("status").filter({ hasText: kind });
      await expect(line).toBeVisible();
      const n = Number((await line.innerText()).match(/请 (\d+) 号/)![1]);
      await button(players[n - 1], "结束发言").click();
      await expect(page.getByRole("status")).not.toContainText(
        "请 " + n + " 号",
      );
    }
    await endTurn("发表遗言");
    await endTurn("发表遗言");
    await phase(page, "轮流发言");
    await button(seer, "身份与行动").click();
    await expect(seer.getByText(/查验 \d+ 号 · 狼人/)).toBeVisible();
    await capture(seer, "12-speech");
    for (let i = 0; i < 4; i++) await endTurn("玩家发言");
    await phase(seer, "放逐投票");
    const alive = players.filter((p) => seat(p) !== victim && p !== wolves[0]);
    await Promise.all(
      alive.map((p) =>
        p === wolves[1]
          ? button(p, "弃票").click()
          : choose(p, "投票", seat(wolves[1])),
      ),
    );
    await expect(seer.getByText(/已投 ·/)).toBeVisible();
    await capture(seer, "13-vote");
    await phase(device, "本局结束");
    await expect(
      page.getByRole("heading", { name: /好人阵营获胜/ }),
    ).toBeVisible();
    await capture(page, "14-result");
    const lines = await spoken(device);
    for (const p of players)
      if (p !== device) expect(await spoken(p)).toEqual([]);
    expect(lines.filter((l) => l.includes("天黑了"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("天亮了"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("玩家发言"))).toHaveLength(4);
    expect(lines.at(-1)).toContain("好人阵营获胜");
    expect(lines.join("")).not.toMatch(
      /查验|跟我投|袭击|遇袭|毒药|解药|开枪|身份牌|队友/,
    );
    await writeFile(
      folder + "/round.json",
      JSON.stringify({ names, roles, victim, lines }, null, 2),
    );
    await button(page, "再来一局").click();
    await expect(button(device, "试听")).toBeVisible();
  } finally {
    await Promise.all(players.slice(1).map((p) => p.close()));
  }
});
