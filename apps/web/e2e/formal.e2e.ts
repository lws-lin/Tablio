import { test, expect, type Page } from "@playwright/test";
import { io, type Socket } from "socket.io-client";
import type { Events, Requests } from "@tablio/contracts";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
test("六人建房、手机看牌、换机、投票中止", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/");
  await expect(page.getByText("5–18 人")).toBeVisible();
  await expect(button(page, "线上异地")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button(page, "创建房间").click();
  await expect(button(page, "试听")).toHaveCount(0);
  const code = await page.locator("h2").innerText();
  const phone = await browser.newPage({
    viewport: { width: 375, height: 812 },
  });
  const peers: Socket<Events, Requests>[] = Array.from({ length: 5 }, () =>
    io(baseURL!, { transports: ["websocket"], forceNew: true }),
  );
  try {
    await Promise.all(
      peers.map(async (p, i) => {
        expect(
          (
            await p
              .timeout(5000)
              .emitWithAck("command", { type: "join", code, name: "同桌" + i })
          ).ok,
        ).toBe(true);
        await p
          .timeout(5000)
          .emitWithAck("command", { type: "ready", version: 1, ready: true });
      }),
    );
    await button(page, "准备好了").click();
    await button(page, "开始游戏").click();
    await expect(button(page, "查看身份")).toBeVisible();
    await expect(button(page, "重播提示")).toHaveCount(0);
    await expect(page.getByText(/线下同桌/)).toHaveCount(0);
    await page.screenshot({ path: "test-results/deal.png" });
    await button(page, "查看身份").click();
    await expect(button(page, "确认身份")).toBeVisible();
    await button(page, "确认身份").click();
    await button(page, "对局菜单").click();
    await button(page, "我的恢复码").click();
    await button(page, "查看").click();
    const personal = await page.getByLabel("个人恢复码").inputValue();
    await phone.goto("/");
    await button(phone, "找回座位").click();
    await phone.getByLabel("找回座位的房间码").fill(code);
    await phone.getByLabel("个人恢复码").fill(personal);
    await button(phone, "确认找回").click();
    await expect(phone.getByText(/已确认，等待/)).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("另一台设备");
    await phone.reload();
    await expect(phone.getByText(/已确认，等待/)).toBeVisible();
    await button(phone, "对局菜单").click();
    phone.once("dialog", (d) => d.accept());
    await button(phone, "暂时离席").click();
    await phone.getByText(/返回狼人杀房间/).click();
    await expect(phone.getByText(/已确认，等待/)).toBeVisible();
    await button(phone, "对局菜单").click();
    await button(phone, "暂停游戏").click();
    await expect(
      phone.getByRole("heading", { name: "游戏暂停" }),
    ).toBeVisible();
    await phone.getByRole("button", { name: "继续游戏" }).last().click();
    await button(phone, "对局菜单").click();
    phone.once("dialog", (d) => d.accept());
    const votes = peers.slice(0, 4).map(
      (p) =>
        new Promise<void>((resolve) => {
          p.on("match.view", ({ view }) => {
            if (view.poll && view.poll.vote === undefined) {
              p.emit(
                "command",
                {
                  type: "match.ballot",
                  matchId: view.matchId,
                  pollId: view.poll.id,
                  agree: true,
                },
                () => resolve(),
              );
            }
          });
        }),
    );
    await button(phone, "发起中止投票").click();
    await Promise.all(votes);
    await expect(phone.getByRole("alert")).toContainText("无胜负");
  } finally {
    peers.forEach((p) => p.disconnect());
    await phone.close();
  }
});

