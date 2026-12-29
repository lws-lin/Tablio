import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { PersonalCode } from "@tablio/contracts";
import { issueCode } from "../recovery";
import type { Tx } from "./database";
import { matchPlayers, members, type MemberRow } from "./schema";

export type Credentials = {
  personal: PersonalCode;
  token: string;
  connectionVersion: number;
};

export function sessionDigest(token: string) {
  return createHash("sha256")
    .update("session:" + token)
    .digest("hex");
}

// Keep the unicast payload outside the engine state, event stream and start ack.
export async function dealCredentials(
  tx: Tx,
  matchId: string,
  roster: MemberRow[],
  nextTokens?: ReadonlyMap<string, string>,
) {
  const used = new Set<string>();
  const deliveries: Credentials[] = [];
  const rows = roster.map(({ id: memberId, seat, name, connectionVersion }) => {
    const { personal, digest } = issueCode(matchId, memberId, 1, used);
    deliveries.push({
      personal,
      token: nextTokens?.get(memberId) ?? randomUUID(),
      connectionVersion,
    });
    return {
      matchId,
      memberId,
      seat,
      name,
      recoveryDigest: digest,
      credentialVersion: personal.version,
    };
  });
  await tx.insert(matchPlayers).values(rows);
  for (const { personal, token } of deliveries) {
    await tx
      .update(members)
      .set({ sessionDigest: sessionDigest(token) })
      .where(eq(members.id, personal.memberId));
  }
  return deliveries;
}

export type CredentialCommand =
  | { type: "claim"; matchId: string; digest: string }
  | {
      type: "regenerate";
      matchId: string;
      memberId: string;
      connectionVersion: number;
    };

// Called with the room and active match locked, after settling deadlines.
export async function rotateCode(
  tx: Tx,
  cmd: CredentialCommand,
  roster: MemberRow[],
) {
  const players = await tx
    .select()
    .from(matchPlayers)
    .where(eq(matchPlayers.matchId, cmd.matchId));
  const player = players.find((p) =>
    cmd.type === "claim"
      ? p.recoveryDigest === cmd.digest
      : p.memberId === cmd.memberId,
  );
  if (!player) return null;
  const member = roster.find((m) => m.id === player.memberId);
  if (
    !member ||
    (cmd.type === "regenerate" &&
      (!member.online || member.connectionVersion !== cmd.connectionVersion))
  )
    return null;
  const used = new Set(
    players.flatMap((p) => (p.recoveryDigest ? [p.recoveryDigest] : [])),
  );
  const { personal, digest } = issueCode(
    cmd.matchId,
    member.id,
    player.credentialVersion + 1,
    used,
  );
  await tx
    .update(matchPlayers)
    .set({ recoveryDigest: digest, credentialVersion: personal.version })
    .where(
      and(
        eq(matchPlayers.matchId, cmd.matchId),
        eq(matchPlayers.memberId, member.id),
      ),
    );
  if (cmd.type === "regenerate") return { personal };
  const token = randomUUID();
  member.connectionVersion++;
  member.online = true;
  member.sessionDigest = sessionDigest(token);
  await tx
    .update(members)
    .set({
      connectionVersion: member.connectionVersion,
      sessionDigest: member.sessionDigest,
      online: true,
      offlineAt: null,
    })
    .where(eq(members.id, member.id));
  return { personal, token, connectionVersion: member.connectionVersion };
}
