import { expect, test } from "@playwright/test";
import { io, type Socket } from "socket.io-client";
import type { Events, Requests } from "@tablio/contracts";

test("本人查看、复制、换码与手机换机，旧端退出并清理凭证", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "创建房间" }).click();
  const code = await page.locator("h2").innerText();
  const peers: Socket<Events, Requests>[] = Array.from({ length: 5 }, () =>
    io(baseURL!, { transports: ["websocket"], forceNew: true }),
  );
  const phone = await browser.newPage({
    viewport: { width: 375, height: 812 },
  });
  try {
    await Promise.all(
      peers.map(async (socket, i) => {
        const join = await socket
          .timeout(4000)
          .emitWithAck("command", { type: "join", name: "好友" + i, code });
        expect(join.ok).toBe(true);
        await socket
          .timeout(4000)
          .emitWithAck("command", { type: "ready", ready: true });
      }),
    );
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button("准备好了").click();
    await button("开始游戏").click();
    await button("我的恢复码").click();
    const field = page.getByLabel("个人恢复码");
    await expect(field).toHaveValue(/•/);
    await page.screenshot({ path: "test-results/code-desktop.png" });
    await button("查看").click();
    const first = await field.inputValue();
    expect(first).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){2}$/);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(field).toHaveValue(/•/);
    await button("重新生成").click();
    await button("确认生成").click();
    await expect(page.getByRole("status")).toHaveText("恢复码已更新");
    await button("查看").click();
    const current = await field.inputValue();
    expect(current).not.toBe(first);
    await page.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            if (
              text !==
              document.querySelector<HTMLInputElement>(
                'input[aria-label="个人恢复码"]',
              )!.value
            )
              throw Error();
          },
        },
      }),
    );
    await button("复制").click();
    await expect(page.getByRole("status")).toContainText("已复制");
    await page.reload();
    await button("我的恢复码").click();
    await expect(field).toHaveValue(/•/);
    await button("查看").click();
    await expect(field).toHaveValue(current);
    await phone.goto("/");
    await phone.getByLabel("房间码").fill(code);
    await phone.getByRole("button", { name: "找回座位" }).click();
    const form = phone.getByRole("dialog");
    await expect(form.getByLabel("找回座位的房间码")).toHaveValue(code);
    await phone.screenshot({ path: "test-results/recover-phone.png" });
    await form.getByLabel("个人恢复码").fill(first);
    await form.getByRole("button", { name: "确认找回" }).click();
    await expect(form.getByRole("alert")).toContainText("有误");
    await form
      .getByLabel("个人恢复码")
      .fill(current.toLowerCase().replaceAll("-", " "));
    await form.getByRole("button", { name: "确认找回" }).click();
    await expect(phone.getByText(/1 号 · /)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveText(
      "座位已在另一台设备上恢复",
    );
    await expect
      .poll(() =>
        page.evaluate(() => [
          sessionStorage.getItem("token"),
          sessionStorage.getItem("tablio.personalCode"),
        ]),
      )
      .toEqual([null, null]);
    await phone.getByRole("button", { name: "我的恢复码" }).click();
    await expect(phone.getByLabel("个人恢复码")).toHaveValue(/•/);
    await phone.screenshot({ path: "test-results/code-phone.png" });
    await phone.getByRole("button", { name: "查看", exact: true }).click();
    await expect(phone.getByLabel("个人恢复码")).not.toHaveValue(current);
    await phone.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", { value: undefined }),
    );
    await phone.getByRole("button", { name: "复制", exact: true }).click();
    await expect(phone.getByRole("status")).toContainText("长按");
    await expect(
      phone
        .getByLabel("个人恢复码")
        .evaluate(
          (el: HTMLInputElement) => el.selectionEnd! - el.selectionStart!,
        ),
    ).resolves.toBe(14);
    await phone.evaluate(() =>
      sessionStorage.removeItem("tablio.personalCode"),
    );
    await phone.reload();
    await phone.getByRole("button", { name: "我的恢复码" }).click();
    await expect(phone.getByText(/此设备未保存恢复码/)).toBeVisible();
    await phone.getByRole("button", { name: "重新生成" }).click();
    await phone.getByRole("button", { name: "确认生成" }).click();
    await expect(phone.getByLabel("个人恢复码")).toHaveValue(/•/);
    await phone.getByRole("button", { name: "关闭", exact: true }).click();
    await phone.getByRole("button", { name: "返回准备房" }).click();
    await expect(phone.getByRole("button", { name: "我的恢复码" })).toHaveCount(
      0,
    );
    await expect
      .poll(() =>
        phone.evaluate(() => sessionStorage.getItem("tablio.personalCode")),
      )
      .toBeNull();
  } finally {
    peers.forEach((p) => p.disconnect());
    await phone.close();
  }
});