test("配置五人板子，真实浏览器完成对局并再次开局", async ({
  page,
  browser,
}) => {
  test.setTimeout(60000);
  page.setDefaultTimeout(7000);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await button(page, "创建房间").click();
  await page.getByRole("button", { name: /配置板子/ }).click();
  const sheet = page.getByRole("dialog");
  await button(page, "5 人").click();
  await sheet.getByRole("tab", { name: "规则" }).click();
  await sheet.getByRole("radio", { name: "自由讨论", exact: true }).check();
  await sheet.getByRole("tab", { name: "计时" }).click();
  for (const [label, time] of [
    ["夜间行动", "5"],
    ["女巫", "1"],
    ["自由讨论", "2"],
    ["投票", "3"],
    ["平局轮数", "1"],
  ]) {
    await sheet
      .getByRole("spinbutton", { name: label, exact: true })
      .fill(time);
  }
  await page.screenshot({ path: "test-results/board.png" });
  await button(page, "保存板子").click();
  await expect(page.getByText("5 人局 · 社交推理")).toBeVisible();
  const url = page.url();
  const friends = await Promise.all(
    Array.from({ length: 4 }, () =>
      browser.newPage({ viewport: { width: 320, height: 720 } }),
    ),
  );
  const players = [page, ...friends];
  try {
    await Promise.all(friends.map((p) => p.goto(url)));
    const deal = async () => {
      await Promise.all(players.map((p) => button(p, "准备好了").click()));
      await button(page, "开始游戏").click();
      await Promise.all(
        players.map((p) => expect(button(p, "查看身份")).toBeVisible()),
      );
    };
    await deal();
    await page.screenshot({ path: "test-results/deal-phone.png" });
    await Promise.all(players.map((p) => button(p, "查看身份").click()));
    const roles = await Promise.all(
      players.map((p) => p.locator("section h2").innerText()),
    );
    expect(roles.sort()).toEqual(
      ["平民", "平民", "平民", "普通狼人", "预言家"].sort(),
    );
    await Promise.all(players.map((p) => button(p, "确认身份").click()));
    await expect(page.getByRole("heading", { name: "夜间行动" })).toBeVisible();
    await Promise.all(players.map((p) => button(p, "身份与行动").click()));
    const wolf =
      players[
        (
          await Promise.all(
            players.map((p) => p.locator("section h2").innerText()),
          )
        ).indexOf("普通狼人")
      ];
    await wolf
      .locator("section button[aria-pressed=false]:enabled")
      .first()
      .click();
    await wolf.getByRole("button", { name: /袭击 .* 号/ }).click();
    await expect(wolf.getByText(/狼队频道/).locator("..")).toContainText(
      /→ \d+ 号/,
    );
    await button(wolf, "空刀").click();
    await wolf.getByLabel("狼队消息").fill("只发给狼队");
    await button(wolf, "发送").click();
    await expect(wolf.getByText(/只发给狼队/)).toBeVisible();
    expect(
      await wolf.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(wolf.viewportSize()!.width);
    await wolf.screenshot({
      path: "test-results/wolf-phone.png",
      fullPage: true,
    });
    await expect(page.getByRole("heading", { name: "放逐投票" })).toBeVisible({
      timeout: 12000,
    });
    await button(page, "弃票").click();
    await expect(page.getByText("已投 · 弃票")).toBeVisible();
    await expect(page.getByRole("heading", { name: "全局复盘" })).toBeVisible({
      timeout: 6500,
    });
    await page.screenshot({
      path: "test-results/result-phone.png",
      fullPage: true,
    });
    await expect(page.getByText(/只发给狼队/)).toHaveCount(0);
    await button(page, "再来一局").click();
    await deal();
    await expect(page.getByText("全局复盘")).toHaveCount(0);
  } finally {
    await Promise.all(friends.map((p) => p.close()));
  }
});

test("手机上选择 12 人变体、校验自定义角色和 18 人预设", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 735 });
  await page.goto("/");
  await button(page, "创建房间").click();
  const edit = page.getByRole("button", { name: /配置板子/ });
  await edit.click();
  const sheet = page.getByRole("dialog");
  for (const size of [9, 10]) {
    await button(page, size + " 人").click();
    await sheet.getByRole("tab", { name: "规则" }).click();
    const sheriff = sheet.getByRole("switch", { name: "警长竞选" });
    await expect(sheriff).toBeChecked({ checked: size === 10 });
    await expect(sheriff).toBeEnabled();
    await sheet.getByRole("tab", { name: "角色" }).click();
  }
  await button(page, "12 人").click();
  await button(page, "预女猎守").click();
  const wolves = sheet.getByRole("spinbutton", {
    name: "普通狼人",
    exact: true,
  });
  await button(page, "增加普通狼人").click();
  await expect(wolves).toHaveValue("5");
  await expect(button(page, "保存板子")).toBeDisabled();
  await expect(sheet.getByRole("status")).toContainText("多了 1 人");
  await button(page, "减少普通狼人").click();
  await expect(wolves).toHaveValue("4");
  const panel = sheet.getByRole("tabpanel");
  const fits = () =>
    panel.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
    );
  expect(await fits()).toBe(true);
  await page.screenshot({ path: "test-results/board-small.png" });
  await button(page, "保存板子").click();
  await expect(edit).toContainText("守卫");
  await expect(edit).not.toContainText("白痴");
  await edit.click();
  await button(page, "18 人").click();
  await button(page, "取消").click();
  await expect(button(page, "12 人")).toHaveAttribute("aria-pressed", "true");
  await button(page, "18 人").click();
  await button(page, "确认替换").click();
  await button(page, "保存板子").click();
  await expect(page.getByText("18 人局 · 社交推理")).toBeVisible();
  await expect(page.getByRole("button", { name: /18.*换座/ })).toBeVisible();
  const seats = page.getByRole("group", { name: "房间座位" });
  const rows = () =>
    seats
      .getByRole("button")
      .evaluateAll(
        (items) =>
          new Set(items.map((item) => item.getBoundingClientRect().top)).size,
      );
  expect(await rows()).toBe(3);
  await page.screenshot({ path: "test-results/room-18.png", fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await edit.click();
  await button(page, "15 人").click();
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await fits()).toBe(true);
  await page.screenshot({ path: "test-results/board-roles.png" });
  await sheet.getByRole("tab", { name: "规则" }).click();
  await page.screenshot({ path: "test-results/board-rules.png" });
  await page.setViewportSize({ width: 1280, height: 812 });
  await sheet.getByRole("tab", { name: "角色" }).click();
  expect(await fits()).toBe(true);
  await page.screenshot({ path: "test-results/board-wide.png" });
  await button(page, "保存板子").click();
  await expect(seats.getByRole("button")).toHaveCount(15);
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    expect(await rows()).toBe(3);
    await page.screenshot({
      path: "test-results/room-15-" + width + ".png",
      fullPage: true,
    });
  }
});

