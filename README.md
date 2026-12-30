# Tablio

面向好友聚会的桌游平台。狼人杀支持 5～18 人，程序自动主持。线上异地支持房间语音，线下同桌可指定一台手机播报。未配置数据库时提供六人体验房。

**当前进度 · 05-D 回归与发布验收**　[开发路线图](docs/development-plan.md) · [大厅与好友邀请](docs/game-lobby.md) · [六人模拟对局 · 15 张截图](docs/werewolf/screenshots/local-six/README.md)

[狼人杀完整游戏规则 V1.0](docs/werewolf/game-rules.md) 收录预设、角色、对局流程、结算和异常恢复规则。

[05-B 引擎架构设计](docs/werewolf/engine-design.md) · [引擎测试矩阵](docs/werewolf/engine-tests.md)

后续界面开发请沿用[已确认的 UI 风格与交互约定](AGENTS.md)。

## 本地开发

建议使用 Node.js 22.12+ 和 pnpm 10.33.4。本次也在 Node.js 20.19.5 下通过构建和测试。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 http://localhost:5173 ，在游戏大厅确认昵称，点击狼人杀卡片上的「建房」。另开一个空白标签页访问同一网址，用不同昵称和六位房间码加入。点击空位换座，切换准备状态，在另一页确认同步。准备房中刷新页面可恢复原座，断线会取消准备并保留座位 60 秒。

开发服务器默认仅本机访问。Vite 把 /api 和 /socket.io 转发到 127.0.0.1:3001。未设置 DATABASE_URL 时，体验房存于内存，重启后清空。恢复凭证暂存于当前标签页的 sessionStorage。

## 05-C5 正式对局

