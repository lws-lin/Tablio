# 05-C4 对局持久化与时钟恢复

[服务端对局模块](../../apps/server/src/persistence/runtime.ts)使用 PostgreSQL 16、Drizzle ORM 和 postgres.js。一个数据库对应一个运行中的 Tablio 服务进程。启动新实例前先关闭旧实例，避免两个调度器同时恢复同一批房间。

## 本地运行

项目根目录执行 `pnpm install --frozen-lockfile` 安装依赖。服务端和迁移命令优先读取终端的 `DATABASE_URL`，未设置时读取项目根目录的 `.env`。配置并迁移后，网页自动进入正式模式。若需临时切换到六人体验房，可在 macOS 或 Linux 下执行 `DATABASE_URL='' pnpm dev`，体验房重启后清空。

有可用的 PostgreSQL 实例时，在当前终端设置 `DATABASE_URL`，使用独立的应用数据库，并在首次启动及升级后运行 `pnpm db:migrate`。表结构变更由 `pnpm db:generate` 生成，检查 SQL 和元数据后一并提交。迁移历史保存在 `tablio_migrations`。测试使用独立 schema，迁移中的表引用应遵循连接的 search_path。

也可以使用项目自带的 [Docker Compose](../../compose.yaml)。先启动 Docker Desktop。以下命令适用于 macOS 或 Linux。只有在首次创建且没有旧数据卷时才生成新密码。已有 `.env` 时跳过生成步骤。请保管好该文件，已有数据卷时需沿用原密码。

```sh
if [ ! -e .env ]; then
  (
    umask 077
    password="$(openssl rand -hex 24)" || exit 1
    printf 'TABLIO_DB_PASSWORD=%s\nDATABASE_URL=postgresql://tablio:%s@127.0.0.1:55432/tablio\n' "$password" "$password" > .env
  )
fi
```

以后在项目根目录运行以下命令即可启动。重复运行迁移只会应用尚未执行的版本。

```sh
docker compose up -d --wait postgres
pnpm db:migrate
pnpm dev
```

本地数据库只监听 127.0.0.1。停止容器可用 `docker compose stop postgres`，数据保留在命名卷中。设置了连接地址后，后端会在监听端口前恢复进行中的对局。如果连不上数据库或缺少表，启动会报错，避免在空数据上继续游戏。代码通过进程环境读取变量，请勿提交连接串和密码。

## 升级记录

已有数据库沿用原数据卷和密码，启动新版后端前运行 `pnpm db:migrate`。在 `/api/health` 确认 `mode` 为 `formal`，再检查大厅是否显示「线上」「线下」。[迁移目录](../../apps/server/drizzle/)中的 SQL 和元数据需要一起保留。

| 版本 | 数据变化 |
| --- | --- |
| `0000_match_storage` | 房间、成员、快照、对局成员、事件和行动回执 |
| `0001_speaker_clock` | 离线发言等待的截止时间与暂停剩余时间 |
| `0002_abort_poll` | 中止投票状态与冷却截止时间 |
| `0003_member_avatar` | 成员头像缩略图，空值使用默认头像 |
| `0004_room_narration` | 房间模式与指定播报成员，原有房间默认线上 |

线下房的 `narrator_id` 为空时由当前房主播报，指定其他玩家时保存成员 ID，换座不影响播报。线上房的 `narrator_id` 必须为空。房主切换模式会递增 `config_version`，旧的准备确认随之失效。

## 数据库验收

测试使用单独的 `TEST_DATABASE_URL`。账号需要在测试库里创建和删除 schema 的权限。每个用例使用随机名称的独立 schema，执行完整迁移，最后只清理自己的测试 schema。

```sh
# 首次为本地容器创建测试库
docker compose exec -T postgres createdb -U tablio tablio_test
export TEST_DATABASE_URL="$(node --env-file=.env -p 'const url = new URL(process.env.DATABASE_URL); url.pathname = "/tablio_test"; url.href')"
pnpm test:db
pnpm test
TABLIO_TEST_FORMAL=1 pnpm --filter @tablio/web exec playwright test
```

没有设置测试地址时，`pnpm test` 跳过数据库用例，`pnpm test:db` 直接报错。用例见 [postgres.test.ts](../../apps/server/src/persistence/postgres.test.ts)。其中的故障注入会故意拒绝写入，用来核对事务回滚、重复请求和定时器重试。

## 接入顺序

