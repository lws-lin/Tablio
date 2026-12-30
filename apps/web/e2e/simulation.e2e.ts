import { test, expect, type Page } from "@playwright/test";
import { nineSeatRolls } from "../../../packages/games/werewolf/src/nine-seat.fixture";
import {
  checkMatchSeats,
  closeIdentity,
  confirmIdentity,
  details,
  identity,
  expectResult,
  recordSpeech,
  resultDialog,
  spoken,
  viewReplay,
} from "./match";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const phase = (page: Page, name: string) =>
  expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
const seatsFor = (page: Page) =>
  page.getByRole("group", { name: "对局座位" }).getByRole("button");

// Manual steps determine how long each spoken instruction lasts.
test.beforeEach(async ({ page }) => recordSpeech(page, false));

async function expectIdentity(
  page: Page,
  name: string,
  camp: "good" | "wolves",
) {
  const dialog = identity(page);
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => el.matches("dialog:modal"))).toBe(true);
  const card = dialog.getByRole("group", { name: "我的身份牌" });
  await expect(card).toHaveAttribute("data-camp", camp);
  await expect(
    card.getByRole("heading", { name, level: 2, exact: true }),
  ).toBeVisible();
  await expect(card.locator("svg")).toBeVisible();
}

// Preserve the original first-night save without a random poison victim.
async function saveSinglePotionRules(page: Page) {
  await page.getByRole("tab", { name: "规则" }).click();
  await page.getByRole("switch", { name: "女巫同夜可用两瓶药" }).uncheck();
  await button(page, "保存板子").click();
}

async function capture(page: Page, name: string) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/simulation/" + name + ".png",
    animations: "disabled",
    fullPage: !(await page.getByRole("dialog").isVisible()),
  });
}

test("开发大厅进入模拟，指定身份、切换视角、暂停手动查验和全员托管复盘", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(button(page, "单人模拟")).toBeVisible();
  await capture(page, "lobby");
  await button(page, "单人模拟").click();
  await phase(page, "单人模拟");
  await button(page, "预言家").click();
  await capture(page, "setup");
  // Keep the rematch short enough to let an unconfirmed selection time out.
  await page.getByRole("button", { name: /配置板子/ }).click();
  await page.getByRole("tab", { name: "计时" }).click();
  await page
    .getByRole("spinbutton", { name: "夜间行动", exact: true })
    .fill("2");
  await button(page, "保存板子").click();
  await button(page, "开始模拟").click();
  await button(page, "暂停").click();
  await button(page, "翻开身份牌").click();
  await expectIdentity(page, "预言家", "good");
  await capture(page, "identity-deal");
  await confirmIdentity(page);
  await expect(identity(page)).toHaveCount(0);
  await button(page, "下一阶段").click();
  await phase(page, "夜间行动");
  await button(page, "全员托管").click();
  await expect(button(page, "查验")).toHaveCount(0);
  await expect(button(page, "不查验")).toHaveCount(0);
  await button(page, "取消托管").click();
  await expect(button(page, "查验")).toBeDisabled();
  await expect(button(page, "不查验")).toHaveCount(0);
  await expect(button(page, "查看身份")).toBeVisible();
  await page.getByRole("button", { name: /^2 号 · 玩家2/ }).click();
  await button(page, "查验 2 号").click();
  const result = page.getByRole("dialog", { name: "查验结果" });
  await expect(result).toContainText("2 号");
  await expect(result).toContainText(/好人阵营|狼人阵营/);
  await button(page, "知道了").click();
  await expect(button(page, "不查验")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^3 号 · 玩家3/ }),
  ).toBeDisabled();
  await capture(page, "action");
  await button(page, "查看结果").click();
  await expect(result).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(result).toHaveCount(0);
  await expect(button(page, "查看结果")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(button(page, "查看身份")).toBeVisible();
  await button(page, "1 号视角").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).not.toContainText("预言家");
  await dialog.getByRole("button", { name: /切换至 2 号/ }).click();
  await expect(button(page, "2 号视角")).toBeVisible();
  await expect(page.getByText("已查验 2 号")).toHaveCount(0);
  await expect(button(page, "查看结果")).toHaveCount(0);
  await expect(button(page, "不查验")).toHaveCount(0);
  await button(page, "下一阶段").click();
  await phase(page, "女巫行动");
  await button(page, "上帝视角").click();
  await expect(
    dialog.getByRole("button", { name: /切换至 .* 号/ }),
  ).toHaveCount(6);
  await expect(dialog.getByRole("list")).toContainText("查验 2 号");
  await expect(dialog.getByRole("list")).toContainText("袭击");
  await capture(page, "overview");
  await dialog.getByRole("button", { name: "切换至 1 号 · 预言家" }).click();
  await button(page, "查看身份").click();
  await expectIdentity(page, "预言家", "good");
  await expect(
    identity(page).getByText(/查验 2 号 · (好人|狼人)/),
  ).toBeVisible();
  await closeIdentity(page);
  await button(page, "全员托管").click();
  for (const n of [1, 2, 5, 10, 30])
    await button(page, "计时速度 " + n + " 倍").click();
  await button(page, "继续").click();
  await expectResult(page);
  await viewReplay(page);
  await capture(page, "result");
  await button(page, "再来一局").click();
  await phase(page, "查收身份牌");
  await button(page, "暂停").click();
  await button(page, "翻开身份牌").click();
  await expectIdentity(page, "预言家", "good");
  await confirmIdentity(page);
  await button(page, "下一阶段").click();
  await phase(page, "夜间行动");
  await seatsFor(page).nth(1).click();
  await expect(button(page, "查验 2 号")).toBeEnabled();
  await expect(button(page, "不查验")).toHaveCount(0);
  await expect(button(page, "下一阶段")).toHaveCount(0);
  await button(page, "继续").click();
  // The simulated witch acts automatically 1.5 seconds into the turn.
  await expect
    .poll(() => page.locator("h1").textContent(), {
      intervals: [100],
    })
    .toBe("女巫行动");
  await button(page, "暂停").click();
  await expect(page.getByText(/第 1 夜 · 超时未查验/)).toBeVisible();
  await expect(result).toHaveCount(0);
  await expect(button(page, "查看结果")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^2 号 · 玩家2/ }),
  ).toBeDisabled();
  page.once("dialog", (d) => d.accept());
  await button(page, "返回配置").click();
  await phase(page, "单人模拟");
  await button(page, "大厅").click();
  await phase(page, "游戏大厅");
});

