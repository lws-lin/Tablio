import { test, expect, type Locator } from "@playwright/test";
import { io, type Socket } from "socket.io-client";
import type { Events, Requests, MatchView } from "@tablio/contracts";
import {
  checkMatchSeats,
  confirmIdentity,
  details,
  expectResult,
  identity,
  roleName,
  viewReplay,
} from "./match";

async function checkGrid(grid: Locator) {
  const items = grid.getByRole("button");
  await expect(items).toHaveCount(18);
  const sizes = await items.evaluateAll((nodes) => {
    const rects = nodes.map((node) => node.getBoundingClientRect());
    return {
      rows: new Set(rects.map((r) => r.top)).size,
      minTarget: Math.min(...rects.map((r) => Math.min(r.width, r.height))),
      overlap: rects.some((a, i) =>
        rects
          .slice(i + 1)
          .some(
            (b) =>
              a.right > b.left &&
              a.left < b.right &&
              a.bottom > b.top &&
              a.top < b.bottom,
          ),
      ),
    };
  });
  expect(sizes.rows).toBe(3);
  expect(sizes.minTarget).toBeGreaterThanOrEqual(43);
  expect(sizes.overlap).toBe(false);
}

test("18 人满房，设置、播报、成员管理、投票与复盘保持紧凑", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(65000);
  page.setDefaultTimeout(5500);
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  const devices = button(/^播报设备/);
  const seats = (name: string) =>
    page.getByRole("group", { name, exact: true });
  const capture = async (name: string) => {
    const gap = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    expect(gap).toBe(0);
    await page.screenshot({
      path: "test-results/crowd/" + name + ".png",
      animations: "disabled",
    });
  };
  const lastName = "十八号昵称刚好十二个字呀";
  const names = [
    "橘子",
    "小满",
    "阿岚",
    "团子",
    "可乐",
    "小北",
    "芋圆",
    "椰子",
    "小雪",
    "阿夏",
    "果果",
    "多米",
    "桃子",
    "冰茶",
    "西柚",
    "玩家1024",
    lastName,
  ];
  const peers: Socket<Events, Requests>[] = [];
  const views = new Map<Socket<Events, Requests>, MatchView>();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() =>
      localStorage.setItem("tablio.nickname", "狮子"),
    );
    await page.goto("/");
    await button("线下同桌").click();
    await button("创建房间").click();
    const code = await page.locator("h2").innerText();
    await button("房间设置").click();
    await expect(devices).toBeDisabled();
    await expect(button(/^成员管理/)).toHaveCount(0);
    await capture("solo");
    await button("完成").click();
    await button(/配置板子/).click();
    await button("18 人").click();
    await page.getByRole("tab", { name: "规则" }).click();
    await page.getByRole("switch", { name: "警长竞选" }).uncheck();
    await page.getByRole("radio", { name: "自由讨论", exact: true }).check();
    await page.getByRole("tab", { name: "计时" }).click();
    for (const [name, time] of [
      ["夜间行动", "4"],
      ["女巫", "1"],
      ["自由讨论", "6"],
      ["投票", "6"],
      ["平局轮数", "1"],
    ]) {
      await page.getByRole("spinbutton", { name, exact: true }).fill(time);
    }
    await button("保存板子").click();
    await expect(page.getByText("18 人局 · 社交推理")).toBeVisible();
    let token = "";
    for (const name of names) {
      const peer: Socket<Events, Requests> = io(baseURL!, {
        transports: ["websocket"],
        forceNew: true,
      });
      peers.push(peer);
      let lastCue = 0;
      peer.on("match.view", ({ view }) => {
        views.set(peer, view);
        if (
          view.narratorId &&
          view.phase !== "deal" &&
          view.nightStep &&
          view.nightStep.kind !== "act" &&
          view.phaseId !== lastCue &&
          view.players.find((p) => p.seat === view.self.seat)?.memberId ===
            view.narratorId
        ) {
          lastCue = view.phaseId;
          peer.emit(
            "command",
            {
              type: "match.narrated",
              matchId: view.matchId,
              phaseId: view.phaseId,
            },
            () => {},
          );
        }
      });
      const joined = await peer
        .timeout(4000)
        .emitWithAck("command", { type: "join", name, code });
      if (!joined.ok || !joined.session) throw Error("加入失败 " + name);
      token = joined.session.token;
    }
    await expect(button(new RegExp("^18 号 " + lastName))).toBeVisible();
    await checkGrid(seats("房间座位"));
    await capture("room");
    await page.setViewportSize({ width: 320, height: 568 });
    await checkGrid(seats("房间座位"));
    await expect(button("准备好了")).toBeInViewport({ ratio: 1 });
    await capture("room-small");
    await page.setViewportSize({ width: 390, height: 844 });
    await button("房间设置").click();
    await capture("settings");
    await devices.click();
    const sheet = page.getByRole("dialog", { name: "房间设置" });
    const grid = seats("播报设备列表");
    const last = grid.getByRole("button", { name: /^18 号/ });
    await last.click();
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [1280, 800],
    ]) {
      await page.setViewportSize({ width, height });
      await checkGrid(grid);
      await expect(grid).toBeInViewport({ ratio: 1 });
      await expect(button("确认切换")).toBeInViewport({ ratio: 1 });
      await expect(sheet).toContainText(lastName);
      await capture("devices-" + width);
    }
    await page.setViewportSize({ width: 667, height: 320 });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expect(button("确认切换")).toBeInViewport({ ratio: 1 });
    await capture("landscape");
    await page.setViewportSize({ width: 390, height: 844 });
    await button("确认切换").click();
    await expect(devices).toContainText(lastName);
    const peer = peers.at(-1)!;
    peer.disconnect();
    await devices.click();
    await expect(last).toBeDisabled();
    await button("返回").click();
    await button(/^成员管理/).click();
    const members = seats("成员管理列表");
    await checkGrid(members);
    await members.getByRole("button", { name: /^18 号/ }).click();
    await expect(button("转让")).toBeDisabled();
    await expect(button("移除")).toBeEnabled();
    await capture("members");
    await button("移除").click();
    await expect(sheet).toContainText(lastName);
    await button("取消").click();
    peer.connect();
    expect(
      (
        await peer
          .timeout(4000)
          .emitWithAck("command", { type: "resume", token })
      ).ok,
    ).toBe(true);
    await expect(button("转让")).toBeEnabled();
    await page.keyboard.press("Escape");
    await button("完成").click();
    await Promise.all(
      peers.map(async (p) =>
        expect(
          (
            await p.timeout(5000).emitWithAck("command", {
              type: "ready",
              version: 2,
              ready: true,
            })
          ).ok,
        ).toBe(true),
      ),
    );
    await button("准备好了").click();
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(button("开始游戏")).toBeInViewport({ ratio: 1 });
    await expect(button("取消准备")).toBeInViewport({ ratio: 1 });
    await capture("ready-small");
    await page.setViewportSize({ width: 390, height: 844 });
    await button("开始游戏").click();
    await button("对局菜单").click();
    await devices.click();
    await expect(grid.getByRole("button")).toHaveCount(1);
    await expect(grid.getByRole("button", { name: /^1 号/ })).toBeVisible();
    await button("返回").click();
    await button("关闭").click();
    await button("查看身份").click();
    await expect(identity(page)).toBeVisible();
    const amGuard = (await roleName(page)) === "守卫";
    await expect.poll(() => views.size).toBe(17);
    await Promise.all(
      peers.map(async (p) => {
        const { phaseId, matchId } = views.get(p)!;
        expect(
          (
            await p.timeout(5000).emitWithAck("command", {
              type: "match.action",
              matchId,
              phaseId,
              actionId: "check-card",
              action: { kind: "confirm" },
            })
          ).ok,
        ).toBe(true);
      }),
    );
    await confirmIdentity(page);
    await expect(page.getByRole("heading", { name: "守卫行动" })).toBeVisible({
      timeout: 8000,
    });
    const table = seats("对局座位");
    await expect(table).toHaveCount(0);
    await capture("night");
    const guard = peers.find((p) => views.get(p)?.self.card.role === "guard");
    expect(!!guard).toBe(!amGuard);
    if (guard) {
      await expect(page.getByText(/请保持闭眼/)).toBeVisible();
      await expect(
        button(/^(开始行动|收起|收起行动|查看结果|查看身份)$/),
      ).toHaveCount(0);
      await expect
        .poll(() => views.get(guard)?.actions.includes("protect"))
        .toBe(true);
      const { phaseId, matchId } = views.get(guard)!;
      const reply = await guard.timeout(3000).emitWithAck("command", {
        type: "match.action",
        matchId,
        phaseId,
        actionId: "skip-guard",
        action: { kind: "protect", targetSeat: null },
      });
      expect(reply.ok).toBe(true);
    } else {
      await button("开始行动").click();
      await checkMatchSeats(page, 18);
      await button("空守").click();
    }
    await expect(page.getByRole("heading", { name: "守卫请闭眼" })).toBeVisible(
      {
        timeout: 2000,
      },
    );
    await expect(table).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "自由讨论" })).toBeVisible({
      timeout: 40000,
    });
    await checkMatchSeats(page, 18);
    await button("对局菜单").click();
    await capture("menu");
    await devices.click();
    await checkGrid(grid);
    await grid.getByRole("button", { name: /^2 号/ }).click();
    await button("确认切换").click();
    await expect(devices).toContainText("2 号 · 橘子");
    await button("关闭").click();
    await expect(page.getByRole("heading", { name: "放逐投票" })).toBeVisible({
      timeout: 9500,
    });
    const center = details(page);
    await table.getByRole("button", { name: /^18 号/ }).click();
    await expect(center.getByRole("group", { name: "本轮行动" })).toContainText(
      lastName,
    );
    await expect(button("投票 18 号")).toBeInViewport({ ratio: 1 });
    await capture("vote");
    await page.setViewportSize({ width: 320, height: 568 });
    await checkMatchSeats(page, 18);
    await capture("vote-small");
    await expect(button("投票 18 号")).toBeInViewport({ ratio: 1 });
    await button("弃票").click();
    await expectResult(page, "本局平局", "无人出局轮数达到上限");
    await expect(button("重播结果")).toHaveCount(0);
    await capture("outcome-small");
    await viewReplay(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await checkMatchSeats(page, 18);
    await capture("result");
    const lineup = center.getByText("座位与身份 · 18 人");
    await lineup.click();
    await expect(center.getByText("18 号 · " + lastName)).toBeVisible();
    await lineup.click();
    await center.getByText("查看票型 · 18 人").click();
    const grouped = center.getByLabel("投票分组");
    await expect(grouped.locator("dt")).toHaveText(["弃票"]);
    await expect(grouped.locator("dd:last-child")).toHaveText("18 人");
    const abstentions = grouped.locator("dd span");
    await expect(abstentions).toHaveText(
      Array.from({ length: 18 }, (_, i) => String(i + 1)),
    );
    const lastBallot = abstentions.last();
    await lastBallot.scrollIntoViewIfNeeded();
    await expect(lastBallot).toBeInViewport();
    await capture("ballots");
    await page.setViewportSize({ width: 320, height: 568 });
    await center.evaluate((node) => {
      node.scrollTop = 0;
    });
    const positions = await checkMatchSeats(page, 18);
    await center.press("End");
    await expect
      .poll(() => center.evaluate((node) => node.scrollTop))
      .toBeGreaterThan(0);
    await expect(lastBallot).toBeInViewport();
    expect(await checkMatchSeats(page, 18)).toEqual(positions);
    await expect(button("再来一局")).toBeInViewport({ ratio: 1 });
    await capture("result-small");
    await page.setViewportSize({ width: 1280, height: 800 });
    await checkMatchSeats(page, 18);
    await capture("result-wide");
    await button("再来一局").click();
    await expect(button("准备好了")).toBeVisible();
  } finally {
    peers.forEach((p) => p.disconnect());
  }
});
