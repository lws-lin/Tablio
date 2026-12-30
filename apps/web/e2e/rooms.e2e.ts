import { test, expect } from "@playwright/test";
test("邀请直达、刷新、满员开始、房间管理和邀请失效", async ({
  page,
  browser,
}) => {
  const origin = process.env.TABLIO_TEST_ORIGIN || "/";
  await page.goto(origin);
  await page.getByRole("button", { name: "创建房间" }).click();
  await expect(page).toHaveURL(/\/r\/[\da-f-]{36}$/);
  const url = page.url();
  const code = await page.locator("h2").innerText();
  await page.getByRole("button", { name: "邀请好友" }).click();
  if (process.env.TABLIO_TEST_ORIGIN) {
    await expect(page.getByLabel("邀请链接")).toHaveValue(url);
    await expect(
      page.getByRole("dialog", { name: "邀请好友" }).locator("svg"),
    ).toBeVisible();
    await page.screenshot({ path: "test-results/invite.png" });
  }
  await page.getByText("关闭", { exact: true }).click();
  await page.getByRole("button", { name: "房间设置" }).click();
  await page.getByLabel("锁定加入").click();
  await expect(page.getByLabel("锁定加入")).toBeChecked();
  await page.getByLabel("允许换座").click();
  await expect(page.getByLabel("允许换座")).not.toBeChecked();
  await page.getByText("完成").click();
  const friends = await Promise.all(
    Array.from({ length: 5 }, () =>
      browser.newPage({ viewport: { width: 375, height: 812 } }),
    ),
  );
  try {
    const friend = friends[0];
    await friend.goto(url);
    await expect(friend.getByText("房主已锁定房间")).toBeVisible();
    await page.getByRole("button", { name: "房间设置" }).click();
    await page.getByLabel("锁定加入").click();
    await expect(page.getByLabel("锁定加入")).not.toBeChecked();
    await page.getByText("完成").click();
    await friend.getByText("重试").click();
    await expect(friend.locator("h2")).toHaveText(code);
    await friend.reload();
    await expect(friend.locator("h2")).toHaveText(code);
    await expect(friend.getByRole("button", { name: "房间设置" })).toHaveCount(
      0,
    );
    await Promise.all(friends.slice(1).map((p) => p.goto(url)));
    await Promise.all(
      [page, ...friends].map((p) => p.getByText("准备好了").click()),
    );
    await page.getByText("开始游戏").click();
    for (const p of friends)
      await expect(p.getByText("等待游戏接入")).toBeVisible();
    await page.getByText("返回准备房").click();
    await page.getByRole("button", { name: "房间设置" }).click();
    await page.getByRole("button", { name: /成员管理/ }).click();
    await page.getByRole("button", { name: /^2 号 ·/ }).click();
    await page.getByText("转让", { exact: true }).click();
    await page.getByText("确认", { exact: true }).click();
    await friend.getByRole("button", { name: "房间设置" }).click();
    await friend.getByRole("button", { name: /成员管理/ }).click();
    await friend.getByRole("button", { name: /^1 号 ·/ }).click();
    await friend.getByText("移除", { exact: true }).click();
    await friend.getByText("确认", { exact: true }).click();
    await expect(friend.getByRole("dialog", { name: "房间设置" })).toBeHidden();
    await expect(page.getByRole("alert")).toHaveText("房主已将你移出房间");
    await friend.getByRole("button", { name: "房间设置" }).click();
    await friend.getByText("解散房间", { exact: true }).click();
    await friend.getByText("确认", { exact: true }).click();
    await expect(friends[4].getByRole("alert")).toHaveText("房间已解散");
    await page.goto(url);
    await expect(page.getByText("房间已关闭或邀请已失效")).toBeVisible();
  } finally {
    await Promise.all(friends.map((p) => p.close()));
  }
});