test("十一人竞选改选、退水，举手与发言角标不挤动头像", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/simulate?mode=online");
  await button(page, "11 人局").click();
  await button(page, "平民").click();
  await button(page, "开始模拟").click();
  await button(page, "暂停").click();
  for (const step of ["夜间行动", "女巫行动", "竞选警长"]) {
    await button(page, "下一阶段").click();
    await phase(page, step);
  }
  const layout = await checkMatchSeats(page, 11);
  const raised = page.getByRole("img", { name: "已上警" });
  await button(page, "上警").click();
  await expect(raised).toHaveCount(1);
  await button(page, "不上警").click();
  await expect(raised).toHaveCount(0);
  await button(page, "上警").click();
  await button(page, "下一阶段").click();
  await phase(page, "竞选发言");
  await expect(raised).toHaveCount(3);
  page.once("dialog", (d) => d.accept());
  await button(page, "退水").click();
  await expect(raised).toHaveCount(2);
  await expect(seatsFor(page).first()).toHaveAccessibleName(/已退水/);
  await expect(page.getByRole("img", { name: "当前发言位" })).toBeVisible();
  expect(await checkMatchSeats(page, 11)).toEqual(layout);
  await capture(page, "election-11");
});

test("模拟局浏览器后退可取消，再次后退确认回到原大厅，不拦截后续导航", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Keep a distinct page before the lobby to detect duplicate history entries.
  await page.goto("/simulate?mode=local");
  await button(page, "大厅").click();
  await phase(page, "游戏大厅");
  await button(page, "单人模拟").click();
  await button(page, "17 人局").click();
  await button(page, "开始模拟").click();
  await button(page, "暂停").click();
  await button(page, "下一阶段").click();
  await phase(page, "夜间行动");
  const layout = await checkMatchSeats(page, 17);

  const prompts: { type: string; message: string }[] = [];
  page.on("dialog", async (dialog) => {
    prompts.push({ type: dialog.type(), message: dialog.message() });
    if (prompts.length === 2) await dialog.accept();
    else await dialog.dismiss();
  });
  await page.goBack({ waitUntil: "commit" });
  await expect.poll(() => prompts.length).toBe(1);
  expect(prompts[0].type).toBe("confirm");
  expect(prompts[0].message).toContain("返回");
  expect(prompts[0].message).toContain("模拟");
  await expect(page).toHaveURL("/simulate?mode=online");
  await phase(page, "夜间行动");
  await expect(button(page, "继续")).toBeEnabled();
  expect(await checkMatchSeats(page, 17)).toEqual(layout);

  await page.goBack({ waitUntil: "commit" });
  await phase(page, "游戏大厅");
  await expect(page).toHaveURL("/");
  expect(prompts).toEqual([prompts[0], prompts[0]]);
  await page.goBack();
  await expect(page).toHaveURL("/simulate?mode=local");
  await phase(page, "单人模拟");
  await expect(button(page, "线下同桌")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(prompts).toHaveLength(2);
});

