import { and, eq, inArray, sql } from "drizzle-orm";
import { recoveryCode } from "@tablio/contracts";
import { recoveryDigest, RecoveryLimits } from "../recovery";
import type { Credentials } from "./credentials";
import { productionClock, type Clock, type Wakeup } from "./clocks";
import type { Database } from "./database";
import { members, rooms } from "./schema";
import {
  checkpoint,
  cleanExpired,
  execute,
  readView,
  type Command,
} from "./store";
import { fail, type Reply } from "./lobby";

type Job = { key: Wakeup; handle?: NodeJS.Timeout };
type Options = {
  clock?: Clock;
  manual?: boolean;
  report?: (message: string) => void;
  onCommit?: (roomId: string) => void;
  onDeal?: (roomId: string, delivery: Credentials) => void;
  onReplaced?: (
    roomId: string,
    memberId: string,
    connectionVersion: number,
  ) => void;
};

export class MatchRuntime {
  private readonly clock: Clock;
  private readonly queues = new Map<string, Promise<void>>();
  private readonly limits = new RecoveryLimits();
  private readonly jobs = new Map<string, Job>();
  private readonly report: (message: string) => void;
  private heartbeat?: NodeJS.Timeout;
  private saving?: Promise<void>;
  private nextCleanup = 0;
  private stopped = false;
  private started = false;

  constructor(
    private readonly db: Database,
    private readonly options: Options = {},
  ) {
    this.clock = options.clock ?? productionClock;
    this.report = options.report ?? console.error;
  }

  async start() {
    if (this.started || this.stopped) throw Error("对局服务已启动或关闭");
    this.started = true;
    await this.cleanup();
    await this.db
      .update(members)
      .set({
        online: false,
        readyVersion: null,
        offlineAt: this.clock.wall(),
        connectionVersion: sql`${members.connectionVersion}+1`,
      })
      .where(
        inArray(
          members.roomId,
          this.db
            .select({ id: rooms.id })
            .from(rooms)
            .where(inArray(rooms.status, ["lobby", "result"])),
        ),
      );
    const active = await this.db
      .select({ roomId: rooms.id, id: rooms.activeMatchId })
      .from(rooms)
      .where(eq(rooms.status, "playing"));
    const frozen: string[] = [];
    for (const { roomId, id } of active) {
      const result = await this.send(roomId, { type: "restore", matchId: id! });
      if (!result.ok) {
        frozen.push(roomId);
        this.report("对局快照不兼容，已冻结房间 " + roomId);
      }
    }
    if (!this.options.manual)
      this.heartbeat = setInterval(() => this.pulse(), 1000).unref();
    return frozen;
  }

  async recover(code: string, secret: string, source: string): Promise<Reply> {
    const parsed = recoveryCode.safeParse(secret);
    if (!parsed.success || !/^\d{6}$/.test(code))
      return fail("INVALID_RECOVERY");
    const release = this.limits.reserve(source, code, this.clock.now());
    if (!release) return fail("RATE_LIMIT");
    const [room] = await this.db
      .select({ id: rooms.id, matchId: rooms.activeMatchId })
      .from(rooms)
      .where(and(eq(rooms.code, code), eq(rooms.status, "playing")));
    if (!room?.matchId) return fail("INVALID_RECOVERY");
    const reply = await this.enqueue(room.id, {
      type: "claim",
      matchId: room.matchId,
      digest: recoveryDigest(room.matchId, parsed.data),
    });
    if (!reply.ok) return fail("INVALID_RECOVERY");
    release();
    return { ...reply, roomId: room.id };
  }

  send(
    roomId: string,
    cmd: Exclude<Command, { type: "claim" }>,
  ): Promise<Reply> {
    return this.enqueue(roomId, cmd);
  }

  // Capture time and order at ingress, before waiting on another transaction.
  private enqueue(roomId: string, cmd: Command): Promise<Reply> {
    if (!this.started || this.stopped)
      return Promise.reject(Error("对局服务未运行"));
    const now = this.clock.now();
    const previous = this.queues.get(roomId) ?? Promise.resolve();
    const run = previous.then(async () => {
      const commit = await execute(this.db, roomId, cmd, this.clock, now);
      for (const delivery of commit.deliveries ?? []) {
        try {
          this.options.onDeal?.(roomId, delivery);
        } catch {
          this.report("个人凭证发送失败");
        }
      }
      if (cmd.type === "claim" && commit.reply.ok && commit.reply.personal) {
        try {
          this.options.onReplaced?.(
            roomId,
            commit.reply.personal.memberId,
            commit.reply.connectionVersion!,
          );
        } catch {
          this.report("旧设备下线通知失败");
        }
      }
      if (commit.timer !== undefined) {
        this.schedule(roomId, commit.timer);
        if (cmd.type === "tick" && !commit.reply.ok) return commit.reply;
        try {
          this.options.onCommit?.(roomId);
        } catch {
          this.report("提交后通知失败，玩家可重新获取视图");
        }
      }
      return commit.reply;
    });
    const tail = run.then(
      () => {},
      () => {},
    );
    this.queues.set(roomId, tail);
    void tail.then(() => {
      if (this.queues.get(roomId) === tail) this.queues.delete(roomId);
    });
    return run;
  }

  view(matchId: string, memberId: string, connectionVersion: number) {
    return readView(this.db, matchId, memberId, connectionVersion, this.clock);
  }

  timer(roomId: string) {
    const key = this.jobs.get(roomId)?.key;
    return key ? { ...key } : null;
  }

  private schedule(roomId: string, key: Wakeup | null) {
    clearTimeout(this.jobs.get(roomId)?.handle);
    if (!key) {
      this.jobs.delete(roomId);
      return;
    }
    const job: Job = { key };
    this.jobs.set(roomId, job);
    if (!this.stopped && !this.options.manual) {
      const delay = Math.min(
        2_147_483_647,
        Math.max(0, key.due - this.clock.now()),
      );
      job.handle = setTimeout(() => this.fire(job), delay).unref();
    }
  }

  private fire(job: Job) {
    const { key } = job;
    if (this.stopped || this.jobs.get(key.roomId) !== job) return;
    if (this.clock.now() < key.due) {
      this.schedule(key.roomId, key);
      return;
    }
    void this.send(key.roomId, { type: "tick", key }).catch(() => {
      // The old job is still current. The heartbeat retries it after a rollback.
      this.report("对局到期写入失败，将重试");
    });
  }

  private async cleanup() {
    await cleanExpired(this.db, this.clock.wall());
    this.nextCleanup = this.clock.now() + 60_000;
  }

  private pulse() {
    if (this.stopped) return;
    for (const job of this.jobs.values()) {
      if (job.key.due <= this.clock.now() && !this.queues.has(job.key.roomId))
        this.fire(job);
    }
    if (!this.saving) {
      this.saving = this.flush()
        .then(async () => {
          if (this.clock.now() >= this.nextCleanup) await this.cleanup();
        })
        .catch(() => this.report("对局检查点或复盘清理失败，将重试"))
        .finally(() => {
          this.saving = undefined;
        });
    }
  }

  async flush() {
    const keys = Array.from(this.jobs.values(), (job) => job.key);
    await checkpoint(this.db, keys, this.clock.now());
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.heartbeat);
    for (const job of this.jobs.values()) clearTimeout(job.handle);
    await Promise.all([...this.queues.values(), this.saving]);
    await this.flush();
    this.jobs.clear();
  }
}
