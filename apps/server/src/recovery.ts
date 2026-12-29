import { createHash, randomInt } from "node:crypto";
import type { PersonalCode } from "@tablio/contracts";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function recoveryDigest(matchId: string, code: string) {
  return createHash("sha256")
    .update("recovery:" + matchId + ":" + code)
    .digest("hex");
}

export function issueCode(
  matchId: string,
  memberId: string,
  version: number,
  used: Set<string>,
) {
  for (;;) {
    const code = Array.from(
      { length: 12 },
      () => alphabet[randomInt(alphabet.length)],
    ).join("");
    const digest = recoveryDigest(matchId, code);
    if (used.has(digest)) continue;
    used.add(digest);
    const personal: PersonalCode = { matchId, memberId, version, code };
    return { personal, digest };
  }
}

// Limit requests across reconnects. A room budget covers every seat, even
// when an invalid credential can't be attributed to a particular player.
export class RecoveryLimits {
  private readonly buckets = new Map<
    string,
    { count: number; until: number }
  >();

  reserve(source: string, room: string, now = Date.now()) {
    const address = this.take("ip:" + source, 10, now);
    if (!address) return null;
    const table = this.take("room:" + room, 30, now);
    if (!table) {
      address.count--;
      return null;
    }
    // Players on the same Wi-Fi can share one proxy address. Charge only
    // failed and in-flight requests to the budget.
    return () => {
      address.count--;
      table.count--;
    };
  }

  private take(key: string, limit: number, now: number) {
    const entry = this.buckets.get(key);
    if (entry && entry.until > now) {
      if (entry.count >= limit) return null;
      entry.count++;
      return entry;
    }
    if (this.buckets.size >= 10000) {
      for (const [id, bucket] of this.buckets)
        if (bucket.until <= now) this.buckets.delete(id);
      if (this.buckets.size >= 10000) return null;
    }
    const bucket = { count: 1, until: now + 60000 };
    this.buckets.set(key, bucket);
    return bucket;
  }
}