test("线上九人局连续三夜手动查验，倍速和上帝视角都不会跳过验人", async ({
  page,
}) => {
  await page.setViewportSize({ width: 677, height: 760 });
  await page.goto("/simulate?mode=online");
  await button(page, "9 人局").click();
  await page.getByRole("button", { name: /配置板子/ }).click();
  await saveSinglePotionRules(page);
  await button(page, "预言家").click();
  await page.evaluate((draws) => {
    localStorage.setItem("tablio.nickname", "狮子");
    Math.random = () => draws.shift() ?? 0;
  }, nineSeatRolls());
  await button(page, "开始模拟").click();
  await button(page, "翻开身份牌").click();
  await confirmIdentity(page);
  await phase(page, "夜间行动");
  const seats = seatsFor(page);
  const expectDirectChoice = async () => {
    await expect(button(page, "查看身份")).toBeVisible();
    await expect(page.getByRole("heading", { name: "预言家" })).toHaveCount(0);
    await expect(button(page, "查验")).toBeInViewport({ ratio: 1 });
    await expect(button(page, "查验")).toBeDisabled();
    await expect(button(page, "不查验")).toHaveCount(0);
    await expect(seats.first()).toBeDisabled();
  };
  const inspect = async (n: number) => {
    await seats.nth(n - 1).click();
    await expect(button(page, "下一阶段")).toHaveCount(0);
    const confirm = button(page, "查验 " + n + " 号");
    await expect(confirm).toBeEnabled();
    await expect(confirm).toBeInViewport({ ratio: 1 });
    if (n === 3) await capture(page, "seer-confirm");
    await confirm.click();
    const result = page.getByRole("dialog", { name: "查验结果" });
    await expect(result).toContainText(n + " 号 · 玩家" + n);
    await expect(result).toContainText(n === 3 ? "好人阵营" : "狼人阵营");
    await expect(result).toBeInViewport({ ratio: 1 });
    if (n === 8) {
      // At 60× a full 30-second turn takes just half a second.
      await page.waitForTimeout(700);
      await expect(result).toBeVisible();
    }
    await capture(page, "seer-result-" + n);
    await button(page, "知道了").click();
    if (n === 5) {
      await expect(
        page.getByText("已查验 " + n + " 号", { exact: true }),
      ).toBeVisible();
      await expect(button(page, "不查验")).toHaveCount(0);
      await expect(confirm).toHaveCount(0);
      await expect(seats.nth(n - 1)).toBeDisabled();
      await expect(seats.nth(7)).toBeDisabled();
    }
  };
  await expectDirectChoice();
  await expect(seats.nth(2)).toBeEnabled();
  // Let every other night actor submit before the seer. Pause to prove
  // that the last inspection itself changes the phase without a clock tick.
  await expect(page.getByText(/^0:2[0-8]$/)).toBeVisible();
  await button(page, "暂停").click();
  await checkMatchSeats(page, 9);
  await capture(page, "seer-choice");
  await inspect(3);
  await expect(button(page, "查看身份")).toBeVisible();
  await phase(page, "女巫行动");
  await expect(page.getByText(/第 1 夜 · 查验已结算/)).toBeVisible();
  await expect(button(page, "查验")).toHaveCount(0);
  await expect(button(page, "不查验")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  const advance = button(page, "下一阶段");
  const dusk = page.getByRole("heading", { name: "入夜倒计时", exact: true });
  for (let i = 0; i < 25 && !(await dusk.isVisible()); i++)
    await advance.click();
  await expect(dusk).toBeVisible();
  await expect(
    page.locator("small").filter({ hasText: "第 1 天" }),
  ).toBeVisible();
  await expect(page.getByText("0:20", { exact: true })).toBeVisible();
  await expect(details(page)).toContainText("放逐投票 · 6 号被放逐");
  await expect(button(page, "弃票")).toHaveCount(0);
  await expect(button(page, "去查验")).toHaveCount(0);
  await expect(
    seats.and(page.getByRole("button", { disabled: true })),
  ).toHaveCount(9);
  await capture(page, "dusk");
  await advance.click();
  await phase(page, "夜间行动");
  await expect(page.getByText(/第 2 夜 · 轮到你查验/)).toBeVisible();
  await expect(button(page, "去查验")).toBeVisible();
  await capture(page, "seer-night-2");
  await button(page, "上帝视角").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "去查验" })
    .click();
  await expectDirectChoice();
  await inspect(5);

  await page.setViewportSize({ width: 390, height: 844 });
  const region = details(page);
  const history = region.locator("aside");
  const dates = history.locator("summary").filter({ hasText: /^第 \d+ 天$/ });
  const first = history.getByText("第 1 天", { exact: true });
  const second = history.getByText("第 2 天", { exact: true });
  const day1 = first.locator("..").locator("ol");
  const day2 = second.locator("..").locator("ol");
  await advance.click();
  await phase(page, "女巫行动");
  await advance.click();
  await expect(dates).toHaveText(["第 2 天", "第 1 天"]);
  await expect(day1).toBeHidden();
  await expect(day2).toBeVisible();
  await second.click();
  await expect(day2).toBeHidden();
  await advance.click();
  await expect(day2).toContainText("3 号开枪带走 4 号");
  await expect(day2).toBeHidden();
  const fixedSeats = await checkMatchSeats(page, 9);
  await second.click();
  await first.click();
  await expect(day1).toBeVisible();
  await expect(day2).toBeVisible();
  const ballot = day1.getByText("查看票型 · 9 人", { exact: true });
  const groups = day1.locator('dl[aria-label="投票分组"]');
  await ballot.click();
  await expect(groups).toBeVisible();
  await expect(groups.locator("dt")).toHaveText([
    "投给 1 号",
    "投给 6 号",
    "弃票",
  ]);
  await expect(groups.locator("dd:last-child")).toHaveText([
    "1 人",
    "7 人",
    "1 人",
  ]);
  const voters = groups.locator("dd:first-of-type");
  await expect(voters.nth(0).locator("span")).toHaveText(["6"]);
  await expect(voters.nth(1).locator("span")).toHaveText([
    "2",
    "3",
    "4",
    "5",
    "7",
    "8",
    "9",
  ]);
  await expect(voters.nth(2).locator("span")).toHaveText(["1"]);
  await second.click();
  await expect(day2).toBeHidden();
  await groups.scrollIntoViewIfNeeded();
  await expect(groups).toBeInViewport({ ratio: 1 });
  expect(await checkMatchSeats(page, 9)).toEqual(fixedSeats);
  await capture(page, "history-votes");
  await second.click();
  await ballot.click();
  await expect(groups).toBeHidden();
  await expect(day1).toBeVisible();
  await expect(day2).toBeVisible();
  expect(await checkMatchSeats(page, 9)).toEqual(fixedSeats);
  await capture(page, "history-days");
  await first.click();

  for (const n of [1, 2, 5, 10, 30])
    await button(page, "计时速度 " + n + " 倍").click();
  await button(page, "继续").click();
  await expect(page.getByText(/第 3 夜 · 等你查验/)).toBeVisible({
    timeout: 10000,
  });
  await page.setViewportSize({ width: 320, height: 690 });
  await expect(dates).toHaveText(["第 2 天", "第 1 天"]);
  await expect(day2.locator("li")).toHaveCount(3);
  await expect(day1).toBeHidden();
  await expectDirectChoice();
  await checkMatchSeats(page, 9);
  await expect(seats.nth(2)).toBeDisabled();
  await capture(page, "seer-night-3");
  await inspect(8);
  const dialog = await expectResult(
    page,
    "狼人阵营获胜",
    "神职或平民已全部出局",
  );
  const announcement = "本局结束。狼人阵营获胜。神职或平民已全部出局。";
  await expect.poll(() => spoken(page)).toEqual([announcement]);
  await capture(page, "result-dialog-mobile");
  await page.setViewportSize({ width: 1280, height: 900 });
  await capture(page, "result-dialog-desktop");
  await dialog.getByRole("button", { name: "重播结果" }).click();
  await expect.poll(() => spoken(page)).toEqual([announcement, announcement]);
  await viewReplay(page);
  await phase(page, "本局结束");
  for (const result of ["3 号 · 好人", "5 号 · 狼人", "8 号 · 狼人"])
    await expect(
      page.getByText("1 号查验 " + result, { exact: true }),
    ).toHaveCount(1);
  await expect(page.getByText("第 3 夜 · 1 号 遇袭")).toHaveCount(1);
  await expect(dates).toHaveText(["第 1 天", "第 2 天", "第 3 天"]);
  await expect(history.locator("details[open] > ol")).toHaveCount(3);
  await capture(page, "seer-replay");

  await page.setViewportSize({ width: 320, height: 690 });
  const before = await checkMatchSeats(page, 9);
  const title = history.getByRole("heading", { name: "全局复盘" });
  await region.evaluate((el) => (el.scrollTop = 0));
  await expect(title).toBeInViewport();
  await region.hover();
  await page.mouse.wheel(0, await region.evaluate((el) => el.scrollHeight));
  await expect(title).not.toBeInViewport();
  await expect(history.getByRole("listitem").last()).toBeInViewport();
  expect(await region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await checkMatchSeats(page, 9)).toEqual(before);
  await button(page, "1 号视角").click();
  await page.getByRole("button", { name: /^切换至 8 号/ }).click();
  await expect(button(page, "8 号视角")).toBeVisible();
  await expect(title).toBeVisible();
  await expect(resultDialog(page)).toBeHidden();
  expect(await spoken(page)).toEqual([announcement, announcement]);
});

