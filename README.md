# Tablio

面向好友聚会的桌游平台。狼人杀支持 5～18 人，程序自动主持。线上异地支持房间语音，线下同桌可指定一台手机播报。未配置数据库时提供六人体验房。

**当前进度 · 05-D 回归与发布验收**　[单人模拟](#simulation) · [对局界面](#对局界面) · [开发路线图](docs/development-plan.md) · [大厅与好友邀请](docs/game-lobby.md)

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

<a id="simulation"></a>

## 05-D1 单人模拟

运行 `pnpm dev` 后，在大厅的狼人杀封面点「单人模拟」，也可直接打开[模拟牌桌](http://localhost:5173/simulate)。只测模拟局时，在项目根目录运行 `pnpm --filter @tablio/web dev` 即可，不需要数据库或房间服务。生产构建和 `pnpm dev:lan` 的预览页没有此入口。

1. 选线上或线下、5～18 人预设和自己的身份。要测特殊角色，先点「配置板子」加入该角色。点「开始模拟」直接发牌，自己坐 1 号位，其余座位自动入座、准备和行动。
2. 点「1 号视角」可接管其他座位。点「上帝视角」查看全场身份、出局情况和操作记录，带「手动」标记的是你提交的操作。每个玩家的常规画面仍按该座位的可见范围显示。
3. 点「暂停」冻结计时与自动行动，此时仍能手动操作。点「下一阶段」让其他玩家完成选择，按截止规则结算当前阶段或当前发言位。点「1×」循环切换 1、2、5、10、30、60 倍速。选「全员托管」可自动跑到复盘。
4. 手动控制预言家时，线上先[点一名其他存活玩家的座位](docs/werewolf/screenshots/simulation/seer-choice.png)，再点[「查验 N 号」](docs/werewolf/screenshots/simulation/seer-confirm.png)。线下等预言家行动时先点「开始行动」。确认后立即弹出仅本人可见的[阵营结果](docs/werewolf/screenshots/simulation/seer-result-3.png)。本阶段可点「查看结果」重新打开，之后可点「查看身份」回看。**每晚只能确认一次**，确认后不能改选。次夜可再查同一人。
5. 等待查验时，普通视角和上帝视角的「下一阶段」都会变成「去查验」。线上点它可定位到座位区，线下还会打开本轮行动。手动查验时，单步不会跳过本轮，倍速会等你确认并关闭结果弹窗。原速仍按板子倒计时，超时未确认就跳过本夜查验，系统不会代选。遇袭当晚仍可查验。可查看[九人局连续三晚查验复盘](docs/werewolf/screenshots/simulation/seer-replay.png)。

模拟局只保存在当前页面。刷新、返回配置或再开一局会清空原记录。线上模拟不使用真人语音，两种模式开局前都可点[「播报设置」](docs/werewolf/screenshots/simulation/narration.png)试听音色。模拟速度为 1× 时播放夜间音乐，线下另有公共口令。暂停或加速时停播音乐和阶段口令，线下仍有公共字幕。两种模拟都会在结算时弹出[结果卡](docs/werewolf/screenshots/simulation/outcome-wolves.png)，倍速托管也会播报结果。模拟玩家按规则选择目标，不生成语音发言或推理对话。详见[操作截图与测试范围](docs/werewolf/engine-tests.md#simulation)。

## 05-C5 正式对局

首次使用按[本地数据库说明](docs/werewolf/persistence.md#本地运行)配置 PostgreSQL。**从旧版升级时也要运行迁移**，当前最新版本为 `0004_room_narration`，已有房间默认线上。Docker Desktop 启动后，在项目根目录执行以下命令。后端和迁移命令会自动读取根目录 `.env` 中的 `DATABASE_URL`，终端中显式设置的值优先。已有数据卷需沿用原密码。

```sh
docker compose up -d --wait postgres
pnpm db:migrate
pnpm dev
```

同一 Wi-Fi 下用 `pnpm dev:lan` 替代 `pnpm dev`。切换模式需重启后端，已有体验房不会迁入数据库。访问 `/api/health` 检查 mode 字段，formal 表示正式对局，preview 表示体验房。

1. 大厅显示「5–18 人」时，房主建房后可打开「配置板子」。在「角色」页点人数、用加减键分配角色，在「规则」页设置发言、技能和胜负条件，在「计时」页点数字可直接输入时长。新房默认为 6 人。5～18 人预设均采用屠边，所有玩家都能查看规则。保存会清空准备状态。
2. 所有人在线且准备后，房主点「开始游戏」。点牌背，在[身份弹窗](docs/werewolf/screenshots/simulation/identity-deal.png)中点「确认身份」。全员确认后立即入夜，最迟 30 秒自动入夜。
3. 对局菜单提供个人恢复码、暂时离席和返回大厅。房主可暂停或发起中止投票。
4. 正常结束时自动弹出[结果卡](docs/werewolf/screenshots/simulation/outcome-good.png)，显示并播报胜负或平局及原因。线上由各自设备朗读，线下只有指定设备播报。点喇叭可在本机重播，静音或浏览器不支持语音时仍可阅读结果。点「查看复盘」进入全局复盘，房主可点「再来一局」返回准备房。

### 对局界面

正式房和模拟局共用同一张牌桌，中央的对局信息直接显示在无边框的桌布上。[手机](docs/werewolf/screenshots/simulation/table-12-mobile.png)和[桌面](docs/werewolf/screenshots/simulation/table-12-desktop.png)都按座号分左右两列，点座位选人。人数多、屏幕窄时优先显示座号，空间不足会隐藏昵称。从[发牌](docs/werewolf/screenshots/simulation/table-deal.png)、[投票](docs/werewolf/screenshots/simulation/table-vote.png)到[复盘](docs/werewolf/screenshots/simulation/table-replay.png)，两列座位固定，只有中间的「对局详情」可以滚动。

- 点牌桌右上角的书本图标「本局规则」，可查看角色配置、规则和计时。开局后所有人都只能查看。
- 上警时先在自己头像右上角显示金色举手，报名截止后才向全桌公开。退水后举手变灰，警选结束时全部收起。[奇数局](docs/werewolf/screenshots/simulation/election-11.png)两侧头像从第一行对齐，右列末尾留空。
- 对局中按浏览器后退键会先弹出确认。正式局确认后返回大厅，座位保留，对局继续。模拟局确认后清空本局记录，取消则留在牌桌。
- [对局记录按天分组](docs/werewolf/screenshots/simulation/history-days.png)。点「第 N 天」可单独收起或展开当天记录。对局中默认展开最近有记录的一天，复盘时从第一天开始依次展开。
- [公开票型](docs/werewolf/screenshots/simulation/history-votes.png)按被投玩家的座号分组，列出每组投票人的座号和人数，弃票排在最后。超过 6 人参与投票时，点「查看票型」展开。放逐投票时警长仍计 1.5 票，人数统计只算 1 人。
- 点「查看身份」打开[仅本人可见的弹窗](docs/werewolf/screenshots/simulation/identity-12.png)，查看技能、剩余资源和查验记录。点「收起身份」、点遮罩或按 Esc 关闭，已选座位不变。切到后台会自动收起并清除未提交的选座。
- 选座、狼聊、查验、用药、发言和投票都无需翻牌。预言家必须选择一名其他存活玩家才能点「查验 N 号」，确认后立即看到仅本人可见的阵营结果。每晚只能确认一次。超时未确认时，本夜不产生查验结果，游戏继续。

### 女巫用药

新房和模拟局默认开启[「女巫同夜可用两瓶药」](docs/werewolf/screenshots/simulation/witch-rule.png)，同一名女巫可以[一晚同时救人和用毒](docs/werewolf/screenshots/simulation/witch-double.png)。房主可在「配置板子 → 规则」中关闭，改为[每晚最多用一瓶](docs/werewolf/screenshots/simulation/witch-action.png)，后选的药替换前一瓶。旧存档沿用原规则。

线上和线下都可点「救 N 号」选择解药，直接点其他存活玩家的座位选择毒药。再点一次可取消对应的药，点另一座位更换毒药目标。点「不用药」清空本夜选择。自救和同守同救规则不变。若救和毒选中同一人，该玩家仍会中毒出局。

选好后点**「完成」**锁定，所有能用药的女巫都点了「完成」便提前结束。没点的玩家仍可改选，计时结束后按最后一次选择结算。未选择视为不用药。双药同用时，复盘会显示两项操作。

## 线上异地与线下同桌

正式对局由服务器统一发牌、计时和裁决。建房前在卡片上选择「线上」或「线下」。房主在准备房也能从「房间设置」切换模式，切换后全员需重新准备。

- **线上异地** 进入正式房后允许使用麦克风，即可自动加入房间语音。夜间守卫、狼人和预言家同时行动，随后轮到女巫。正式局和模拟局都在座位区直接显示本轮可用操作，狼队文字聊天独立显示。
- **线下同桌** 每人一部联网设备，默认由房主手机朗读公共提示。房主可以在「房间设置 → 播报设备」选其他玩家。播报跟随该玩家，换座或出局后仍然有效。准备房移除该成员后由房主接手。
- **播报设置** 房主在[大厅游戏卡片](docs/werewolf/screenshots/local-six/host-setup.png)点[「播报设置」](docs/werewolf/screenshots/simulation/narration.png)，建房前即可选普通话音色、试听、设置夜间音乐。语速有 1×、1.15×（默认）、1.3×、1.5× 四档。偏好保存在本机浏览器。线上语音合成用于结算，线下还用于主持。线下更换播报设备后采用新设备的偏好，点公共字幕左侧图标可随时调整。
- **夜间音乐** 默认开启。入夜后循环播放[《月下密林》](apps/web/public/audio/night.mp3)，天亮时停止。线上每人点[「查看身份」旁的音符](docs/werewolf/screenshots/online-voice/night-music.png)开关本机音乐，不影响麦克风和其他设备。线下只在指定设备播放，主持说话时音乐自动降低音量。
- 对局中保持页面在前台，可静音或重播。语音使用设备的浏览器语音合成能力，缺少支持时按公共字幕进行。播报设备离线或切到后台时，房主可在「对局菜单 → 播报设备」接手。看牌和夜间只允许切回房主设备。
- **线下入夜** 听到「天黑了，请闭眼」后，全员闭眼。守卫、狼人、预言家、女巫依次听口令睁眼。只有轮到本人且有可用操作时才显示[「开始行动」](docs/werewolf/screenshots/local-six/night-active.png)，点「收起行动」可隐藏。其余玩家直接看到[「请保持闭眼」](docs/werewolf/screenshots/local-six/night-rest.png)。只有本夜查验成功的预言家可以点「查看结果」。每组听到闭眼口令后收起手机，直到「天亮了，请睁眼」。
- **线下白天** 主持按座位号从小到大播报昨晚出局的玩家，没人出局则播报平安夜。首日有警选时，在警选结束或被自爆打断后才公布。线下模拟在 1× 运行时，即使机器人结束遗言或手动点「下一阶段」，也会先读完昨晚的结果，再提示当前发言位或操作。自爆、决斗等私密技能在对应阶段点「我的行动」查看。
- **放逐后** 最终票型、死亡技能、传徽和遗言处理完毕，若对局继续，保留白天牌桌并显示 [20 秒入夜倒计时](docs/werewolf/screenshots/twelve-player/dusk.png)。全员弃票或 PK 后无人出局也有这段时间。游戏结束时直接结算。
- **夜间计时** 守卫、狼队、预言家线上共用 30 秒，线下每组各 30 秒，女巫单独 20 秒，均为默认上限。当前阶段可行动的玩家全部提交后立即推进。空守、空刀也算完成，狼聊不算。女巫要单独点「完成」。如果这组没有人能行动，仍保留原时长。公共语音不会读出夜间选择、狼聊或查验结果。
- 正常播报时，睁眼口令结束后才开始行动计时。若播报中断，服务端按预设时长继续。线下闭眼游玩前请先确认能听清外放，听不到时可由房主暂停并接回播报。

[六人线下对局](docs/werewolf/screenshots/local-six/README.md)和[十二人警选局](docs/werewolf/screenshots/twelve-player/README.md)是早期流程样例，包含多位模拟玩家的私密视角。六人局也可在本地打开[交互图集](docs/werewolf/screenshots/local-six/index.html)。重新生成截图的方法见[回归测试说明](docs/werewolf/engine-tests.md#six-player)。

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
| 看牌、女巫行动、各类投票、入夜倒计时、暂停及其他操作阶段 | 无 | 无 |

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
