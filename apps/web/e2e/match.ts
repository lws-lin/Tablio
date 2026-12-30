import { expect, type Page } from "@playwright/test";

export const identity = (page: Page) =>
  page.getByRole("dialog", { name: "我的身份", exact: true });
export const roleName = (page: Page) =>
  identity(page).getByRole("heading", { level: 2 }).innerText();
export const confirmIdentity = (page: Page) =>
  identity(page).getByRole("button", { name: "确认身份" }).click();
export const closeIdentity = (page: Page) =>
  identity(page).getByRole("button", { name: "收起身份" }).click();
export const details = (page: Page) =>
  page.getByRole("region", { name: "对局详情", exact: true });

export const resultDialog = (page: Page) =>
  page.getByRole("dialog", { name: "本局结果", exact: true });

export async function expectResult(
  page: Page,
  title: string | RegExp = /^(好人阵营获胜|狼人阵营获胜|本局平局)$/,
  reason?: string,
) {
  const dialog = resultDialog(page);
  await expect(dialog).toBeVisible({ timeout: 20000 });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate((el) => el.matches("dialog:modal"))).toBe(true);
  await expect(
    dialog.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  if (reason) await expect(dialog).toContainText(reason);
  await expect(dialog.getByRole("button", { name: "查看复盘" })).toBeInViewport(
    { ratio: 1 },
  );
  return dialog;
}

export async function viewReplay(page: Page) {
  const dialog = resultDialog(page);
  await dialog.getByRole("button", { name: "查看复盘", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "本局结束", exact: true }),
  ).toBeVisible();
  await expect(
    details(page).getByRole("heading", { name: "全局复盘" }),
  ).toBeVisible();
}

// Capture browser speech requests without sending audio to the device.
export const recordSpeech = (page: Page, finish = true) =>
  page.addInitScript((finish) => {
    const lines: string[] = [];
    Object.assign(window, { lines });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => [],
        cancel: () => {},
        speak: (u: SpeechSynthesisUtterance) => {
          lines.push(u.text);
          if (finish) u.onend?.call(u, {} as SpeechSynthesisEvent);
        },
      },
    });
  }, finish);

export const spoken = (page: Page) =>
  page.evaluate(() => Reflect.get(window, "lines") as string[]);

export async function checkMatchSeats(page: Page, count: number) {
  // A modal makes the board inert. Measure its geometry even while the card is open.
  const group = page.locator('[role="group"][aria-label="对局座位"]');
  const seats = group.locator("button");
  const center = page.locator('[role="region"][aria-label="对局详情"]');
  await expect(seats).toHaveCount(count);
  await expect(center).toBeInViewport({ ratio: 1 });
  expect(
    await center.evaluate((region) => {
      const frame = getComputedStyle(region.parentElement!);
      const nested = [...region.querySelectorAll("*")].filter(
        (el) =>
          /auto|scroll/.test(getComputedStyle(el).overflowY) &&
          el.scrollHeight > el.clientHeight,
      );
      return {
        border: frame.borderWidth,
        radius: frame.borderRadius,
        overflowY: getComputedStyle(region).overflowY,
        horizontal: region.scrollWidth - region.clientWidth,
        nested: nested.length,
      };
    }),
  ).toEqual({
    border: "0px",
    radius: "0px",
    overflowY: expect.stringMatching(/^(auto|scroll)$/),
    horizontal: 0,
    nested: 0,
  });
  const middle = (await center.boundingBox())!;
  const rects = await seats.evaluateAll((buttons) =>
    buttons.map((button) => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      const seat = Number.parseInt(button.getAttribute("aria-label")!, 10);
      // The current player's gold ring insets their image by a few pixels.
      const avatar = button.querySelector("img")!.getBoundingClientRect();
      const avatarY = avatar.top + avatar.height / 2;
      return { seat, left, right, top, bottom, avatarY };
    }),
  );
  const viewport = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    overflow: [
      scrollX,
      scrollY,
      document.documentElement.scrollWidth - innerWidth,
      document.documentElement.scrollHeight - innerHeight,
    ],
  }));
  expect(viewport.overflow).toEqual([0, 0, 0, 0]);
  if (viewport.width <= 430 && viewport.height > viewport.width) {
    const edges = await group.evaluate((el) => {
      const { left, right } = el.closest("section")!.getBoundingClientRect();
      return [left, right];
    });
    expect(edges).toEqual([0, viewport.width]);
  }
  expect(rects.map((r) => r.seat)).toEqual(
    Array.from({ length: count }, (_, i) => i + 1),
  );
  const rows = Math.ceil(count / 2);
  const left = rects.slice(0, rows);
  const right = rects.slice(rows);
  if (count % 2 === 1) {
    expect(right[0].top).toBeCloseTo(left[0].top, 1);
    for (const [i, seat] of right.entries())
      expect(seat.avatarY, "第 " + (i + 1) + " 行头像").toBeCloseTo(
        left[i].avatarY,
        0,
      );
  }
  expect(Math.max(...left.map((r) => r.right))).toBeLessThanOrEqual(middle.x);
  expect(Math.min(...right.map((r) => r.left))).toBeGreaterThanOrEqual(
    middle.x + middle.width,
  );
  for (const column of [left, right]) {
    expect(new Set(column.map((r) => r.left)).size).toBe(1);
    expect(
      column.every(
        (r, i) =>
          r.left >= 0 &&
          r.right <= viewport.width &&
          r.right > r.left &&
          r.top >= (i ? column[i - 1].bottom : 0) &&
          r.bottom > r.top &&
          r.bottom <= viewport.height,
      ),
    ).toBe(true);
  }
  return rects;
}

// Observe actual decoded, looping Web Audio sources. Never count microphone
// input, voice frames or speech synthesis as background music.
export const monitorMusic = (page: Page) =>
  page.addInitScript(() => {
    const sources = new Set<AudioBufferSourceNode>();
    const state = { starts: 0, duration: 0 };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      start.apply(this, args);
      if (!this.loop || !this.buffer) return;
      state.starts++;
      state.duration = this.buffer.duration;
      sources.add(this);
      this.addEventListener("ended", () => sources.delete(this));
    };
    Reflect.set(window, "nightTrack", () => ({
      ...state,
      playing: [...sources].filter((s) => s.context.state === "running").length,
    }));
  });

export const music = (page: Page) =>
  page.evaluate(
    () =>
      Reflect.get(window, "nightTrack")() as {
        starts: number;
        playing: number;
        duration: number;
      },
  );