1. 房间服务完成会话认证后，使用 [saveLobby](../../apps/server/src/persistence/lobby.ts) 保存受信任的准备房和板子。成员 ID 和邀请 ID 沿用 UUID，房间码只负责查找。
2. 通过 `MatchRuntime.send` 将房间命令、玩家行动、连接变化和到期任务串行提交。房主改动配置会递增版本并清空准备。开局在事务内重新确认版本、房主、人数、座位、在线和准备状态。
3. [事务层](../../apps/server/src/persistence/store.ts)依次锁房间和当前对局，再写快照、事件、成员或行动回执。相同成员重试同一局同一编号的相同内容可取得原成功回执，编号复用且内容不同会被拒绝。回执只存摘要和成功记录。
4. 提交成功后更新计时任务。通知只代表数据已提交，通信层按个人视图去重，只有本人可见信息改变时才推送，重连和主动同步时重新下发。调用 `runtime.view(matchId, memberId, connectionVersion)` 时，成员 ID 和连接代次必须取自认证会话。禁止把快照、内部计时任务、数据库错误参数或事件表直接发给客户端。
5. 正常结束后，可将房间退回准备状态。新一局使用新 ID 并重新发牌。只有原局成员可以读取复盘。正常复盘按实际结束时间保留 7 天，到期即拒绝读取。启动和定期清理会移除过期对局及关联座位、事件和回执，保留同一房间的新局。全员离线超时中止时直接删除未完成的对局，不生成复盘。

## 计时与故障恢复

| 情况 | 服务端处理 |
| --- | --- |
| 正常运行 | 单调时钟计时，命令进入房间队列时记录时间。到达截止时刻先补结算，再校验新行动。每秒批量更新活跃计时任务的检查点，版本和计时代次不匹配时跳过 |
| 主动暂停 | 仅房主可操作。保存游戏和离线发言的剩余时间，禁止玩法操作。管理倒计时继续 |
| 中止投票 | 锁定发起时的存活名单并冻结游戏 30 秒。过半立即中止，房主断线不取消。未通过则恢复原暂停状态，2 分钟内无法再次发起。重启保留投票和冷却的剩余时间 |
| 服务停机 | 正常退出等待队列完成并写入最后的检查点。重启用截止时间减去检查点得到剩余时长，游戏及管理时钟均不扣停机时间。异常退出可能回退至最近一次成功检查点，数据库不可用时可能超过一秒 |
| 重连 | 重启后所有连接均标记离线，旧连接代次失效。之前已离线者保留原倒计时。发言人离线等待 10 秒，期间重连可使用原发言剩余时间 |
| 房主离线 | 保留权限 60 秒，到期交给座位号最小的在线成员。无人在线时等待有人恢复。全员连续离线 30 分钟关闭房间 |
| 版本不兼容 | 冻结该局并报告房间 ID，保留原记录。使用兼容版本或完成迁移后再恢复，不自动重新发牌 |

## 个人恢复码

采用方案 A。开局后可在「我的恢复码」里反复查看、复制和重新生成。默认遮挡，切到后台、失去焦点或关闭弹窗时隐藏。当前标签页用 `sessionStorage` 保存本人明文，服务端仅保存恢复码摘要。丢失本地码但仍持有会话时可重新生成。会话和恢复码都丢失时，房主也无法代为找回。

网页体验房通过 [Socket.IO](../../apps/server/src/app.ts) 向各自连接单独发送 `personalCode`。公开快照、开局回执、二维码和邀请链接都不含个人码。新设备用房间码和恢复码找回原座。按来源和房间限制尝试，成功的请求不占用同一 Wi-Fi 下其他玩家的额度。

正式对局通过 [MatchRuntime](../../apps/server/src/persistence/runtime.ts) 处理，已接入[网页通信层](../../apps/server/src/formal.ts)。

- 准备房可通过 `saveLobby` 的第四个参数传入按成员 ID 索引的会话令牌。发牌事务写入会话和恢复码摘要，提交成功后 `onDeal` 逐人交付，仅向对应的认证连接发送。绑定时预留下一局的会话令牌，只有开局提交后生效。发牌通知丢失时原标签页可用预留令牌恢复，再生成个人恢复码。
- 原设备持会话令牌重连，成功后核对恢复码代次。手动换码用 `regenerate`，从连接取成员 ID 和连接代次。仅向发起人回复新码。
- 新设备调用 `recover(roomCode, recoveryCode, source)`，来源由服务端取得。在房间锁内确认局次并轮换会话、连接代次与恢复码。提交后的 `onReplaced` 应先撤销旧连接的订阅，换机结果只回复新连接。旧连接发来的行动、读视图请求和离线回调均会失效。
- 终局清除恢复码摘要，中止删除对局。再来一局会分配新的恢复码。恢复码不进入行动回执、事件、复盘或游戏快照。
