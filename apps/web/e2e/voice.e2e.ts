import { test, expect, type Page } from "@playwright/test";
import {
  confirmIdentity,
  identity,
  roleName,
  monitorMusic,
  music,
} from "./match";

test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--mute-audio",
      "--autoplay-policy=no-user-gesture-required",
    ],
  },
});

const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const bar = (p: Page) => p.getByRole("group", { name: "房间语音" });
const phase = (p: Page, name: string) =>
  expect(p.locator("h1")).toHaveText(name, { timeout: 15000 });

// Each player injects a distinct test tone as a MediaStream. Inspect the
// actual decoded and mixed signal after the compressor on each other device.
async function setup(p: Page, seat: number, deny = false) {
  await p.addInitScript(
    ({ seat, deny }) => {
      localStorage.setItem("tablio.nickname", "玩家" + seat);
      let requests = 0;
      let track: MediaStreamTrack | undefined;
      let analyser: AnalyserNode | undefined;
      const frequency = (n: number) => 250 + n * 250;
      navigator.mediaDevices.getUserMedia = async () => {
        requests++;
        if (deny && !sessionStorage.getItem("deniedOnce")) {
          sessionStorage.setItem("deniedOnce", "1");
          throw new DOMException("blocked", "NotAllowedError");
        }
        const c = new AudioContext();
        const source = c.createOscillator();
        const gain = c.createGain();
        Reflect.set(window, "tone", (on: boolean) => {
          gain.gain.value = on ? 1 : 0;
        });
        const destination = c.createMediaStreamDestination();
        source.frequency.value = frequency(seat);
        source.connect(gain).connect(destination);
        source.start();
        await c.resume();
        track = destination.stream.getAudioTracks()[0];
        return destination.stream;
      };
      const create = AudioContext.prototype.createDynamicsCompressor;
      AudioContext.prototype.createDynamicsCompressor = function () {
        const output = create.call(this);
        analyser = this.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0;
        output.connect(analyser);
        return output;
      };
      Object.assign(window, {
        device: () => ({
          requests,
          enabled: track?.enabled,
          state: track?.readyState,
        }),
        heard: () => {
          const result: number[] = [];
          if (!analyser) return result;
          const bins = new Float32Array(analyser.frequencyBinCount);
          analyser.getFloatFrequencyData(bins);
          for (let n = 1; n <= 7; n++) {
            const i = Math.round(
              (frequency(n) * analyser.fftSize) / analyser.context.sampleRate,
            );
            if (bins[i] > -40) result.push(n);
          }
          return result;
        },
      });
    },
    { seat, deny },
  );
}
const device = (p: Page) => p.evaluate(() => Reflect.get(window, "device")());
const heard = (p: Page) =>
  p.evaluate(() => Reflect.get(window, "heard")() as number[]);
const speakers = (p: Page) =>
  p
    .locator('button:has([role="img"][aria-label="正在说话"])')
    .evaluateAll((nodes) =>
      nodes.map((n) => Number.parseInt(n.getAttribute("aria-label")!, 10)),
    );
async function checkStrip(p: Page) {
  const code = (await p.locator("h2").boundingBox())!;
  const invite = (await button(p, "邀请好友").boundingBox())!;
  const settings = (await button(p, "房间设置").boundingBox())!;
  expect(code.x + code.width).toBeLessThan(invite.x);
  expect(invite.x + invite.width).toBeLessThan(settings.x);
  expect(settings.y).toBeCloseTo(invite.y, 0);
  expect(code.y).toBeLessThan(invite.y + invite.height);
  expect(code.y + code.height).toBeGreaterThan(invite.y);
}
const check = (p: Page, seats: number[]) =>
  expect
    .poll(() => heard(p), { intervals: [100, 150, 250], timeout: 3800 })
    .toEqual(seats);
const snap = async (p: Page, name: string) => {
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBe(0);
  await p.screenshot({
    path: "test-results/voice/" + name + ".png",
    fullPage: true,
  });
};

