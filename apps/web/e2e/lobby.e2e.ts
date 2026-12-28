import { test, expect, type Page } from "@playwright/test";
test("大厅查看规则、建房、手机加入与保留座位", async ({ page, browser }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "游戏大厅" })).toBeVisible();
  await page.getByRole("button", { name: "查看规则" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByText("知道了").click();
  await rename(page, "小林");
  await page.getByRole("button", { name: /创建房间/ }).click();
  const code = await page
    .getByRole("heading", { name: /^[0-9]{6}$/ })
    .innerText();
  expect(code).toMatch(/^\d{6}$/);
  const phone = await browser.newPage({
    viewport: { width: 375, height: 812 },
  });
  await phone.goto("/");
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
  await phone.screenshot({ path: "test-results/lobby.png" });
  await rename(phone, "小林");
  await phone.getByLabel("房间码").fill(code);
  await phone.getByRole("button", { name: "加入房间" }).click();
  await expect(phone.getByRole("alert")).toHaveText("昵称已被使用");
  await rename(phone, "阿明");
  await phone.getByRole("button", { name: "加入房间" }).click();
  await expect(page.getByRole("button", { name: /阿明/ })).toBeVisible();
  await phone.getByRole("button", { name: /3.*换座/ }).click();
  await phone.getByRole("button", { name: "准备好了" }).click();
  await expect(
    page.getByRole("button", { name: /3.*阿明.*已准备/ }),
  ).toBeVisible();
  await phone.screenshot({ path: "test-results/room.png" });
  await page.getByRole("button", { name: "返回大厅并保留座位" }).click();
  await page.getByRole("button", { name: /修改昵称/ }).click();
  await page.getByLabel("我的昵称").fill("阿明");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("alert")).toHaveText("昵称已被使用");
  await page.getByLabel("我的昵称").fill("小林同学");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(phone.getByRole("button", { name: /小林同学/ })).toBeVisible();
  await page.getByText(/返回狼人杀房间.*2\/6/).click();
  await expect(page.locator("h2")).toHaveText(code);
  await phone.getByRole("button", { name: "退出房间" }).click();
  await expect(phone.getByRole("heading", { name: "游戏大厅" })).toBeVisible();
  await page.getByRole("button", { name: "退出房间" }).click();
  await phone.close();
});

async function rename(page: Page, name: string) {
  await page.getByRole("button", { name: /修改昵称/ }).click();
  await page.getByLabel("我的昵称").fill(name);
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

test("昵称保存、取消，游戏列表独立滚动", async ({ page }) => {
  await page.goto("/");
  await rename(page, "阿七");
  await page.reload();
  await page.getByRole("button", { name: /修改昵称.*阿七/ }).click();
  await page.getByLabel("我的昵称").fill("  ");
  await expect(page.getByRole("button", { name: "保存" })).toBeDisabled();
  await page.getByText("取消").click();
  await expect(
    page.getByRole("button", { name: /修改昵称.*阿七/ }),
  ).toBeVisible();
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width, height: 650 });
    await page.reload();
    const list = page.getByRole("region", { name: "游戏列表" });
    const top = await page.locator("header").boundingBox();
    expect(
      await list.evaluate((el) => {
        const item = el.querySelector("article")!;
        for (let i = 0; i < 12; i++) el.append(item.cloneNode(true));
        el.scrollTop = 300;
        return el.scrollTop;
      }),
    ).toBeGreaterThan(0);
    expect(await page.locator("header").boundingBox()).toEqual(top);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBe(650);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
});

test("入房提示出现和消失时游戏列表保持原位", async ({ page }) => {
  await page.goto("/");
  for (const width of [608, 320, 1280]) {
    await page.setViewportSize({ width, height: 650 });
    const input = page.getByLabel("房间码");
    const list = page.getByRole("region", { name: "游戏列表" });
    const before = await list.boundingBox();
    await input.fill("000000");
    await page.getByRole("button", { name: "加入房间" }).click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("房间不存在");
    const form = await page
      .locator("form")
      .filter({ has: input })
      .boundingBox();
    const msg = await alert.boundingBox();
    expect(msg!.x).toBeGreaterThanOrEqual(form!.x);
    expect(msg!.y).toBeGreaterThanOrEqual(form!.y + form!.height);
    expect(msg!.x + msg!.width).toBeLessThanOrEqual(form!.x + form!.width);
    expect(await list.boundingBox()).toEqual(before);
    const card = await list.locator("article").first().boundingBox();
    expect(msg!.y + msg!.height).toBeLessThanOrEqual(card!.y);
    await input.fill("123");
    await expect(alert).toBeHidden();
    expect(await list.boundingBox()).toEqual(before);
  }
});