test("十二席分列，身份弹窗不移动座位，遮挡、收起与失焦不误选目标", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/simulate?mode=online");
  await button(page, "12 人局").click();
  await button(page, "预言家").click();
  await button(page, "开始模拟").click();
  await button(page, "暂停").click();
  await button(page, "下一阶段").click();
  await phase(page, "夜间行动");
  const viewer = button(page, "查看身份");
  const seats = seatsFor(page);
  const last = seats.last();
  await expect(viewer).toHaveAttribute("aria-haspopup", "dialog");
  const mobile = await checkMatchSeats(page, 12);
  await button(page, "本局规则").click();
  await expect(page.getByRole("dialog", { name: "本局规则" })).toBeVisible();
  await button(page, "知道了").click();
  expect(await checkMatchSeats(page, 12)).toEqual(mobile);
  await last.click();
  await expect(button(page, "查验 12 号")).toBeInViewport({ ratio: 1 });
  await capture(page, "table-12-mobile");
  await viewer.click();
  await expectIdentity(page, "预言家", "good");
  expect(await checkMatchSeats(page, 12)).toEqual(mobile);
  await capture(page, "identity-12");
  await page.keyboard.press("Escape");
  await expect(identity(page)).toHaveCount(0);
  await expect(viewer).toHaveAttribute("aria-expanded", "false");
  await expect(last).toHaveAttribute("aria-pressed", "true");
  expect(await checkMatchSeats(page, 12)).toEqual(mobile);

  await viewer.click();
  await expect(identity(page)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(identity(page)).toHaveCount(0);
  await expect(last).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(last).toBeEnabled();
  await expect(last).toHaveAttribute("aria-pressed", "false");
  await expect(identity(page)).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 820 });
  const desktop = await checkMatchSeats(page, 12);
  await seats.nth(5).click();
  const confirm = button(page, "查验 6 号");
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await capture(page, "table-12-desktop");
  await viewer.click();
  await expectIdentity(page, "预言家", "good");
  expect(await checkMatchSeats(page, 12)).toEqual(desktop);
  // A pointer over the opposite column hits the modal backdrop, not seat 12.
  const { left, right, top, bottom } = desktop[11];
  await page.mouse.click((left + right) / 2, (top + bottom) / 2);
  await expect(identity(page)).toHaveCount(0);
  await expect(last).toHaveAttribute("aria-pressed", "false");
  await expect(seats.nth(5)).toHaveAttribute("aria-pressed", "true");
  await confirm.click();
  await expect(page.getByRole("dialog", { name: "查验结果" })).toContainText(
    "6 号 · 玩家6",
  );
});