test("Chrome 虚拟麦克风仅在线上房间启用，切到后台停麦，返回前台恢复", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    let requests = 0;
    let track: MediaStreamTrack | undefined;
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      requests++;
      const stream = await open(constraints);
      track = stream.getAudioTracks()[0];
      return stream;
    };
    Object.assign(window, {
      device: () => ({
        requests,
        enabled: track?.enabled,
        state: track?.readyState,
      }),
    });
  });
  await page.goto("/");
  await button(page, "线下同桌").click();
  await button(page, "创建房间").click();
  await expect(page.locator("h2")).toHaveText(/^\d{6}$/);
  expect((await device(page)).requests).toBe(0);
  await button(page, "房间设置").click();
  await button(page, "线上异地").click();
  await button(page, "完成").click();
  await expect(bar(page)).toContainText("全房语音");
  for (const hidden of [true, false]) {
    await page.evaluate((value) => {
      Object.defineProperty(document, "hidden", { configurable: true, value });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await expect
      .poll(() => device(page))
      .toEqual({
        requests: 1,
        enabled: !hidden,
        state: "live",
      });
  }
  await button(page, "退出房间").click();
  await expect(bar(page)).toHaveCount(0);
  expect((await device(page)).state).toBe("ended");
});

test("拒绝麦克风可收听、重试，手动闭麦跨刷新保留，切到线下和离开时释放设备", async ({
  page,
  browser,
}) => {
  const other = await browser.newPage({
    viewport: { width: 320, height: 640 },
  });
  const separate = await browser.newPage();
  try {
    await setup(page, 1);
    await setup(other, 2, true);
    await setup(separate, 3);
    await page.goto("/");
    await separate.goto("/");
    await button(page, "创建房间").click();
    await button(separate, "创建房间").click();
    await expect(bar(page)).toContainText("全房语音");
    await other.goto(page.url());
    await expect(bar(other)).toContainText("仅收听");
    await check(other, [1]);
    await snap(other, "denied");
    await button(other, "重试麦克风").click();
    await check(page, [2]);
    await check(separate, []);
    await button(other, "手动闭麦").click();
    await check(page, []);
    await check(other, [1]);
    await other.reload();
    await expect(button(other, "开启麦克风")).toBeVisible();
    await check(other, [1]);
    expect((await device(other)).requests).toBe(0);
    await button(other, "开启麦克风").click();
    await check(page, [2]);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole("button", { name: /配置板子/ }).click();
    await button(page, "18 人").click();
    await button(page, "保存板子").click();
    await expect(page.getByText("18 人局 · 社交推理")).toBeVisible();
    await button(page, "准备好了").click();
    await expect(button(page, "取消准备")).toBeVisible();
    await checkStrip(page);
    await expect.poll(() => speakers(page)).toEqual([1, 2]);
    await snap(page, "host-18");
    await button(page, "房间设置").click();
    await button(page, "线下同桌").click();
    await button(page, "完成").click();
    await expect(bar(other)).toHaveCount(0);
    expect((await device(other)).state).toBe("ended");
    await button(page, "房间设置").click();
    await button(page, "线上异地").click();
    await button(page, "完成").click();
    await check(other, [1]);
    await button(other, "返回大厅并保留座位").click();
    await expect(bar(other)).toHaveCount(0);
    expect((await device(other)).state).toBe("ended");
    await check(page, []);
  } finally {
    await other.close();
    await separate.close();
  }
});

