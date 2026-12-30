import { test, expect, type Dialog, type Page } from "@playwright/test";
import { io, type Socket } from "socket.io-client";
import type { Events, Requests } from "@tablio/contracts";
import {
  checkMatchSeats,
  closeIdentity,
  confirmIdentity,
  expectResult,
  identity,
  recordSpeech,
  resultDialog,
  roleName,
  spoken,
  viewReplay,
} from "./match";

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
    const tips = page.getByText("本局提示", { exact: true });
    const privacy = page.getByText("离开页面会自动收起身份牌。");
    await expect(privacy).toBeHidden();
    await tips.click();
    await expect(privacy).toBeVisible();
    await tips.click();
    await button(page, "查看身份").click();
    await expect(identity(page)).toBeVisible();
    await expect(
      identity(page).getByRole("button", { name: "确认身份" }),
    ).toBeInViewport();
    await confirmIdentity(page);
    await expect(identity(page)).toHaveCount(0);
    await button(page, "对局菜单").click();
    await button(page, "我的恢复码").click();
    await button(page, "查看").click();
    const personal = await page.getByLabel("个人恢复码").inputValue();
    await phone.goto("/");
    await button(phone, "找回座位").click();
    await phone.getByLabel("找回座位的房间码").fill(code);
    await phone.getByLabel("个人恢复码").fill(personal);
    await button(phone, "确认找回").click();
    const expectConfirmed = async () => {
      await expect(
        phone.getByText("已确认身份", { exact: true }),
      ).toBeVisible();
      await expect(phone.getByText("等待其他玩家看牌")).toBeVisible();
      await expect(button(phone, "翻开身份牌")).toHaveCount(0);
    };
    await expectConfirmed();
    await expect(page.getByRole("alert")).toContainText("另一台设备");
    await phone.reload();
    await expectConfirmed();
    const url = phone.url();
    const requests: string[] = [];
    const acceptBack = async (d: Dialog) => {
      requests.push(d.message());
      await d.accept();
    };
    phone.on("dialog", acceptBack);
    await phone.goBack();
    await expect(
      phone.getByRole("heading", { name: "游戏大厅" }),
    ).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain("座位");
    await button(phone, "返回房间").click();
    await expect(phone).toHaveURL(url);
    await expectConfirmed();
    await button(phone, "对局菜单").click();
    await button(phone, "返回大厅").click();
    await button(phone, "返回房间").click();
    await expectConfirmed();
    expect(requests).toHaveLength(1);
    phone.off("dialog", acceptBack);
    await button(phone, "对局菜单").click();
    phone.once("dialog", (d) => d.accept());
    await button(phone, "暂时离席").click();
    await phone.getByText(/返回狼人杀房间/).click();
    await expectConfirmed();
    await button(phone, "对局菜单").click();
    await button(phone, "暂停游戏").click();
    await expect(
      phone.getByRole("heading", { name: "游戏暂停" }),
    ).toBeVisible();
    await expect(phone.getByRole("group", { name: "对局座位" })).toHaveCount(0);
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
    await expect(resultDialog(phone)).toHaveCount(0);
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
  await recordSpeech(page);
  await page.goto("/");
  await button(page, "创建房间").click();
  await page.getByRole("button", { name: /配置板子/ }).click();
  const sheet = page.getByRole("dialog");
  await button(page, "5 人").click();
  await sheet.getByRole("tab", { name: "规则" }).click();
  await sheet.getByRole("radio", { name: "自由讨论", exact: true }).check();
  await sheet.getByRole("tab", { name: "计时" }).click();
  for (const [label, time] of [
    ["夜间行动", "15"],
    ["女巫", "1"],
    ["自由讨论", "4"],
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
    await Promise.all(friends.map((p) => recordSpeech(p)));
    await Promise.all(friends.map((p) => p.goto(url)));
    const deal = async () => {
      await Promise.all(players.map((p) => button(p, "准备好了").click()));
      await button(page, "开始游戏").click();
      await Promise.all(
        players.map((p) => expect(button(p, "查看身份")).toBeVisible()),
      );
    };
    await deal();
    const layout = await checkMatchSeats(page, 5);
    await page.screenshot({ path: "test-results/deal-phone.png" });
    await Promise.all(players.map((p) => button(p, "查看身份").click()));
    const roles = await Promise.all(players.map(roleName));
    expect(await checkMatchSeats(page, 5)).toEqual(layout);
    expect([...roles].sort()).toEqual(
      ["平民", "平民", "平民", "普通狼人", "预言家"].sort(),
    );
    await Promise.all(players.map(confirmIdentity));
    await expect(page.getByRole("heading", { name: "夜间行动" })).toBeVisible();
    const wolf = players[roles.indexOf("普通狼人")];
    const seer = players[roles.indexOf("预言家")];
    await Promise.all(
      players.map((p) =>
        expect(button(p, "查看身份")).toHaveAttribute("aria-expanded", "false"),
      ),
    );
    async function inspect() {
      const targets = seer.getByRole("group", { name: "对局座位" });
      await expect(button(seer, "查验")).toBeDisabled();
      await expect(button(seer, "不查验")).toHaveCount(0);
      await expect(
        targets.getByRole("button", { disabled: false }),
      ).toHaveCount(4);
      await targets.getByRole("button", { disabled: false }).first().click();
      await expect(button(seer, "不查验")).toHaveCount(0);
      await seer.getByRole("button", { name: /^查验 \d+ 号$/ }).click();
      // No witch on this board. The final inspection must survive dawn.
      await expect(wolf.locator("h1")).toHaveText("自由讨论", {
        timeout: 3000,
      });
      await expect(wolf.getByLabel("狼队消息")).toHaveCount(0);
      const report = seer.getByRole("dialog", { name: "查验结果" });
      await expect(report).toContainText(/狼人阵营|好人阵营/);
      await expect(wolf.getByRole("dialog", { name: "查验结果" })).toHaveCount(
        0,
      );
      await button(seer, "知道了").click();
      await expect(report).toHaveCount(0);
      await expect(
        targets.getByRole("button", { disabled: false }),
      ).toHaveCount(0);
      await expect(button(seer, "不查验")).toHaveCount(0);
      await expect(identity(seer)).toHaveCount(0);
      await button(seer, "查看身份").click();
      await expect(identity(seer)).toContainText(/查验 \d+ 号 · (狼人|好人)/);
      await closeIdentity(seer);
    }
    async function attackAndChat() {
      const seats = wolf.getByRole("group", { name: "对局座位" });
      const draft = wolf.getByLabel("狼队消息");
      await seats.getByRole("button", { disabled: false }).first().click();
      await draft.fill("只发给狼队");
      await button(wolf, "查看身份").click();
      expect(await roleName(wolf)).toBe("普通狼人");
      await expect(identity(wolf)).not.toContainText("只发给狼队");
      await closeIdentity(wolf);
      await expect(identity(wolf)).toHaveCount(0);
      await expect(seats.getByRole("button", { pressed: true })).toHaveCount(1);
      await expect(draft).toHaveValue("只发给狼队");
      await wolf.getByRole("button", { name: /^袭击 \d+ 号$/ }).click();
      await expect(wolf.getByRole("group", { name: "狼队频道" })).toContainText(
        /→ \d+ 号/,
      );
      await button(wolf, "空刀").click();
      await expect(wolf.getByRole("group", { name: "狼队频道" })).toContainText(
        /→ 空刀/,
      );
      await button(wolf, "发送").click();
      await expect(wolf.getByText(/只发给狼队/)).toBeVisible();
    }
    await attackAndChat();
    await expect(seer.getByLabel("狼队消息")).toHaveCount(0);
    await expect(seer.getByText(/只发给狼队/)).toHaveCount(0);
    expect(
      await wolf.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(wolf.viewportSize()!.width);
    await wolf.screenshot({
      path: "test-results/wolf-phone.png",
      fullPage: true,
    });
    await inspect();
    await expect(page.getByRole("heading", { name: "放逐投票" })).toBeVisible({
      timeout: 12000,
    });
    await button(page, "弃票").click();
    await expect(page.getByText("已投 · 弃票")).toBeVisible();
    const announcement = expect.stringMatching(
      /本局结束.*本局平局.*无人出局轮数达到上限/,
    );
    await Promise.all(
      players.map(async (p) => {
        await expectResult(p, "本局平局", "无人出局轮数达到上限");
        await expect(button(p, "重播结果")).toBeVisible();
        await expect.poll(() => spoken(p)).toEqual([announcement]);
      }),
    );
    await page.screenshot({
      path: "test-results/outcome-phone.png",
      animations: "disabled",
    });
    await button(page, "重播结果").click();
    await expect.poll(() => spoken(page)).toEqual([announcement, announcement]);
    await Promise.all(players.map(viewReplay));
    for (const friend of friends)
      expect(await spoken(friend)).toEqual([announcement]);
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
  for (let size = 5; size <= 18; size++) {
    await button(page, size + " 人").click();
    await sheet.getByRole("tab", { name: "规则" }).click();
    await expect(sheet.getByRole("radio", { name: "屠边" })).toBeChecked();
    const sheriff = sheet.getByRole("switch", { name: "警长竞选" });
    await expect(sheriff).toBeChecked({ checked: size >= 10 });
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
  await expect(edit).toContainText("屠边");
  await edit.click();
  const rules = page.getByRole("tab", { name: "规则" });
  await page.getByRole("tab", { name: "角色" }).press("ArrowRight");
  await expect(rules).toBeFocused();
  const group = page.getByRole("radio", { name: "屠边" });
  await expect(group).toBeChecked();
  const double = page.getByRole("switch", { name: "女巫同夜可用两瓶药" });
  await expect(double).toBeChecked();
  await double.uncheck();
  await page.getByRole("radio", { name: "人数判定" }).check();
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
  await expect(edit).toContainText("人数判定");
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
    const readOnly = sheet.getByRole("switch", { name: "女巫同夜可用两瓶药" });
    await expect(readOnly).not.toBeChecked();
    await expect(readOnly).toBeDisabled();
    const interrupt = sheet.getByRole("switch", { name: "允许插麦" });
    await expect(interrupt).toBeChecked();
    await expect(interrupt).toBeDisabled();
    const parity = sheet.getByRole("radio", { name: "人数判定" });
    await expect(parity).toBeChecked();
    await expect(parity).toBeDisabled();
    await sheet.getByRole("tab", { name: "计时" }).click();
    await expect(sheet.getByText("13 秒", { exact: true })).toBeVisible();
    await button(friend, "知道了").click();
    await edit.click();
    await button(page, "恢复默认").click();
    await button(page, "确认替换").click();
    await rules.click();
    await expect(group).toBeChecked();
    await expect(double).toBeChecked();
    await expect(
      page.getByRole("switch", { name: "允许插麦" }),
    ).not.toBeChecked();
    await button(page, "保存板子").click();
    await expect(edit).toContainText("标准局");
    await expect(edit).toContainText("屠边");
    await expect(
      friend.getByRole("button", { name: /本局规则/ }),
    ).toContainText("屠边");
  } finally {
    await friend.close();
  }
});