test("线上狼人和女巫不翻牌就能选人、狼聊和用药，白天技能独立可用", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/simulate?mode=online");
  await button(page, "9 人局").click();
  await page.getByRole("button", { name: /配置板子/ }).click();
  await saveSinglePotionRules(page);
  await button(page, "预言家").click();
  await page.evaluate((draws) => {
    Math.random = () => draws.shift() ?? 0;
  }, nineSeatRolls());
  await button(page, "开始模拟").click();
  await button(page, "暂停").click();
  await button(page, "下一阶段").click();
  const control = async (from: number, to: number) => {
    await button(page, from + " 号视角").click();
    await page
      .getByRole("button", { name: new RegExp("^切换至 " + to + " 号") })
      .click();
    await expect(button(page, to + " 号视角")).toBeVisible();
    await expect(button(page, "查看身份")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  };
  const seats = seatsFor(page);
  await control(1, 4);
  await expect(button(page, "袭击")).toBeDisabled();
  await expect(button(page, "空刀")).toBeEnabled();
  const chat = page.getByLabel("狼队消息");
  await expect(chat).toBeVisible();
  await seats.nth(1).click();
  await chat.fill("今晚选 2 号");
  await page.setViewportSize({ width: 320, height: 690 });
  await button(page, "查看身份").click();
  await expectIdentity(page, "普通狼人", "wolves");
  await capture(page, "identity-wolf");
  await closeIdentity(page);
  await expect(identity(page)).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(chat).toHaveValue("今晚选 2 号");
  await button(page, "发送").click();
  await expect(button(page, "袭击 2 号")).toBeInViewport({ ratio: 1 });
  await capture(page, "wolf-action");
  await button(page, "袭击 2 号").click();
  await expect(page.getByRole("group", { name: "狼队频道" })).toContainText(
    "4 → 2 号",
  );
  await control(4, 7);
  await expect(chat).toHaveCount(0);
  await expect(button(page, "空刀")).toHaveCount(0);
  await expect(page.getByText("本阶段无需行动")).toBeVisible();
  await button(page, "下一阶段").click();
  await phase(page, "女巫行动");
  await page.setViewportSize({ width: 320, height: 690 });
  const save = button(page, "救 2 号");
  await expect(save).toBeEnabled();
  await expect(button(page, "完成")).toBeDisabled();
  await expect(page.getByText("每晚限一瓶")).toBeVisible();
  await expect(seats.nth(6)).toBeDisabled();
  await save.click();
  await expect(save).toHaveAttribute("aria-pressed", "true");
  await seats.nth(3).click();
  await expect(save).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.getByText("当前选择 · 毒 4 号", { exact: true }),
  ).toBeVisible();
  await capture(page, "witch-action");
  await save.click();
  await expect(
    page.getByText("当前选择 · 救 2 号", { exact: true }),
  ).toBeVisible();
  await expect(seats.nth(3)).toHaveAttribute("aria-pressed", "false");
  await button(page, "完成").click();
  await phase(page, "轮流发言");
  await control(7, 4);
  await expect(button(page, "自爆")).toBeEnabled();
  await expect(chat).toHaveCount(0);
});

