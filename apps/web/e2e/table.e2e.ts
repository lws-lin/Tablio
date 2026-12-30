import { test, expect, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { spokenText } from "../src/narrator";
import {
  closeIdentity,
  confirmIdentity,
  expectResult,
  identity,
  monitorMusic,
  music,
  roleName,
  spoken,
  viewReplay,
} from "./match";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const rates = (page: Page) =>
  page.evaluate(() => Reflect.get(window, "rates") as number[]);
const folder = "test-results/six-player";
async function capture(page: Page, stage: string) {
  await page.screenshot({
    path: folder + "/" + stage + ".png",
    animations: "disabled",
    fullPage: true,
  });
}
const phase = (page: Page, name: string, timeout = 25000) =>
  expect(page.getByRole("heading", { name, exact: true })).toBeVisible({
    timeout,
  });
test("不支持语音的设备保留文字提示，切换游玩模式全员重新准备", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "speechSynthesis", { value: undefined }),
  );
  await page.goto("/");
  await button(page, "线下同桌").click();
  await expect(button(page, "播报设置")).toHaveCount(0);
  await button(page, "创建房间").click();
  await expect(page.getByText(/本机不支持语音/)).toBeVisible();
  await expect(button(page, "试听")).toHaveCount(0);
  await expect(button(page, "播报设置")).toHaveCount(0);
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
  test.setTimeout(105000);
  const names = ["狮子", "橘子", "可乐", "小满", "阿岚", "团子"];
  const players = [
    page,
    ...(await Promise.all(names.slice(1).map(() => browser.newPage()))),
  ];
  const device = players[1];
  const settings = device.getByRole("dialog", { name: "播报设置" });
  const speed = (rate: number) =>
    settings.getByRole("button", { name: rate + "×", exact: true });
  async function changeSpeed(current: number, next: number) {
    await button(device, "播报设置").click();
    await expect(speed(current)).toHaveAttribute("aria-pressed", "true");
    await speed(next).click();
    await expect(speed(next)).toHaveAttribute("aria-pressed", "true");
    await expect(speed(current)).toHaveAttribute("aria-pressed", "false");
    await settings.getByRole("button", { name: "完成", exact: true }).click();
    await expect(settings).toBeHidden();
  }
  try {
    for (const [i, p] of players.entries()) {
      await monitorMusic(p);
      await p.setViewportSize({ width: 390, height: 844 });
      // Record calls at the browser audio boundary. Never send test speech to
      // the user's speakers. All six players, actions and timers use the real API.
      await p.addInitScript((name) => {
        localStorage.setItem("tablio.nickname", name);
        const lines: string[] = [];
        const rates: number[] = [];
        Object.assign(window, { lines, rates });
        Object.defineProperty(window, "speechSynthesis", {
          value: {
            getVoices: () => [],
            cancel: () => {
              Reflect.deleteProperty(window, "finishOpening");
              Reflect.deleteProperty(window, "finishDawn");
            },
            speak: (utterance: SpeechSynthesisUtterance) => {
              lines.push(utterance.text);
              // The browser stores rate as a float32.
              rates.push(Number(utterance.rate.toFixed(2)));
              const finish = () =>
                utterance.onend?.call(utterance, {} as SpeechSynthesisEvent);
              if (utterance.text.startsWith("狼人请睁眼")) {
                Reflect.set(window, "finishOpening", finish);
              } else if (utterance.text.includes("昨晚")) {
                Reflect.set(window, "finishDawn", finish);
              } else finish();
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
        const setup = button(page, "播报设置");
        await expect(setup).toBeVisible();
        await capture(page, "00-online");
        await button(page, "线下同桌").click();
        await page.setViewportSize({ width: 320, height: 568 });
        await expect(setup).toBeInViewport({ ratio: 1 });
        await expect(button(page, "创建房间")).toBeInViewport({ ratio: 1 });
        await capture(page, "01-host-small");
        await setup.click();
        const dialog = page.getByRole("dialog", { name: "播报设置" });
        await dialog.getByRole("button", { name: "1.3×", exact: true }).click();
        await button(page, "试听").click();
        await expect.poll(() => rates(page)).toEqual([1.3]);
        await capture(page, "01-host-settings");
        await button(page, "完成").click();
        await expect(dialog).toBeHidden();
        await expect(setup).toContainText("1.3×");
        await page.setViewportSize({ width: 390, height: 844 });
        await capture(page, "01-create");
        await button(page, "创建房间").click();
      }
      await expect(p.locator("h2")).toHaveText(/^\d{6}$/);
    }
    await button(page, "试听").click();
    await expect.poll(() => rates(page)).toEqual([1.3, 1.3]);
    const hostPreviews = await spoken(page);
    await button(page, "房间设置").click();
    await page.getByRole("button", { name: /^播报设备/ }).click();
    await button(page, "2 号 · 橘子").click();
    await capture(page, "02-device");
    await button(page, "确认切换").click();
    await expect(button(device, "试听")).toBeVisible();
    await button(page, "完成").click();
    for (const p of players)
      if (p !== device) await expect(button(p, "播报设置")).toHaveCount(0);
    await button(device, "试听").click();
    await expect.poll(() => spoken(device)).toHaveLength(1);
    expect(await rates(device)).toEqual([1.15]);
    await changeSpeed(1.15, 1.3);
    await page.getByRole("button", { name: /配置板子/ }).click();
    await page.getByRole("tab", { name: "规则" }).click();
    await expect(
      page.getByRole("switch", { name: "女巫同夜可用两瓶药" }),
    ).toBeChecked();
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
    await expect(button(page, "播报设置")).toHaveCount(0);
    await expect.poll(() => rates(device)).toEqual([1.15, 1.3]);
    const dealLines = await spoken(device);
    await button(device, "重播提示").click();
    await expect
      .poll(() => spoken(device))
      .toEqual([...dealLines, dealLines.at(-1)]);
    expect(await rates(device)).toEqual([1.15, 1.3, 1.3]);
    await button(device, "静音").click();
    await button(device, "开启播报").click();
    await Promise.all(players.map((p) => button(p, "查看身份").click()));
    const roles = await Promise.all(players.map(roleName));
    const wolves = players.filter((_, i) => roles[i] === "普通狼人");
    expect(wolves).toHaveLength(2);
    const seer = players[roles.indexOf("预言家")],
      witch = players[roles.indexOf("女巫")];
    const seat = (p: Page) => players.indexOf(p) + 1;
    const victim = roles.indexOf("平民") + 1;
    async function checkWaiting(title: string, actors: Page[]) {
      await Promise.all(
        players
          .filter((p) => !actors.includes(p))
          .map(async (p) => {
            await phase(p, title, 3000);
            await expect(p.getByText(/请保持闭眼/)).toBeVisible();
            await expect(
              p.getByRole("button", {
                name: /^(开始行动|收起|收起行动|查看结果|查看身份)$/,
              }),
            ).toHaveCount(0);
            await expect(
              p.getByRole("group", { name: /^(对局座位|狼队频道|女巫用药)$/ }),
            ).toHaveCount(0);
            await expect(p.getByLabel("狼队消息")).toHaveCount(0);
            await expect(
              p.getByRole("dialog", { name: /^(我的身份|查验结果)$/ }),
            ).toHaveCount(0);
          }),
      );
    }
    await capture(seer, "05-role");
    await Promise.all(players.map(confirmIdentity));
    await phase(device, "天黑请闭眼");
    await capture(device, "06-night");
    await expect(button(device, "开始行动")).toHaveCount(0);
    await phase(device, "狼人请睁眼");
    await expect.poll(async () => (await music(device)).playing).toBe(1);
    for (const p of players)
      if (p !== device) expect((await music(p)).starts).toBe(0);
    await capture(device, "06-open");
    const opening = await spoken(device);
    expect(opening.at(-1)).toMatch(/^狼人请睁眼/);
    // A new speed applies to the next prompt, not the one still speaking.
    await changeSpeed(1.3, 1.5);
    for (const [width, height] of [
      [320, 568],
      [1280, 800],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(page.getByRole("status")).toBeInViewport({ ratio: 1 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBe(0);
      await capture(page, "06-open-" + width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(button(wolves[0], "开始行动")).toHaveCount(0);
    await expect(button(wolves[0], "查看身份")).toHaveCount(0);
    expect(await spoken(device)).toEqual(opening);
    await expect(device.locator("h1")).toHaveText("狼人请睁眼");
    await device.evaluate(() => Reflect.get(window, "finishOpening")());
    await phase(device, "狼人行动", 3000);
    await expect(
      device.locator("main > div").filter({ has: device.locator("h1") }),
    ).toContainText("0:12");
    await capture(device, "06-wait");
    await checkWaiting("狼人行动", wolves);
    await expect(button(wolves[0], "开始行动")).toBeInViewport({ ratio: 1 });
    await capture(wolves[0], "06-active");
    await capture(seer, "06-inactive");
    await expect(wolves[0].getByLabel("狼队消息")).toHaveCount(0);
    const choose = async (p: Page, action: string, n: number) => {
      await p
        .getByRole("group", { name: "对局座位" })
        .getByRole("button")
        .nth(n - 1)
        .click();
      await button(p, action + " " + n + " 号").click();
    };
    for (const wolf of wolves) {
      await button(wolf, "开始行动").click();
      await expect(identity(wolf)).toHaveCount(0);
    }
    await choose(wolves[0], "袭击", victim);
    await expect(
      wolves[1].getByRole("group", { name: "狼队频道" }),
    ).toContainText(seat(wolves[0]) + " → " + victim + " 号");
    await button(wolves[0], "跟我投").click();
    await expect(wolves[1].getByText(/号.*跟我投/)).toBeVisible();
    await capture(wolves[1], "07-wolves");
    await button(page, "对局菜单").click();
    await button(page, "暂停游戏").click();
    await phase(device, "游戏暂停");
    await expect
      .poll(async () => (await spoken(device)).at(-1))
      .toBe("游戏暂停。");
    await expect(wolves[1].getByText(/跟我投/)).toHaveCount(0);
    await button(page, "继续游戏").click();
    await expect
      .poll(async () => (await spoken(device)).at(-1))
      .toContain("狼人请睁眼，继续行动");
    await expect(wolves[1].getByLabel("狼队消息")).toHaveCount(0);
    await button(wolves[1], "开始行动").click();
    await expect(wolves[1].getByText(/号.*跟我投/)).toBeVisible();
    await choose(wolves[1], "袭击", victim);
    await phase(wolves[1], "狼人请闭眼", 3000);
    await expect(wolves[1].getByText(/跟我投/)).toHaveCount(0);
    await capture(wolves[1], "07-closed");
    await phase(seer, "预言家行动");
    await checkWaiting("预言家行动", [seer]);
    await button(seer, "开始行动").click();
    await expect(button(seer, "查看身份")).toBeVisible();
    await expect(identity(seer)).toHaveCount(0);
    await expect(button(seer, "不查验")).toHaveCount(0);
    await choose(seer, "查验", seat(wolves[1]));
    await checkWaiting("确认查验结果", [seer]);
    const resultDialog = seer.getByRole("dialog", { name: "查验结果" });
    await expect(resultDialog).toContainText(seat(wolves[1]) + " 号");
    await expect(resultDialog).toContainText("狼人阵营");
    await capture(seer, "08-seer");
    await button(seer, "知道了").click();
    await expect(resultDialog).toHaveCount(0);
    await expect(button(seer, "不查验")).toHaveCount(0);
    await phase(seer, "确认查验结果");
    const report = seer.getByText(/查验 \d+ 号 · 狼人/);
    await expect(report).toBeVisible();
    await expect(witch.getByText(/查验 \d+ 号/)).toHaveCount(0);
    await capture(seer, "08-result");
    await button(seer, "收起").click();
    await expect(report).toHaveCount(0);
    await button(seer, "查看结果").click();
    await expect(report).toBeVisible();
    await phase(seer, "预言家请闭眼");
    await expect(report).toHaveCount(0);
    await phase(witch, "女巫行动");
    await checkWaiting("女巫行动", [witch]);
    await button(witch, "开始行动").click();
    await expect(identity(witch)).toHaveCount(0);
    await expect(witch.getByText(/今晚遇袭/)).toContainText(victim + " 号");
    const finish = witch
      .getByRole("group", { name: "女巫用药" })
      .getByRole("button", { name: "完成", exact: true });
    await expect(finish).toBeDisabled();
    await capture(witch, "09-witch");
    const save = button(witch, "救 " + victim + " 号");
    await save.click();
    await expect(save).toHaveAttribute("aria-pressed", "true");
    await expect(finish).toBeEnabled();
    await witch
      .getByRole("group", { name: "对局座位" })
      .getByRole("button")
      .nth(seat(wolves[0]) - 1)
      .click();
    const draft = witch.getByText(/当前选择/);
    await expect(draft).toHaveText(
      "当前选择 · 救 " + victim + " 号 · 毒 " + seat(wolves[0]) + " 号",
    );
    await expect(seer.getByText(/当前选择/)).toHaveCount(0);
    await save.click();
    await expect(draft).toHaveText("当前选择 · 毒 " + seat(wolves[0]) + " 号");
    await capture(witch, "10-potion");
    await finish.click();
    await phase(device, "女巫请闭眼", 3000);
    await phase(device, "天亮请睁眼");
    await expect.poll(async () => (await music(device)).playing).toBe(0);
    await expect(device.getByRole("status")).not.toContainText("出局");
    await capture(device, "10-awake");
    await phase(device, "发表遗言");
    const dead = [victim, seat(wolves[0])].sort((a, b) => a - b);
    const dawn = spokenText("昨晚 " + dead.join(" 号、") + " 号出局。");
    await expect.poll(async () => (await spoken(device)).at(-1)).toBe(dawn);
    await capture(device, "11-dawn");
    async function endTurn(kind: string) {
      const line = page.getByRole("status").filter({ hasText: kind });
      await expect(line).toBeVisible();
      const n = Number((await line.innerText()).match(/请 (\d+) 号/)![1]);
      await expect(
        page.locator('button:has([aria-label="当前发言位"])'),
      ).toHaveAttribute("aria-label", new RegExp("^" + n + " 号"));
      await button(players[n - 1], "结束发言").click();
      await expect(page.getByRole("status")).not.toContainText(
        "请 " + n + " 号",
      );
    }
    // The first player finishes before the narrator has read both seats.
    // Keep reading the deaths and skip the now obsolete first speaker.
    const beforeSkip = await spoken(device);
    await endTurn("发表遗言");
    await expect(device.getByRole("status")).toContainText(
      "请 " + dead[1] + " 号发表遗言",
    );
    expect(await spoken(device)).toEqual(beforeSkip);
    expect(
      await device.evaluate(() => {
        const finish = Reflect.get(window, "finishDawn");
        if (!finish) return false;
        Reflect.deleteProperty(window, "finishDawn");
        finish();
        return true;
      }),
    ).toBe(true);
    await expect
      .poll(() => spoken(device))
      .toEqual([...beforeSkip, spokenText("请 " + dead[1] + " 号发表遗言。")]);
    await endTurn("发表遗言");
    await phase(page, "轮流发言");
    await expect(report).toHaveCount(0);
    await button(seer, "查看身份").click();
    await expect(identity(seer)).toContainText(/查验 \d+ 号 · 狼人/);
    await capture(seer, "12-speech");
    await closeIdentity(seer);
    await expect(report).toHaveCount(0);
    const wolf = wolves[1];
    await button(wolf, "查看身份").click();
    expect(await roleName(wolf)).toBe("普通狼人");
    await closeIdentity(wolf);
    await expect(button(wolf, "自爆")).toHaveCount(0);
    await button(wolf, "我的行动").click();
    await expect(button(wolf, "自爆")).toBeEnabled();
    await expect(identity(wolf)).toHaveCount(0);
    await button(wolf, "收起行动").click();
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
    await Promise.all(
      players.map(async (p) => {
        await expectResult(p, "好人阵营获胜", "所有狼人已出局");
        await expect(button(p, "重播结果")).toHaveCount(p === device ? 1 : 0);
      }),
    );
    await expect
      .poll(async () => (await spoken(device)).at(-1))
      .toContain("好人阵营获胜");
    await capture(device, "14-outcome");
    await Promise.all(players.map(viewReplay));
    await expect(
      page.getByRole("heading", { name: /好人阵营获胜/ }),
    ).toBeVisible();
    await capture(page, "14-result");
    const lines = await spoken(device);
    const recordedRates = await rates(device);
    expect(recordedRates).toEqual(
      lines.map((_, i) => (i === 0 ? 1.15 : i < opening.length ? 1.3 : 1.5)),
    );
    for (const p of players)
      if (p !== device)
        expect(await spoken(p)).toEqual(p === page ? hostPreviews : []);
    expect(lines.filter((l) => l.includes("天黑了"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("天亮了"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("玩家发言"))).toHaveLength(4);
    expect(lines.at(-1)).toMatch(/本局结束.*好人阵营获胜.*所有狼人已出局/);
    expect(lines.join("").match(/好人阵营获胜/g)).toHaveLength(1);
    const night = lines.slice(
      lines.findIndex((l) => l.includes("天黑了")),
      lines.findIndex((l) => l.includes("天亮了")) + 1,
    );
    expect(night.map((l) => l.split(/[，。]/)[0])).toEqual([
      "天黑了",
      "狼人请睁眼",
      "游戏暂停",
      "游戏继续",
      "狼人请闭眼",
      "预言家请睁眼",
      "预言家请确认查验结果",
      "预言家请闭眼",
      "女巫请睁眼",
      "女巫请闭眼",
      "天亮了",
    ]);
    expect(night.join("")).not.toMatch(
      /\d|跟我投|遇袭|毒药|解药|开枪|身份牌|队友|好人|出局/,
    );
    expect(lines.filter((l) => l.includes("昨晚"))).toEqual([dawn]);
    expect(lines.indexOf(dawn)).toBeGreaterThan(lines.indexOf(night.at(-1)!));
    expect(lines.join("")).not.toMatch(/遇袭|中毒|毒药|解药|刀口/);
    await writeFile(
      folder + "/round.json",
      JSON.stringify(
        { names, roles, victim, lines, rates: recordedRates },
        null,
        2,
      ),
    );
    await button(page, "再来一局").click();
    await expect(button(device, "试听")).toBeVisible();
    await button(device, "播报设置").click();
    await expect(speed(1.5)).toHaveAttribute("aria-pressed", "true");
    await settings.getByRole("button", { name: "完成", exact: true }).click();
    await button(device, "试听").click();
    await expect.poll(() => rates(device)).toEqual([...recordedRates, 1.5]);
  } finally {
    await Promise.all(players.slice(1).map((p) => p.close()));
  }
});
