# Tablio

面向好友聚会的桌游平台。当前提供游戏大厅和狼人杀六人准备房。详见[开发规划](docs/development-plan.md)和[游戏大厅与好友邀请规划](docs/game-lobby.md)。

[狼人杀完整游戏规则 V1.0](docs/werewolf/game-rules.md) 收录预设、角色、对局流程、结算和异常恢复规则。

[05-B 引擎架构设计](docs/werewolf/engine-design.md) · [引擎测试矩阵](docs/werewolf/engine-tests.md)

后续界面开发请沿用[已确认的 UI 风格与交互约定](AGENTS.md)。

## 本地开发

建议使用 Node.js 22.12+ 和 pnpm 10.33.4。本次也在 Node.js 20.19.5 下通过构建和测试。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 http://localhost:5173 ，在游戏大厅确认昵称，点击狼人杀卡片上的「创建房间」。另开一个空白标签页访问同一网址，用不同昵称和六位房间码加入。点击空位换座，切换准备状态，在另一页确认同步。刷新页面可恢复原座，断线会取消准备并保留座位 60 秒。

开发服务器默认仅本机访问。Vite 把 /api 和 /socket.io 转发到 127.0.0.1:3001。房间存于内存，重启后清空。恢复凭证暂存于当前标签页的 sessionStorage。当前仅供本地开发，尚未实现发牌、对局、数据库持久化和公网部署。

## 同一 Wi-Fi 邀请

在可信局域网中，从项目根目录运行 `pnpm dev:lan`，它会启动后端并构建、预览前端。已经在运行 `pnpm dev` 时，在另一个终端单独运行 `pnpm --filter @tablio/web dev:lan` 即可复用原后端。预览使用构建快照，修改前端后需重新构建。请勿将预览端口直接暴露到公网。

1. 房主用终端显示的 Network 地址打开大厅，默认端口 4173。保持电脑开机，手机和电脑连接同一 Wi-Fi，确保网络允许设备互访。
2. 建房后点「邀请好友」。所有成员都能展示二维码或复制同一条链接。普通 HTTP 页面无法自动复制时，手动复制选中的链接。也可让好友打开同一站点输入六位码。
3. 分享地址为 /r/ 加独立随机邀请标识。只在原标签页保留恢复凭证。刷新可恢复原座，从 localhost 切换到局域网 IP 会被当作不同浏览器会话。
4. 公网预留配置为 `apps/web/.env.local` 中的 `VITE_PUBLIC_ORIGIN=https://你的域名`。重启或重新构建后生效。需要自行部署同一套后端、代理 /socket.io 和 /api，并让 /r/* 回退到 index.html。单独设置域名不会发布站点。

## 房间规则

- 从 `apps/server/src/games.ts` 注册游戏，人数、名称和规则由服务器目录提供。狼人杀固定 6 人。
- 房主可以锁定加入、控制换座、移除玩家、转让房主或解散房间。移除只释放座位，不封禁再次加入。锁房不影响原座恢复。房主退出或保留期结束时，由在线玩家中座位号最小者接任。
- 六人全部在线且准备后，房主可开始，所有人进入等待游戏接入页。房主返回准备房、有人离开或座位过期时重置全员准备状态。最后一人离开或房间解散后，旧链接失效。

## 工程结构

- apps/web 包含 React、Vite、CSS Modules 前端
- apps/server 包含 Fastify、Socket.IO 服务和集成测试
- packages/contracts 维护 Zod 命令校验与共享类型
- packages/games/werewolf 提供 5～18 人板子校验和服务端发牌引擎，试玩房仍为六人
- packages/testkit 提供模拟玩家客户端

## 05-C1 狼人杀开局引擎

在项目根目录运行 `pnpm exec vitest run packages/games/werewolf`，无需浏览器、数据库或启动房间服务。以下是服务端后续接入方式。当前准备房的开始按钮仍进入等待页。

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

自定义时用完整的 `counts` 替换默认角色数量。保存前用 `validateBoard` 检查输入，采用返回的生效板子并展示警告。房主权限、全员准备、同一房间重复开局拦截和消息推送由后续房间接入阶段负责。

## 验证与构建

- pnpm typecheck 检查工作区类型
- pnpm --filter @tablio/web exec playwright test 使用本机 Chrome 验证大厅和多人入房流程
- pnpm test 在本机临时端口运行多人集成测试
- pnpm build 检查类型并构建前后端，产物分别位于 apps/web/dist 和 apps/server/dist
- pnpm start 仅启动构建后的后端。可在另一终端运行 pnpm --filter @tablio/web exec vite preview 预览构建后的网页