test("九人局女巫同夜救毒可独立改选、取消，仅最终选择计入复盘", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/simulate?mode=online");
  await button(page, "9 人局").click();
  await page.getByRole("button", { name: /配置板子/ }).click();
  await page.getByRole("tab", { name: "规则" }).click();
  const double = page.getByRole("switch", { name: "女巫同夜可用两瓶药" });
  await expect(double).toBeChecked();
  await double.scrollIntoViewIfNeeded();
  await capture(page, "witch-rule");
  await button(page, "保存板子").click();
  await button(page, "预言家").click();
  await page.evaluate((draws) => {
    Math.random = () => draws.shift() ?? 0;
  }, nineSeatRolls());
  await button(page, "开始模拟").click();
  await button(page, "暂停").click();
  await button(page, "下一阶段").click();
  await button(page, "1 号视角").click();
  await page.getByRole("button", { name: /^切换至 7 号/ }).click();
  await button(page, "下一阶段").click();
  await phase(page, "女巫行动");
  const seats = seatsFor(page);
  const save = button(page, "救 2 号");
  const draft = page.getByText(/当前选择/);
  await expect(seats.nth(6)).toBeDisabled();
  await expect(page.getByText("同夜可用两瓶")).toBeVisible();
  await save.click();
  await seats.nth(3).click();
  await expect(draft).toHaveText("当前选择 · 救 2 号 · 毒 4 号");
  await expect(save).toHaveAttribute("aria-pressed", "true");
  await expect(seats.nth(3)).toHaveAttribute("aria-pressed", "true");
  await capture(page, "witch-double");
  await seats.nth(4).click();
  await expect(draft).toHaveText("当前选择 · 救 2 号 · 毒 5 号");
  await seats.nth(4).click();
  await expect(draft).toHaveText("当前选择 · 救 2 号");
  await seats.nth(1).click();
  await expect(page.getByText("仍会中毒")).toBeVisible();
  await button(page, "不用药").click();
  await expect(draft).toHaveText("当前选择 · 不用药");
  await expect(button(page, "完成")).toBeEnabled();
  await seats.nth(3).click();
  await save.click();
  await save.click();
  await expect(draft).toHaveText("当前选择 · 毒 4 号");
  await save.click();
  await button(page, "查看身份").click();
  await expect(identity(page).getByText(/同夜可用两瓶药。/)).toBeVisible();
  await closeIdentity(page);
  await expect(draft).toHaveText("当前选择 · 救 2 号 · 毒 4 号");
  await button(page, "完成").click();
  await phase(page, "发表遗言");
  await button(page, "全员托管").click();
  await expect(draft).toHaveCount(0);
  for (const n of [1, 2, 5, 10, 30])
    await button(page, "计时速度 " + n + " 倍").click();
  await button(page, "继续").click();
  await expectResult(page);
  await viewReplay(page);
  await expect(page.getByText(/7 号女巫 · /)).toHaveText(
    "7 号女巫 · 救 2 号 · 毒 4 号",
  );
  await expect(page.getByText("4 号出局 · 中毒", { exact: true })).toHaveCount(
    1,
  );
});

