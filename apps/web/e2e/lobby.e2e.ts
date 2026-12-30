import { test, expect, type Page } from "@playwright/test";
test("大厅查看规则、建房、手机加入与保留座位", async ({ page, browser }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "游戏大厅" })).toBeVisible();
  const rules = page.getByRole("button", { name: "查看规则" });
  await expect(rules).toHaveCSS(
    "-webkit-tap-highlight-color",
    "rgba(0, 0, 0, 0)",
  );
  await rules.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("默认屠边");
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

test("头像预览、保存、好友同步与恢复默认", async ({ page, browser }) => {
  await page.setViewportSize({ width: 320, height: 690 });
  await page.goto("/");
  const profile = page.getByRole("button", { name: /修改昵称/ });
  const original = await profile.locator("img").getAttribute("src");
  await profile.click();
  const portrait = page.getByRole("button", { name: "上传头像" });
  await expect(portrait).toHaveText("");
  await page.screenshot({ path: "test-results/avatar-default.png" });
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    portrait.click(),
  ]);
  const input = page.getByLabel("选择头像图片");
  await chooser.setFiles({
    name: "bad.png",
    mimeType: "image/png",
    buffer: Buffer.from("bad"),
  });
  await expect(page.getByRole("alert")).toContainText("无法读取");
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 120;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ff8357";
    ctx.fillRect(60, 0, 120, 120);
    ctx.fillStyle = "#182051";
    ctx.fillRect(94, 36, 9, 14);
    ctx.fillRect(137, 36, 9, 14);
    ctx.fillRect(105, 70, 30, 6);
    return canvas.toDataURL().split(",")[1];
  });
  const png = {
    name: "face.png",
    mimeType: "image/png",
    buffer: Buffer.from(data, "base64"),
  };
  await input.setInputFiles(png);
  await expect(page.getByRole("button", { name: "更换头像" })).toBeVisible();
  await page.screenshot({ path: "test-results/avatar-editor.png" });
  await page.getByText("取消").click();
  await expect(profile.locator("img")).toHaveAttribute("src", original!);
  await profile.click();
  await input.setInputFiles(png);
  await page.getByLabel("我的昵称").fill("橘子");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(profile.locator("img")).toHaveAttribute(
    "src",
    /^data:image\/jpeg;base64,/,
  );
  const avatar = await profile.locator("img").getAttribute("src");
  expect(avatar!.length).toBeLessThanOrEqual(12 * 1024);
  await page.reload();
  await expect(profile.locator("img")).toHaveAttribute("src", avatar!);
  await page.getByRole("button", { name: "创建房间" }).click();
  await expect(page.locator("h2")).toBeVisible();
  const friend = await browser.newPage();
  try {
    await friend.goto(page.url());
    const host = friend
      .getByRole("button", { name: /橘子.*房主/ })
      .locator("img");
    await expect(host).toHaveAttribute("src", avatar!);
    await page.getByRole("button", { name: /^5 号 换座/ }).click();
    await expect(
      friend.getByRole("button", { name: /^5 号 橘子/ }).locator("img"),
    ).toHaveAttribute("src", avatar!);
    await friend.reload();
    await expect(host).toHaveAttribute("src", avatar!);
    await page.getByRole("button", { name: "返回大厅并保留座位" }).click();
    await profile.click();
    await page.getByRole("button", { name: "恢复默认" }).click();
    await page.getByRole("button", { name: "保存" }).click();
    await expect(host).toHaveAttribute("src", original!);
    await expect(profile.locator("img")).toHaveAttribute("src", original!);
  } finally {
    await friend.close();
  }
});

test("换座请求期间其他空位的尺寸、位置和样式保持不变", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "创建房间" }).click();
  const seats = page.getByRole("group", { name: "房间座位" });
  const target = seats.getByRole("button", { name: /^3 号 换座/ });
  await expect(target).toBeEnabled();
  const samples = await seats.evaluate(async (grid) => {
    const buttons = grid.querySelectorAll("button");
    const sample = () =>
      [buttons[1], buttons[3], buttons[4], buttons[5]].map((button) =>
        [button, button.firstElementChild!].map((el) => {
          const style = getComputedStyle(el);
          return [
            el.getBoundingClientRect().toJSON(),
            style.backgroundColor,
            style.border,
            style.boxShadow,
            style.opacity,
            style.transform,
          ];
        }),
      );
    const frames = [sample()];
    const observer = new MutationObserver(() => frames.push(sample()));
    observer.observe(grid, { attributes: true, subtree: true });
    buttons[2].click();
    for (let i = 0; i < 120 && !buttons[2].querySelector("img"); i++)
      await new Promise(requestAnimationFrame);
    observer.disconnect();
    frames.push(sample());
    return frames;
  });
  await expect(
    seats.getByRole("button", { name: /^3 号 .*房主/ }),
  ).toBeVisible();
  expect(new Set(samples.map((frame) => JSON.stringify(frame))).size).toBe(1);
});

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
