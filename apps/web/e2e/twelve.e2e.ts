import { expect, test, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { spokenText } from "../src/narrator";
import {
  checkMatchSeats,
  confirmIdentity,
  details,
  expectResult,
  identity,
  recordSpeech,
  roleName,
  spoken,
  viewReplay,
} from "./match";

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
async function capture(p: Page, file: string) {
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBe(0);
  await p.screenshot({
    path: folder + "/" + file + ".png",
    fullPage: true,
    animations: "disabled",
  });
}

async function checkLobbySeats(p: Page) {
  const tiles = p.getByRole("group", { name: "房间座位" }).getByRole("button");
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
  const seats = (p: Page) => p.getByRole("group", { name: "对局座位" });
  const tile = (p: Page, target: Page) =>
    seats(p)
      .getByRole("button")
      .nth(seat(target) - 1);
  const chronicle = details(page).locator("aside");
  const choose = async (p: Page, label: string, target: Page) => {
    await tile(p, target).click();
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
        await recordSpeech(p);
        await p.addInitScript(
          (name) => localStorage.setItem("tablio.nickname", name),
          names[i],
        );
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
      ["夜间行动", "10"],
      ["女巫", "10"],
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
    await checkLobbySeats(page);
    await capture(page, "02-ready");
    await button(page, "开始游戏").click();
    await everyone(players, "查看身份");
    const roles = await Promise.all(players.map(roleName));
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
    await Promise.all(players.map(confirmIdentity));
    const victim = villagers[0];
    async function night(first: boolean) {
      const pack = first ? wolves : wolves.slice(2);
      const target = first ? victim : hunter;
      const inspect = first ? wolves[1] : wolves[3];
      // Only the second night follows a 20-second public vote review.
      await expect(page.locator("h1")).toHaveText("天黑请闭眼", {
        timeout: first ? 18000 : 26000,
      });
      await expect(
        page
          .locator("small")
          .filter({ hasText: first ? "第 1 夜" : "第 2 夜" }),
      ).toBeVisible();
      if (first) await capture(page, "03-night");
      await phase(page, "狼人行动");
      await everyone(pack, "开始行动");
      // The last vote closes the channel, so inspect the shared tally first.
      const early = pack.slice(0, -1);
      await Promise.all(early.map((w) => choose(w, "袭击", target)));
      const channel = pack[0].getByRole("group", { name: "狼队频道" });
      for (const wolf of early)
        await expect(channel).toContainText(
          seat(wolf) + " → " + seat(target) + " 号",
        );
      if (first) await capture(pack[0], "04-wolves");
      await choose(pack.at(-1)!, "袭击", target);
      await phase(page, "狼人请闭眼");
      await expect(channel).toHaveCount(0);
      await phase(seer, "预言家行动");
      await button(seer, "开始行动").click();
      await expect(button(seer, "查看身份")).toBeVisible();
      await expect(identity(seer)).toHaveCount(0);
      await expect(button(seer, "不查验")).toHaveCount(0);
      await expect(seer.getByText(/查验 \d+ 号 · 狼人/)).toHaveCount(0);
      await choose(seer, "查验", inspect);
      await phase(witch, "确认查验结果");
      const result = seer.getByRole("dialog", { name: "查验结果" });
      await expect(result).toContainText(first ? "第 1 夜" : "第 2 夜");
      await expect(result).toContainText(seat(inspect) + " 号");
      await expect(result).toContainText("狼人阵营");
      await expect(witch.getByRole("dialog", { name: "查验结果" })).toHaveCount(
        0,
      );
      await button(seer, "知道了").click();
      await expect(result).toHaveCount(0);
      await phase(seer, "确认查验结果");
      await expect(
        seer.getByText("查验 " + seat(inspect) + " 号 · 狼人", { exact: true }),
      ).toBeVisible();
      if (first) await capture(seer, "05-seer");
      await phase(witch, "女巫行动");
      await button(witch, "开始行动").click();
      await expect(witch.getByText(/今晚遇袭/)).toContainText(
        seat(target) + " 号",
      );
      if (first) {
        await tile(witch, wolves[0]).click();
        await expect(witch.getByText(/当前选择/)).toHaveText(
          "当前选择 · 毒 " + seat(wolves[0]) + " 号",
        );
        await capture(witch, "06-witch");
      } else {
        await button(witch, "不用药").click();
        await expect(witch.getByText(/当前选择/)).toHaveText(
          "当前选择 · 不用药",
        );
      }
      await witch
        .getByRole("group", { name: "女巫用药" })
        .getByRole("button", { name: "完成", exact: true })
        .click();
      await phase(page, "女巫请闭眼");
    }
    await night(true);
    await phase(page, "竞选警长");
    const candidates = [seer, wolves[1], victim];
    const raised = '[role="img"][aria-label="已上警"]';
    const withdrawn = '[role="img"][aria-label="已退水"]';
    await everyone(candidates, "上警");
    await expect(victim.getByText("已报名竞选")).toBeVisible();
    await expect(tile(victim, victim).locator(raised)).toBeVisible();
    await expect(seats(victim).locator(raised)).toHaveCount(1);
    await expect(seats(hunter).locator(raised)).toHaveCount(0);
    await expect(page.getByText("存活 12/12")).toBeVisible();
    await checkMatchSeats(page, 12);
    await capture(victim, "07-nomination");
    await phase(page, "竞选发言");
    await expect(seats(hunter).locator(raised)).toHaveCount(3);
    // Cancel a real history traversal during a speech, then finish the same election.
    const roomUrl = page.url();
    const [prompt] = await Promise.all([
      page.waitForEvent("dialog").then(async (dialog) => {
        await dialog.dismiss();
        return dialog;
      }),
      page.goBack(),
    ]);
    expect(prompt.type()).toBe("confirm");
    expect(prompt.message()).toContain("返回");
    expect(prompt.message()).toContain("对局");
    await expect(page).toHaveURL(roomUrl);
    await phase(page, "竞选发言");
    await expect(seats(page).locator(raised)).toHaveCount(3);
    for (const candidate of candidates)
      await expect(tile(page, candidate).locator(raised)).toBeVisible();
    await capture(page, "08-campaign");
    expect((await speeches(3, "竞选宣言")).sort()).toEqual(
      candidates.map(seat).sort(),
    );
    await phase(victim, "退水确认");
    victim.once("dialog", (d) => d.accept());
    await button(victim, "退水").click();
    await expect(chronicle).toContainText(seat(victim) + " 号退水");
    await expect(seats(page).locator(raised)).toHaveCount(2);
    const greyHand = tile(page, victim).locator(withdrawn);
    await expect(greyHand).toBeVisible();
    await expect(greyHand).toHaveCSS("color", "rgb(194, 196, 206)");
    await capture(page, "09-withdraw");
    await phase(page, "警长投票");
    expect((await spoken(page)).join("")).not.toMatch(/昨晚|平安夜|出局/);
    for (const p of candidates) await expect(button(p, "弃票")).toHaveCount(0);
    const voters = players.filter((p) => !candidates.includes(p));
    await Promise.all(
      voters.map((p, i) => choose(p, "投票", i < 5 ? seer : wolves[1])),
    );
    await expect(chronicle).not.toContainText("昨夜出局");
    await expect(tile(voters[0], victim).locator(withdrawn)).toBeVisible();
    await capture(voters[0], "10-election");
    await phase(page, "发表遗言");
    const dead = [victim, wolves[0]].map(seat).sort((a, b) => a - b);
    const firstDawn = spokenText("昨晚 " + dead.join(" 号、") + " 号出局。");
    await expect
      .poll(async () => (await spoken(page)).join(""))
      .toContain(firstDawn);
    await expect(chronicle).toContainText(dead.join("、") + " 号 昨夜出局");
    await expect(chronicle).toContainText(seat(seer) + " 号当选警长");
    await expect(seats(page).locator(raised + ", " + withdrawn)).toHaveCount(0);
    await expect(tile(page, seer)).toHaveAttribute("aria-label", /警长/);
    await expect(page.getByText("查看票型 · 9 人")).toBeVisible();
    await capture(page, "11-dawn");
    expect(await speeches(2, "发表遗言")).toEqual(dead);
    const days = chronicle.locator("summary").filter({ hasText: /^第 \d+ 天/ });
    const firstVote = chronicle
      .locator("li details")
      .filter({ hasText: "查看票型 · 10 人" });
    const ballots = firstVote.getByLabel("投票分组");
    const shot = chronicle.getByText(
      seat(hunter) + " 号开枪带走 " + seat(wolves[2]) + " 号",
      { exact: true },
    );
    async function discussion(alive: Page[]) {
      await phase(seer, "选择发言方向");
      if (alive.length === 10) await capture(seer, "12-direction");
      await button(seer, "从左开始").click();
      await phase(page, "轮流发言");
      if (alive.length < 10) {
        await expect(days).toHaveText(["第 2 天", "第 1 天"]);
        await expect(shot).toBeVisible();
        await expect(firstVote).toBeHidden();
      }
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
    const voteFor = (p: Page) => (majority.includes(p) ? wolves[1] : rival);
    await Promise.all(alive.map((p) => choose(p, "投票", voteFor(p))));
    await capture(seer, "13-vote");
    await phase(page, "发表遗言");
    await expect(chronicle).toContainText(
      "放逐投票 · " + seat(wolves[1]) + " 号被放逐",
    );
    await firstVote.locator("summary").click();
    await expect(ballots).toBeVisible();
    await expect(ballots.locator("dd:last-child")).toHaveText(["5 人", "5 人"]);
    await capture(page, "14-weight");
    expect(await speeches(1, "发表遗言")).toEqual([seat(wolves[1])]);
    await phase(page, "入夜倒计时");
    await expect(
      page.locator("small").filter({ hasText: "第 1 天" }),
    ).toBeVisible();
    await expect(page.getByText(/^0:(20|1\d)$/)).toBeVisible();
    await expect(ballots).toBeVisible();
    await expect(button(seer, "弃票")).toHaveCount(0);
    await expect(button(wolves[2], "开始行动")).toHaveCount(0);
    expect(
      (await spoken(page)).filter((l) => l.includes("天黑了")),
    ).toHaveLength(1);
    await capture(page, "14-dusk");
    await night(false);
    await phase(hunter, "开枪时刻");
    await phase(seer, "正在结算");
    const secondDawn = spokenText("昨晚 " + seat(hunter) + " 号出局。");
    await expect
      .poll(async () => (await spoken(page)).join(""))
      .toContain(secondDawn);
    expect((await spoken(page)).join("")).not.toMatch(/猎人|开枪/);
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
    await expectResult(page, "好人阵营获胜", "所有狼人已出局");
    await capture(page, "16-outcome");
    await viewReplay(page);
    await expect(
      page.getByRole("heading", { name: /好人阵营获胜/ }),
    ).toBeVisible();
    await expect(chronicle).toContainText("第 2 夜");
    await expect(days).toHaveText(["第 1 天", "第 2 天"]);
    await expect(firstVote).toBeVisible();
    await expect(shot).toBeVisible();
    await checkMatchSeats(page, 12);
    await capture(page, "16-result");
    // Folding the first day must leave the second day and night reports alone.
    await days.first().click();
    await expect(firstVote).toBeHidden();
    await expect(shot).toBeVisible();
    await expect(chronicle.getByText(/^第 1 夜 ·/)).toBeVisible();
    await days.first().click();
    await firstVote.locator("summary").click();
    const targets = [wolves[1], rival].sort((a, b) => seat(a) - seat(b));
    await expect(ballots.locator("dt")).toHaveText(
      targets.map((p) => "投给 " + seat(p) + " 号"),
    );
    await expect(ballots.locator("dd:last-child")).toHaveText(["5 人", "5 人"]);
    for (const [index, target] of targets.entries()) {
      const group = ballots.locator(":scope > div").nth(index);
      await expect(group.locator("dd span")).toHaveText(
        alive.filter((p) => voteFor(p) === target).map((p) => String(seat(p))),
      );
    }
    await firstVote.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(ballots).toBeInViewport({ ratio: 1 });
    await checkMatchSeats(page, 12);
    await capture(page, "17-groups");
    const finalVote = chronicle
      .locator("li details")
      .filter({ hasText: "查看票型 · 7 人" });
    await finalVote.locator("summary").click();
    await expect(finalVote.locator("dt")).toHaveText([
      "投给 " + seat(wolves[3]) + " 号",
      "弃票",
    ]);
    await expect(finalVote.locator("dd:last-child")).toHaveText([
      "6 人",
      "1 人",
    ]);
    await expect(finalVote.locator("dd span").last()).toHaveText(
      String(seat(wolves[3])),
    );
    const lines = await spoken(page);
    for (const p of players.slice(1)) expect(await spoken(p)).toEqual([]);
    expect(lines.filter((l) => l.includes("是否上警"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("天黑了"))).toHaveLength(2);
    expect(lines.filter((l) => l.includes("天亮了"))).toHaveLength(2);
    const narration = lines.join("");
    expect(narration).not.toMatch(
      /守卫请|遇袭|中毒|毒药|解药|刀口|查验\s*[一二三四五六七八九十\d]/,
    );
    expect(narration.match(/昨晚[^。]*。/g)).toEqual([firstDawn, secondDawn]);
    expect(narration.indexOf("当选警长")).toBeGreaterThan(
      narration.indexOf("是否上警"),
    );
    expect(narration.indexOf(firstDawn)).toBeGreaterThan(
      narration.indexOf("当选警长"),
    );
    expect(narration.indexOf(secondDawn)).toBeGreaterThan(
      narration.lastIndexOf("天亮了"),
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