test("切换规则与计时，好友只读查看，房主可恢复默认", async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 320, height: 645 });
  await page.goto("/");
  await button(page, "创建房间").click();
  const edit = page.getByRole("button", { name: /配置板子/ });
  await edit.click();
  const rules = page.getByRole("tab", { name: "规则" });
  await page.getByRole("tab", { name: "角色" }).press("ArrowRight");
  await expect(rules).toBeFocused();
  await page.getByRole("radio", { name: "屠城" }).check();
  await page.getByRole("switch", { name: "允许插麦" }).check();
  await expect(page.getByRole("switch", { name: "允许插麦" })).toBeChecked();
  await page.getByRole("tab", { name: "计时" }).click();
  const vote = page.getByRole("spinbutton", { name: "投票", exact: true });
  await vote.fill("");
  await expect(button(page, "保存板子")).toBeDisabled();
  await vote.fill("12");
  await button(page, "增加投票").click();
  await expect(vote).toHaveValue("13");
  await button(page, "保存板子").click();
  await expect(edit).toContainText("屠城");
  const friend = await browser.newPage({
    viewport: { width: 375, height: 812 },
  });
  try {
    await friend.goto(page.url());
    await friend.getByRole("button", { name: /本局规则/ }).click();
    const sheet = friend.getByRole("dialog", { name: "本局规则" });
    await expect(sheet.getByRole("button", { name: "保存板子" })).toHaveCount(
      0,
    );
    await expect(sheet.getByRole("spinbutton")).toHaveCount(0);
    await sheet.getByRole("tab", { name: "规则" }).click();
    const interrupt = sheet.getByRole("switch", { name: "允许插麦" });
    await expect(interrupt).toBeChecked();
    await expect(interrupt).toBeDisabled();
    await expect(sheet.getByRole("radio", { name: "屠城" })).toBeChecked();
    await sheet.getByRole("tab", { name: "计时" }).click();
    await expect(sheet.getByText("13 秒", { exact: true })).toBeVisible();
    await button(friend, "知道了").click();
    await edit.click();
    await button(page, "恢复默认").click();
    await button(page, "确认替换").click();
    await rules.click();
    await expect(
      page.getByRole("switch", { name: "允许插麦" }),
    ).not.toBeChecked();
    await button(page, "保存板子").click();
    await expect(edit).toContainText("标准局");
    await expect(
      friend.getByRole("button", { name: /本局规则/ }),
    ).toContainText("人数判定");
  } finally {
    await friend.close();
  }
});