test("十八席女巫用药时窄屏与桌面座位不移动，离开页面隐藏选择", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 660 });
  await page.goto("/simulate?mode=online");
  await button(page, "18 人局").click();
  await button(page, "女巫").click();
  await button(page, "开始模拟").click();
  await button(page, "暂停").click();
  await button(page, "下一阶段").click();
  await button(page, "下一阶段").click();
  const panel = page.getByRole("group", { name: "女巫用药" });
  const seats = seatsFor(page);
  const save = panel.getByRole("button", { name: /^救 \d+ 号$/ });
  const last = seats.nth(17);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: width === 320 ? 660 : 830 });
    await expect(seats.first()).toBeDisabled();
    const before = await checkMatchSeats(page, 18);
    await save.click();
    await last.click();
    await expect(last).toHaveAttribute("aria-pressed", "true");
    await expect(panel).toContainText(/救 \d+ 号 · 毒 18 号/);
    expect(await checkMatchSeats(page, 18)).toEqual(before);
    await capture(page, "witch-18-" + width);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(panel).toHaveCount(0);
    await expect(last).toHaveAttribute("aria-pressed", "false");
    await expect(last).toBeDisabled();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(last).toHaveAttribute("aria-pressed", "true");
    await button(page, "不用药").click();
    await expect(last).toHaveAttribute("aria-pressed", "false");
  }
});

test("线上骑士和白狼王不翻牌就能选人，白狼王不能带走队友", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 830 });
  await page.goto("/simulate?mode=online");
  await button(page, "9 人局").click();
  await page.getByRole("button", { name: /配置板子/ }).click();
  for (const change of ["减少普通狼人", "增加白狼王", "减少猎人", "增加骑士"])
    await button(page, change).click();
  await saveSinglePotionRules(page);
  await button(page, "骑士").click();
  await button(page, "开始模拟").click();
  await button(page, "暂停").click();
  for (let i = 0; i < 3; i++) await button(page, "下一阶段").click();
  await phase(page, "轮流发言");
  await expect(button(page, "查看身份")).toBeVisible();
  const seats = seatsFor(page);
  await expect(seats.first()).toBeDisabled();
  await seats.nth(1).click();
  await expect(button(page, "决斗 2 号")).toBeEnabled();
  await button(page, "上帝视角").click();
  await page.getByRole("button", { name: /切换至 .* 号 · 白狼王/ }).click();
  await expect(button(page, "自爆")).toBeEnabled();
  await expect(button(page, "查看身份")).toBeVisible();
  await expect(
    page
      .getByRole("group", { name: "对局座位" })
      .getByRole("button", { disabled: true }),
  ).toHaveCount(3);
  await seats.first().click();
  await expect(button(page, "自爆带人 1 号")).toBeEnabled();
});

test("线下平民闭眼等待，切换预言家和女巫操作后不残留按钮或查验结果", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/simulate?mode=local");
  await button(page, "平民").click();
  await button(page, "开始模拟").click();
  await button(page, "暂停").click();
  const next = async (name: string) => {
    await button(page, "下一阶段").click();
    await phase(page, name);
  };
  const switchTo = async (name: RegExp) => {
    await button(page, "上帝视角").click();
    const panel = page.getByRole("dialog", { name: "上帝视角" });
    await panel.getByRole("button", { name }).click();
    await expect(panel).toBeHidden();
  };
  const resting = async () => {
    await expect(button(page, "1 号视角")).toBeVisible();
    await expect(page.getByText(/请保持闭眼/)).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: /^(开始行动|收起|收起行动|查看结果|查看身份|去查验|不用药)$/,
      }),
    ).toHaveCount(0);
    await expect(seatsFor(page)).toHaveCount(0);
    await expect(page.getByText(/查验 \d+ 号/)).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "查验结果" })).toHaveCount(0);
  };
  await expect(page.getByRole("status")).toHaveText("请查看并确认身份。");
  await next("天黑请闭眼");
  await expect(page.getByRole("status")).toHaveText("天黑了，请闭眼。");
  await next("狼人请睁眼");
  await next("狼人行动");
  await resting();
  await next("狼人请闭眼");
  await next("预言家请睁眼");
  await next("预言家行动");
  await resting();
  await capture(page, "night-rest");
  await switchTo(/号 · 预言家$/);
  await button(page, "开始行动").click();
  await seatsFor(page).first().click();
  await button(page, "查验 1 号").click();
  const result = page.getByRole("dialog", { name: "查验结果" });
  await expect(result).toContainText("好人阵营");
  await button(page, "知道了").click();
  await phase(page, "确认查验结果");
  await button(page, "收起").click();
  await button(page, "查看结果").click();
  await expect(page.getByText("查验 1 号 · 好人")).toBeVisible();
  await switchTo(/^切换至 1 号 · 平民$/);
  await resting();
  await next("预言家请闭眼");
  await next("女巫请睁眼");
  await next("女巫行动");
  await resting();
  await switchTo(/号 · 女巫$/);
  await button(page, "开始行动").click();
  await button(page, "不用药").click();
  await expect(button(page, "完成")).toBeEnabled();
  await switchTo(/^切换至 1 号 · 平民$/);
  await resting();
  await next("女巫请闭眼");
});

