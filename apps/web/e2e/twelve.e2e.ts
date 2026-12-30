import { expect, test, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";

const folder = "test-results/twelve";
const names = [
  "狮子",
  "橘子",
  "可乐",
  "小满",
  "阿岚",
  "团子",
  "小北",
  "芋圆",
  "椰子",
  "小雪",
  "阿夏",
  "果果",
];
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const phase = (p: Page, title: string) =>
  expect(p.locator("h1")).toHaveText(title, { timeout: 18000 });
const spoken = (p: Page) =>
  p.evaluate(() => Reflect.get(window, "lines") as string[]);

async function capture(p: Page, file: string) {
  await p.evaluate(() => window.scrollTo(0, 0));
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBe(0);
  await p.screenshot({
    path: folder + "/" + file + ".png",
    fullPage: true,
    animations: "disabled",
  });
}

async function checkSeats(p: Page, name: string) {
  const tiles = p.getByRole("group", { name }).getByRole("button");
  await expect(tiles).toHaveCount(12);
  const rows = await tiles.evaluateAll(
    (els) => new Set(els.map((el) => el.getBoundingClientRect().top)).size,
  );
  expect(rows).toBe(2);
  await expect(tiles.last()).toBeInViewport({ ratio: 1 });
}

test("12 人线下标准局 · 默认上警、退水、警长票权、次夜猎人和复盘", async ({
  page,
  browser,
}) => {
  test.setTimeout(175000);
  const players = [
    page,
    ...(await Promise.all(names.slice(1).map(() => browser.newPage()))),
  ];
  const seat = (p: Page) => players.indexOf(p) + 1;
  const choose = async (p: Page, label: string, target: Page) => {
    await p
      .getByRole("group", { name: "对局座位" })
      .getByRole("button")
      .nth(seat(target) - 1)
      .click();
    await button(p, label + " " + seat(target) + " 号").click();
    if (label === "投票")
      await expect(
        p.getByText("已投 · " + seat(target) + " 号", { exact: true }),
      ).toBeVisible();
  };
  const everyone = async (group: Page[], label: string) =>
    Promise.all(group.map((p) => button(p, label).click()));
  async function speeches(count: number, kind: string) {
    const order: number[] = [];
    for (let i = 0; i < count; i++) {
      const line = page.getByRole("status").filter({ hasText: kind });
      await expect(line).toBeVisible();
      const n = Number((await line.innerText()).match(/请 (\d+) 号/)![1]);
      order.push(n);
      await button(players[n - 1], "结束发言").click();
      await expect(page.getByRole("status")).not.toContainText(
        "请 " + n + " 号",
      );
    }
    return order;
  }
  try {
    await Promise.all(
      players.map(async (p, i) => {
        p.setDefaultTimeout(6000);
        await p.setViewportSize({ width: 390, height: 844 });
        await p.addInitScript((name) => {
          localStorage.setItem("tablio.nickname", name);
          const lines: string[] = [];
          Object.assign(window, { lines });
          // Capture public prompts, with no device audio or clock overrides.
          Object.defineProperty(window, "speechSynthesis", {
            value: {
              getVoices: () => [],
              cancel: () => {},
              speak: (u: SpeechSynthesisUtterance) => {
                lines.push(u.text);
                u.onend?.call(u, {} as SpeechSynthesisEvent);
              },
            },
          });
        }, names[i]);
      }),
    );
    await page.goto("/");
    await button(page, "线下同桌").click();
    await button(page, "创建房间").click();
    await page.getByRole("button", { name: /配置板子/ }).click();
    await button(page, "12 人").click();
    await page.getByRole("tab", { name: "规则" }).click();
    await expect(page.getByRole("switch", { name: "警长竞选" })).toBeChecked();
    await capture(page, "01-rules");
    await page.getByRole("tab", { name: "计时" }).click();
    for (const [name, time] of [
      ["夜间行动", "5"],
      ["女巫", "5"],
      ["上警", "5"],
      ["退水", "4"],
      ["投票", "7"],
    ]) {
      await page.getByRole("spinbutton", { name, exact: true }).fill(time);
    }
    await button(page, "保存板子").click();
    await expect(page.getByText("12 人局 · 社交推理")).toBeVisible();
    for (const p of players.slice(1)) {
      await p.goto(page.url());
      await expect(button(p, "准备好了")).toBeVisible();
    }
    await everyone(players, "准备好了");
    await expect(button(page, "开始游戏")).toBeEnabled();
    await checkSeats(page, "房间座位");
    await capture(page, "02-ready");
    await button(page, "开始游戏").click();
    await everyone(players, "查看身份");
    const roles = await Promise.all(
      players.map((p) => p.locator("section h2").innerText()),
    );
    const group = (role: string) => players.filter((_, i) => roles[i] === role);
    const wolves = group("普通狼人"),
      villagers = group("平民");
    const [seer] = group("预言家"),
      [witch] = group("女巫"),
      [hunter] = group("猎人");
    expect(roles.slice().sort()).toEqual(
      [
        "预言家",
        "女巫",
        "猎人",
        "白痴",
        ...Array(4).fill("普通狼人"),
        ...Array(4).fill("平民"),
      ].sort(),
    );
    await everyone(players, "确认身份");
    const victim = villagers[0];
    async function night(first: boolean) {
      const pack = first ? wolves : wolves.slice(2);
      const target = first ? victim : hunter;
      const inspect = first ? wolves[1] : wolves[3];
      await phase(page, "天黑请闭眼");
      if (first) await capture(page, "03-night");
      await phase(page, "狼人行动");
      await everyone(pack, "身份与行动");
      await Promise.all(pack.map((w) => choose(w, "袭击", target)));
      const channel = pack[0]
        .getByText("狼队频道", { exact: true })
        .locator("..");
      for (const wolf of pack)
        await expect(channel).toContainText(
          seat(wolf) + " → " + seat(target) + " 号",
        );
      if (first) await capture(pack[0], "04-wolves");
      await phase(seer, "预言家行动");
      await button(seer, "身份与行动").click();
      await choose(seer, "查验", inspect);
      await phase(seer, "确认查验结果");
      await expect(
        seer.getByText("查验 " + seat(inspect) + " 号 · 狼人", { exact: true }),
      ).toBeVisible();
      if (first) await capture(seer, "05-seer");
      await phase(witch, "女巫行动");
      await button(witch, "身份与行动").click();
      await expect(witch.getByText(/今晚遇袭/)).toContainText(
        seat(target) + " 号",
      );
      if (first) {
        await choose(witch, "用毒药", wolves[0]);
        await expect(witch.getByText(/当前选择/)).toContainText("毒");
        await capture(witch, "06-witch");
      } else await button(witch, "不用药").click();
    }
    await night(true);
    await phase(page, "竞选警长");
    const candidates = [seer, wolves[1], victim];
    await everyone(candidates, "上警");
    await expect(victim.getByText("已报名竞选")).toBeVisible();
    await expect(page.getByText("存活 12 / 12")).toBeVisible();
    await checkSeats(page, "对局座位");
    await capture(victim, "07-nomination");
    await phase(page, "竞选发言");
    await capture(page, "08-campaign");
    expect((await speeches(3, "竞选宣言")).sort()).toEqual(
      candidates.map(seat).sort(),
    );
    await phase(victim, "退水确认");
    victim.once("dialog", (d) => d.accept());
    await button(victim, "退水").click();
    await expect(page.locator("aside")).toContainText(seat(victim) + " 号退水");
    await capture(page, "09-withdraw");
    await phase(page, "警长投票");
    for (const p of candidates) await expect(button(p, "弃票")).toHaveCount(0);
    const voters = players.filter((p) => !candidates.includes(p));
    await Promise.all(
      voters.map((p, i) => choose(p, "投票", i < 5 ? seer : wolves[1])),
    );
    await expect(page.locator("aside")).not.toContainText("昨夜出局");
    await capture(voters[0], "10-election");
    await phase(page, "发表遗言");
    const dead = [victim, wolves[0]].map(seat).sort((a, b) => a - b);
    await expect(page.locator("aside")).toContainText(
      dead.join("、") + " 号 昨夜出局",
    );
    await expect(page.locator("aside")).toContainText(
      seat(seer) + " 号当选警长",
    );
    await expect(page.getByText("查看票型 · 9 人")).toBeVisible();
    await capture(page, "11-dawn");
    expect(await speeches(2, "发表遗言")).toEqual(dead);
    async function discussion(alive: Page[]) {
      await phase(seer, "选择发言方向");
      if (alive.length === 10) await capture(seer, "12-direction");
      await button(seer, "从左开始").click();
      await phase(page, "轮流发言");
      const start = alive.indexOf(seer) + 1;
      const order = alive.slice(start).concat(alive.slice(0, start)).map(seat);
      await expect(
        page.locator('button:has([aria-label="当前发言位"])'),
      ).toHaveAttribute("aria-label", new RegExp("^" + order[0] + " 号"));
      expect(await speeches(alive.length, "玩家发言")).toEqual(order);
      await phase(page, "放逐投票");
    }
    const alive = players.filter((p) => !dead.includes(seat(p)));
    await discussion(alive);
    // Five ballots each. Only the sheriff's extra half vote breaks the tie.
    const rival = villagers[1];
    const majority = [
      seer,
      rival,
      ...alive.filter((p) => ![seer, rival, wolves[1]].includes(p)).slice(0, 3),
    ];
    await Promise.all(
      alive.map((p) =>
        choose(p, "投票", majority.includes(p) ? wolves[1] : rival),
      ),
    );
    await capture(seer, "13-vote");
    await phase(page, "发表遗言");
    await expect(page.locator("aside")).toContainText(
      "放逐投票 · " + seat(wolves[1]) + " 号被放逐",
    );
    await page.getByText("查看票型 · 10 人").click();
    await expect(
      page
        .locator("details[open] span")
        .filter({ hasText: new RegExp("→ " + seat(wolves[1]) + "$") }),
    ).toHaveCount(5);
    await expect(
      page
        .locator("details[open] span")
        .filter({ hasText: new RegExp("→ " + seat(rival) + "$") }),
    ).toHaveCount(5);
    await capture(page, "14-weight");
    expect(await speeches(1, "发表遗言")).toEqual([seat(wolves[1])]);
    await night(false);
    await phase(hunter, "开枪时刻");
    await phase(seer, "正在结算");
    await expect(seer.getByRole("status")).not.toContainText("开枪");
    await capture(hunter, "15-hunter");
    hunter.once("dialog", (d) => d.accept());
    await choose(hunter, "开枪", wolves[2]);
    const survivors = alive.filter(
      (p) => ![hunter, wolves[1], wolves[2]].includes(p),
    );
    await discussion(survivors);
    await Promise.all(
      survivors.map((p) =>
        p === wolves[3]
          ? button(p, "弃票").click()
          : choose(p, "投票", wolves[3]),
      ),
    );
    await phase(page, "本局结束");
    await expect(
      page.getByRole("heading", { name: /好人阵营获胜/ }),
    ).toBeVisible();
    await expect(page.locator("aside")).toContainText(
      seat(hunter) + " 号开枪带走 " + seat(wolves[2]) + " 号",
    );
    await expect(page.locator("aside")).toContainText("第 2 夜");
    await capture(page, "16-result");
    const lines = await spoken(page);
    for (const p of players.slice(1)) expect(await spoken(p)).toEqual([]);
    expect(lines.filter((l) => l.includes("是否上警"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("天黑了"))).toHaveLength(2);
    expect(lines.filter((l) => l.includes("天亮了"))).toHaveLength(2);
    expect(lines.join("")).not.toMatch(/守卫请|遇袭|毒药|解药|查验 \d/);
    const narration = lines.join("");
    expect(narration.indexOf("当选警长")).toBeGreaterThan(
      narration.indexOf("是否上警"),
    );
    expect(narration.indexOf("昨晚")).toBeGreaterThan(
      narration.indexOf("当选警长"),
    );
    await writeFile(
      folder + "/round.json",
      JSON.stringify(
        {
          names,
          roles,
          dead,
          sheriff: seat(seer),
          rival: seat(rival),
          exiled: seat(wolves[1]),
          lines,
        },
        null,
        2,
      ),
    );
    await button(page, "再来一局").click();
    await Promise.all(
      players.map((p) => expect(button(p, "准备好了")).toBeVisible()),
    );
    // Disband this test room before closing twelve clients at once.
    await button(page, "房间设置").click();
    await button(page, "解散房间").click();
    await button(page, "确认").click();
    await Promise.all(
      players.map((p) => expect(button(p, "创建房间")).toBeVisible()),
    );
  } finally {
    await Promise.all(players.slice(1).map((p) => p.close()));
  }
});