首次使用按[本地数据库说明](docs/werewolf/persistence.md#本地运行)配置 PostgreSQL。**从旧版升级时也要运行迁移**，当前最新版本为 `0004_room_narration`，已有房间默认线上。Docker Desktop 启动后，在项目根目录执行以下命令。后端和迁移命令会自动读取根目录 `.env` 中的 `DATABASE_URL`，终端中显式设置的值优先。已有数据卷需沿用原密码。

```sh
docker compose up -d --wait postgres
pnpm db:migrate
pnpm dev
```

同一 Wi-Fi 下用 `pnpm dev:lan` 替代 `pnpm dev`。切换模式需重启后端，已有体验房不会迁入数据库。访问 `/api/health` 检查 mode 字段，formal 表示正式对局，preview 表示体验房。

1. 大厅显示「5–18 人」时，房主建房后可打开「配置板子」。在「角色」页点人数、用加减键分配角色，在「规则」页设置发言、技能和胜负条件，在「计时」页点数字可直接输入时长。默认 6 人，所有人都能查看规则。保存会清空准备状态。
2. 所有人在线且准备后，房主点「开始游戏」。独自翻牌并确认，全员确认后立即入夜，最迟 30 秒自动入夜。
3. 点「身份与行动」查看本人的角色、技能或狼队频道。需要目标时先点座位，再点具体行动。白天按提示发言、投票。
4. 对局菜单提供个人恢复码、暂时离席和返回大厅。房主可暂停或发起中止投票。正常结束后显示全局复盘，房主可点「再来一局」返回准备房。

## 线上异地与线下同桌

正式对局由服务器统一发牌、计时和裁决。建房前在卡片上选择「线上」或「线下」。房主在准备房也能从「房间设置」切换模式，切换后全员需重新准备。

- **线上异地** 进入正式房后允许使用麦克风，即可自动加入房间语音。夜间守卫、狼人和预言家同时行动，随后轮到女巫。
- **线下同桌** 每人一部联网设备，默认由房主手机朗读公共提示。房主可以在「房间设置 → 播报设备」选其他玩家。播报跟随该玩家，换座或出局后仍然有效。准备房移除该成员后由房主接手。
- 播报设备先点「试听」，确认中文语音和音量正常。对局中保持页面在前台，可静音或重播。语音使用设备的浏览器语音合成能力，缺少支持时按公共字幕进行。播报设备离线或切到后台时，房主可在「对局菜单 → 播报设备」接手。看牌和夜间只允许切回房主设备。
- **线下入夜** 听到「天黑了，所有玩家请闭眼」后，全员闭眼。按守卫、狼人、预言家、女巫的顺序，听到自己角色的睁眼口令，再点「身份与行动」。预言家在闭眼前私下确认查验结果。每组听到闭眼口令后收起手机，直到「天亮了，所有玩家请睁眼」。
- 只安排板子中的角色。守卫、狼队、预言家各有一段「夜间行动」时间，默认每组 30 秒，女巫默认 20 秒。角色出局或药品用完后，原时段照常保留。公共语音不会读出夜间选择、狼聊或查验结果。
- 正常播报时，睁眼口令结束后才开始行动计时。若播报中断，服务端按预设时长继续。线下闭眼游玩前请先确认能听清外放，听不到时可由房主暂停并接回播报。

在 GitHub 查看[六人模拟对局](docs/werewolf/screenshots/local-six/README.md)，或在本地浏览器打开[交互图集](docs/werewolf/screenshots/local-six/index.html)。截图包含多位模拟玩家的私密视角。重新生成截图的方法见[回归测试说明](docs/werewolf/engine-tests.md#six-player)。

## 线上房间语音

[查看六人模拟对局截图](docs/werewolf/screenshots/online-voice/README.md)，包含麦克风授权、排队补位、狼队私聊和出局收听。

本机可打开 [localhost 开发页](http://localhost:5173/)。手机扫码或好友异地加入需要设备信任的 HTTPS 站点。普通局域网 HTTP 地址仍可进行游戏，无法使用麦克风。详见 [MDN 麦克风访问条件](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#privacy_and_security)。

**每个线上房间最多同时 3 人开麦。** 服务器按申请顺序分配麦位。满员后其他人继续收听，界面显示排队顺序。有人闭麦、切到后台、断线或离开时，下一位自动开麦。点「取消排队」可保持闭麦，再次申请时排到队尾。进入新阶段后按当前发言权限重新分配。

| 阶段 | 可申请开麦的玩家 | 可以听见的玩家 |
| --- | --- | --- |
| 准备房、赛后复盘 | 所有人 | 全房 |
| 狼队行动 | 存活狼队成员 | 存活狼队成员 |
| 竞选、轮流发言、插麦、PK、遗言 | 当前发言位 | 全房 |
| 自由讨论 | 存活玩家 | 全房 |
| 看牌、女巫行动、各类投票、暂停及其他操作阶段 | 无 | 无 |

- 绿色麦克风表示当前已开麦。手动闭麦后，即使轮到你也会保持关闭。可随时恢复自动开麦。同一标签页刷新或重连保留本房间的闭麦选择。
- 头像旁的绿色声波表示检测到该玩家的声音。轮流发言时，黄色麦克风标出当前发言位。线下同桌只显示发言位，无需麦克风授权。
- 拒绝授权仍能收听和操作。在浏览器站点权限里允许麦克风后，点「重试」。若浏览器拦截自动播放，点「启用语音」。建议全程戴耳机并保持游戏在前台。
- 切到后台会暂停收发，回到前台按当前阶段恢复。返回大厅、离开房间、断线或切到线下时释放设备。服务端按座位权限转发语音，不保存录音。详见[技术说明](docs/werewolf/engine-design.md#online-voice)。

本地已有受信任的证书时，可从项目根目录启动 HTTPS 预览。证书须包含扫码链接使用的主机名或 IP，私钥保存在仓库外。后端已启动时，将下方命令最后一行替换为 `pnpm --filter @tablio/web dev:lan`。

```sh
TABLIO_HTTPS_KEY=/path/to/private-key.pem \
TABLIO_HTTPS_CERT=/path/to/certificate.pem \
pnpm dev:lan
```

## 同一 Wi-Fi 邀请

在可信局域网中，从项目根目录运行 `pnpm dev:lan`，它会启动后端并构建、预览前端。已经在运行 `pnpm dev` 时，在另一个终端单独运行 `pnpm --filter @tablio/web dev:lan` 即可复用原后端。预览使用构建快照，修改前端后需重新构建。请勿将预览端口直接暴露到公网。

1. 房主用终端显示的 Network 地址打开大厅，默认端口 4173。保持电脑开机，手机和电脑连接同一 Wi-Fi，确保网络允许设备互访。
2. 建房后点「邀请好友」。所有成员都能展示二维码或复制同一条链接。普通 HTTP 页面无法自动复制时，手动复制选中的链接。也可让好友打开同一站点输入六位码。
3. 分享地址为 /r/ 加独立随机邀请标识。只在原标签页保留恢复凭证。刷新可恢复原座，从 localhost 切换到局域网 IP 会被当作不同浏览器会话。
4. 公网预留配置为 `apps/web/.env.local` 中的 `VITE_PUBLIC_ORIGIN=https://你的域名`。重启或重新构建后生效。需要自行部署同一套后端、代理 /socket.io 和 /api，并让 /r/* 回退到 index.html。单独设置域名不会发布站点。

## 房间规则

- 在大厅点右上角的头像或昵称打开「玩家资料」，再点带相机角标的头像选图。默认使用小猫头像，可选择不超过 8 MB 的 JPG、PNG 或 WebP 图片。浏览器居中裁剪并生成 96 × 96 缩略图，保存后在当前浏览器沿用。进入房间时只会发送缩略图。想换回小猫时，点「恢复默认」再保存。
- 准备房中，黄色标出自己，皇冠代表房主，绿勾代表已准备，灰点代表未准备。点空位上的加号即可换座，换座后要重新准备。
- 从 `apps/server/src/games.ts` 注册游戏，人数、名称和规则由服务器目录提供。体验房固定 6 人，正式对局支持 5～18 人。
- 房主可以锁定加入、控制换座、移除玩家、转让房主或解散房间。移除只释放座位，不封禁再次加入。锁房不影响原座恢复。房主退出或保留期结束时，由在线玩家中座位号最小者接任。
- 仅在六人体验房，房主开始后进入等待游戏接入页。房主返回准备房、有人离开或座位过期时重置全员准备状态。最后一人离开或房间解散后，旧链接失效。

## 换设备找回座位

1. 开局后，在对局菜单或体验房点「我的恢复码」→「查看」。可以复制或重新生成。请单独保存房间码和个人恢复码，切勿发到群里。
2. 在另一台设备打开同一服务器的大厅，点昵称旁的钥匙「找回座位」。输入 6 位房间码和 12 位个人恢复码，字母不区分大小写，可以省略短横线。
3. 确认后接回原座，保留昵称和房间权限。原设备退出，旧码失效。新设备上的「我的恢复码」会显示新码。

原标签页刷新时会自动重连。体验房仅在等待接入期间支持换机，断线后请在 60 秒内完成。主动退出、返回准备房或重启体验服都会结束本局，恢复码随之失效。正式对局的保留规则见[掉线与恢复](docs/werewolf/recovery.md)。

## 工程结构

- apps/web 包含 React、Vite、CSS Modules 前端
- apps/server 包含 Fastify、Socket.IO 服务和集成测试
- packages/contracts 维护 Zod 命令校验与共享类型
- packages/games/werewolf 提供 5～18 人板子校验、发牌和狼人杀规则引擎
- packages/testkit 提供模拟玩家客户端

## 05-C3 狼人杀对局引擎

在项目根目录运行以下测试，无需启动浏览器、数据库或房间服务。[六人对局](packages/games/werewolf/src/flow.test.ts)覆盖看牌到再来一局。[警长竞选](packages/games/werewolf/src/sheriff.test.ts)覆盖 9 人和 12 人完整对局。[角色技能](packages/games/werewolf/src/roles.test.ts)覆盖 18 人自定义局、全部 10 个角色及重复神职，并验证 5～18 人各套预设的超时结算。

```sh
pnpm exec vitest run packages/games/werewolf
pnpm exec vitest run packages/games/werewolf/src/flow.test.ts -t '六人局从看牌'
pnpm exec vitest run packages/games/werewolf -t '9 人局 ·|12 人局 ·|18 人自定义局 ·'
```

以下是独立引擎的开局示例。

```ts
import { defaultBoard } from "@tablio/werewolf";
import { createMatch, viewFor } from "@tablio/werewolf/engine";

const board = defaultBoard(6);
const players = room.members.map(({ id, seat, name }) => ({ memberId: id, seat, name }));
const result = createMatch({ board, players });
if (result.ok) {
  // 仅在服务端保留 result.state。玩家标识必须来自认证会话。
  const view = viewFor(result.state, session.member.id);
  // 仅向该玩家的连接发送非空 view。
}
```

| 服务端入口 | 用途 |
| --- | --- |
| `applyAction(state, memberId, command, ctx)` | 接收 [match.action](packages/contracts/src/werewolf.ts)。同一玩家用同一编号重试不会重复执行，改票要换新编号 |
| `timerFor(state)`、`advance(state, key, ctx)` | 取得当前计时任务，到期后推进。时间单位为毫秒。发言延时或切换阶段后，旧任务失效 |
| `viewFor(state, memberId)` | 返回该玩家可见的信息和可用操作。局外人得到 null |
| `prepareRematch(state)` | 正常结算后生成准备房数据，保留座位和板子，清空准备。全员重新准备后再调用 createMatch |

自定义时用完整的 `counts` 替换默认角色数量。保存前用 `validateBoard` 检查输入，采用返回的生效板子并展示警告。10 人起默认开启警长竞选，房主可在「配置板子 → 规则」中调整。房主可按狼种单独设置自爆权限。正式对局由[房间服务](apps/server/src/formal.ts)校验会话，并在数据库提交后逐人推送可见内容。

## 05-C4 对局持久化

配置 PostgreSQL 后，后端会在启动时恢复正式对局，并在正常停服前保存计时检查点。未配置 DATABASE_URL 时可继续使用现有大厅。正式对局默认启用持久化、重启恢复和个人恢复码。

首次配置请看[数据库启动、迁移与验收说明](docs/werewolf/persistence.md)。项目根目录提供以下命令。

- `pnpm db:migrate` 对 DATABASE_URL 指定的数据库应用迁移
- `pnpm db:generate` 根据 Drizzle 表结构生成迁移文件
- `pnpm test:db` 使用独立的 TEST_DATABASE_URL 验证事务、重启、时钟与复盘清理

## 验证与构建

- pnpm typecheck 检查工作区类型
- `pnpm --filter @tablio/web exec playwright test` 使用本机 Chrome 和独立的 3273、5273 端口验证体验房，不会复用正在进行的正式对局
- `TABLIO_TEST_FORMAL=1 pnpm --filter @tablio/web exec playwright test` 使用独立 TEST_DATABASE_URL、Chrome 及本机 3274 和 5274 端口验证正式对局
- pnpm test 运行狼人杀引擎和多人房间集成测试，设置 TEST_DATABASE_URL 后还会执行数据库测试
- pnpm build 检查类型并构建前后端，产物分别位于 apps/web/dist 和 apps/server/dist
- pnpm start 仅启动构建后的后端。可在另一终端运行 pnpm --filter @tablio/web exec vite preview 预览构建后的网页