test("线下倍速托管只播报一次本局结果", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/simulate?mode=local");
  await button(page, "5 人局").click();
  await expect(page.getByRole("button", { name: /配置板子/ })).toContainText(
    "屠边",
  );
  await page.evaluate(() => {
    Math.random = () => 0;
  });
  await button(page, "开始模拟").click();
  await button(page, "暂停").click();
  await button(page, "全员托管").click();
  for (const n of [1, 2, 5, 10, 30])
    await button(page, "计时速度 " + n + " 倍").click();
  const initial = await spoken(page);
  await button(page, "继续").click();
  await expectResult(page, "狼人阵营获胜", "神职或平民已全部出局");
  await viewReplay(page);
  const lines = (await spoken(page)).slice(initial.length);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain("本局结束。狼人阵营获胜。神职或平民已全部出局。");
});

test("线下十八席，定制规则，逐步推进主持口令，窄屏和桌面可接管最后一席", async ({
  page,
}) => {
  const connections: string[] = [];
  page.on("request", (r) => {
    if (/\/(socket\.io|api)\//.test(r.url())) connections.push(r.url());
  });
  page.on("websocket", (ws) => {
    if (ws.url().includes("/socket.io/")) connections.push(ws.url());
  });
  await page.setViewportSize({ width: 320, height: 660 });
  await page.goto("/simulate?mode=local");
  await expect(button(page, "线下同桌")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button(page, "18 人局").click();
  await button(page, "守卫").click();
  await button(page, "5 人局").click();
  await expect(button(page, "随机")).toHaveAttribute("aria-pressed", "true");
  await button(page, "18 人局").click();
  await page.getByRole("button", { name: /配置板子/ }).click();
  await page.getByRole("tab", { name: "规则" }).click();
  await page.getByRole("radio", { name: "屠城" }).check();
  await button(page, "保存板子").click();
  await expect(page.getByRole("button", { name: /配置板子/ })).toContainText(
    "屠城",
  );
  await button(page, "守卫").click();
  await capture(page, "setup-18");
  await button(page, "开始模拟").click();
  await button(page, "下一阶段").click();
  await phase(page, "天黑请闭眼");
  await button(page, "下一阶段").click();
  await phase(page, "守卫请睁眼");
  await expect
    .poll(async () => (await spoken(page)).join(""))
    .toContain("守卫请睁眼");
  await button(page, "静音").click();
  await button(page, "暂停").click();
  await button(page, "下一阶段").click();
  await button(page, "开始行动").click();
  await expect(button(page, "查看身份")).toBeVisible();
  await expect(button(page, "守护")).toBeDisabled();
  await expect(button(page, "空守")).toBeEnabled();
  await button(page, "收起行动").click();
  await expect(button(page, "空守")).toHaveCount(0);
  await button(page, "开始行动").click();
  await page.getByRole("button", { name: /^18 号 · 玩家18/ }).click();
  await button(page, "查看身份").click();
  await expectIdentity(page, "守卫", "good");
  await closeIdentity(page);
  await capture(page, "guard-18");
  await button(page, "守护 18 号").click();
  await phase(page, "守卫请闭眼");
  await expect(button(page, "空守")).toHaveCount(0);
  await expect(button(page, "开始行动")).toHaveCount(0);
  await button(page, "上帝视角").click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: /切换至 .* 号/ }),
  ).toHaveCount(18);
  await expect(dialog.getByRole("list")).toContainText("守护 18 号");
  await expect(dialog).toContainText("守卫请闭眼");
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(
    true,
  );
  await capture(page, "overview-18");
  await page.setViewportSize({ width: 1280, height: 820 });
  await capture(page, "desktop-18");
  await dialog.getByRole("button", { name: /切换至 18 号/ }).click();
  await expect(button(page, "18 号视角")).toBeVisible();
  await phase(page, "守卫请闭眼");
  await capture(page, "desktop");
  await button(page, "继续").click();
  await expect(button(page, "开启播报")).toBeVisible();
  await button(page, "计时速度 1 倍").click();
  await expect(button(page, "开启播报")).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("守卫请闭眼");
  expect(connections).toEqual([]);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});