test("六人线上语音从准备房到狼队夜聊、遗言、出局收听、轮流发言和暂停", async ({
  page,
  browser,
}) => {
  test.setTimeout(65000);
  const players = [page];
  try {
    for (let n = 1; n <= 6; n++) {
      const p =
        n === 1
          ? page
          : await browser.newPage({ viewport: { width: 320, height: 640 } });
      if (n > 1) players.push(p);
      await setup(p, n);
      await monitorMusic(p);
      await p.goto(n === 1 ? "/" : page.url());
      if (n === 1) {
        await button(page, "创建房间").click();
        await page.getByRole("button", { name: /配置板子/ }).click();
        await page.getByRole("tab", { name: "计时" }).click();
        for (const [name, time] of [
          ["夜间行动", "15"],
          ["女巫", "6"],
        ])
          await page.getByRole("spinbutton", { name, exact: true }).fill(time);
        await button(page, "保存板子").click();
      }
      await expect(bar(p)).toContainText(
        n <= 3 ? "已开麦" : "排队第 " + (n - 3),
      );
    }
    const all = (task: (p: Page, i: number) => Promise<unknown>) =>
      Promise.all(players.map(task));
    const verifyMics = async (open: number[]) => {
      await all(async (p, i) => {
        await expect
          .poll(async () => (await device(p)).enabled)
          .toBe(open.includes(i + 1));
        await check(
          p,
          open.filter((n) => n !== i + 1),
        );
        await expect.poll(() => speakers(p)).toEqual(open);
      });
    };
    await verifyMics([1, 2, 3]);
    await snap(page, "room");
    await snap(players[1], "mobile");
    await snap(players[3], "queue");
    for (const [width, height] of [
      [320, 568],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await checkStrip(page);
      await expect(button(page, "准备好了")).toBeInViewport({ ratio: 1 });
      await snap(page, "host-" + width);
    }
    // Quiet but connected players must not light the voice indicator.
    await page.evaluate(() => Reflect.get(window, "tone")(false));
    await expect.poll(() => speakers(players[1])).toEqual([2, 3]);
    await expect.poll(() => speakers(page)).toEqual([2, 3]);
    expect((await device(page)).enabled).toBe(true);
    await page.evaluate(() => Reflect.get(window, "tone")(true));
    await expect.poll(() => speakers(players[1])).toEqual([1, 2, 3]);
    await button(players[3], "取消排队").click();
    await expect(bar(players[4])).toContainText("排队第 1");
    await button(players[1], "手动闭麦").click();
    await verifyMics([1, 3, 5]);
    await button(players[3], "开启麦克风").click();
    await expect(bar(players[3])).toContainText("排队第 2");
    await button(players[1], "开启麦克风").click();
    await expect(bar(players[1])).toContainText("排队第 3");
    await players[4].evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(bar(players[5])).toContainText("已开麦");
    expect((await device(players[4])).enabled).toBe(false);
    await players[4].evaluate(() => {
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(bar(players[4])).toContainText("排队第 3");
    await verifyMics([1, 3, 6]);
    await all((p) => button(p, "准备好了").click());
    await button(page, "开始游戏").click();
    const toggleMusic = (p: Page) =>
      p.getByRole("switch", { name: "夜间音乐" });
    await toggleMusic(page).click();
    await expect(toggleMusic(page)).not.toBeChecked();
    await expect(toggleMusic(players[1])).toBeChecked();
    await all((p) => button(p, "查看身份").click());
    await all((p) => check(p, []));
    const roles = await Promise.all(players.map(roleName));
    const wolfSeats = roles.flatMap((role, i) =>
      role === "普通狼人" ? [i + 1] : [],
    );
    expect(wolfSeats).toHaveLength(2);
    const victim = roles.indexOf("平民") + 1;
    await all(confirmIdentity);
    await phase(page, "夜间行动");
    await all(async (p, i) =>
      expect.poll(async () => (await music(p)).playing).toBe(i ? 1 : 0),
    );
    await toggleMusic(players[1]).click();
    await expect.poll(async () => (await music(players[1])).playing).toBe(0);
    expect((await music(players[2])).playing).toBe(1);
    await Promise.all(
      wolfSeats.map(async (n) => {
        const p = players[n - 1];
        await expect(bar(p)).toContainText("狼队私聊");
        await expect(button(p, "查看身份")).toBeVisible();
        await expect(identity(p)).toHaveCount(0);
        await expect(p.getByLabel("狼队消息")).toBeVisible();
        await p
          .getByRole("group", { name: "对局座位" })
          .getByRole("button")
          .nth(victim - 1)
          .click();
        await button(p, "袭击 " + victim + " 号").click();
        await check(
          p,
          wolfSeats.filter((x) => x !== n),
        );
      }),
    );
    await all(async (p, i) => {
      const wolf = wolfSeats.includes(i + 1);
      expect((await device(p)).enabled).toBe(wolf);
      await expect.poll(() => speakers(p)).toEqual(wolf ? wolfSeats : []);
      if (!wolf) {
        await expect(bar(p)).not.toContainText("狼");
        await expect(p.getByLabel("狼队消息")).toHaveCount(0);
        expect(await heard(p)).toEqual([]);
      }
    });
    await snap(players[wolfSeats[0] - 1], "wolves");
    const seer = players[roles.indexOf("预言家")];
    await expect(button(seer, "不查验")).toHaveCount(0);
    await seer
      .getByRole("group", { name: "对局座位" })
      .getByRole("button")
      .nth(wolfSeats[0] - 1)
      .click();
    await button(seer, "查验 " + wolfSeats[0] + " 号").click();
    await expect(page.locator("h1")).toHaveText("女巫行动", { timeout: 3000 });
    expect(await music(players[2])).toMatchObject({ starts: 1, playing: 1 });
    const witch = players[roles.indexOf("女巫")];
    const report = seer.getByRole("dialog", { name: "查验结果" });
    await expect(report).toContainText("狼人阵营");
    await expect(witch.getByRole("dialog", { name: "查验结果" })).toHaveCount(
      0,
    );
    await button(seer, "知道了").click();
    await expect(report).toHaveCount(0);
    await expect(witch.getByText(/今晚遇袭/)).toContainText(victim + " 号");
    await expect(identity(witch)).toHaveCount(0);
    await expect(button(witch, "救 " + victim + " 号")).toBeEnabled();
    await expect(players[victim - 1].getByText(/今晚遇袭/)).toHaveCount(0);
    // A draft alone must leave the witch phase open and the room silent.
    await button(witch, "不用药").click();
    await all((p) => check(p, []));
    await all(async (p) => expect(await speakers(p)).toEqual([]));
    await expect(
      witch
        .getByRole("group", { name: "女巫用药" })
        .getByRole("button", { name: "完成", exact: true }),
    ).toBeEnabled();
    await phase(page, "发表遗言");
    await all(async (p) =>
      expect.poll(async () => (await music(p)).playing).toBe(0),
    );
    await all((p, i) => check(p, i + 1 === victim ? [] : [victim]));
    await button(players[victim - 1], "结束发言").click();
    await phase(page, "轮流发言");
    await expect(bar(players[victim - 1])).toContainText("已出局");
    const speaker = Number(
      (await page.getByText(/号正在发言/).innerText()).match(/\d+/)![0],
    );
    await all((p, i) => check(p, i + 1 === speaker ? [] : [speaker]));
    await all((p) => expect.poll(() => speakers(p)).toEqual([speaker]));
    await snap(players[victim - 1], "listen");
    await button(page, "对局菜单").click();
    await button(page, "暂停游戏").click();
    await phase(page, "游戏暂停");
    await all((p) => check(p, []));
    await page.getByRole("button", { name: "继续游戏" }).last().click();
    await check(players[victim - 1], [speaker]);
    await button(players[speaker - 1], "结束发言").click();
    await expect
      .poll(async () => (await device(players[speaker - 1])).enabled)
      .toBe(false);
    await expect.poll(() => heard(players[speaker - 1])).toHaveLength(1);
    await all(async (p) => expect((await device(p)).requests).toBe(1));
  } finally {
    await Promise.all(players.slice(1).map((p) => p.close()));
  }
});
