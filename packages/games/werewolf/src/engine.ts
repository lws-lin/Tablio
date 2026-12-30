import { createHash, randomInt, randomUUID } from "node:crypto";
import type { ActionEnvelope } from "@tablio/contracts/werewolf";
import * as core from "./core";
import type { MatchState, TurnContext } from "./state";

export { boardFromSnapshot } from "./boards";
export {
  viewFor,
  narrationEnded,
  versions,
  timerFor,
  prepareRematch,
  type TimerKey,
  type MatchState,
  type TurnContext,
} from "./core";

// Only the server chooses the random source, match IDs and retry digest.
const production: core.Context = {
  randomBelow: (limit) => randomInt(limit),
  newMatchId: () => randomUUID(),
};
function clock(): TurnContext {
  return { now: Date.now(), randomBelow: production.randomBelow };
}

// The database and standalone engine must canonicalize retries identically.
export function actionDigest({ phaseId, action }: ActionEnvelope) {
  return createHash("sha256")
    .update(JSON.stringify([phaseId, action]))
    .digest("hex");
}

export function createMatch(input: core.StartInput, ctx = production) {
  return core.createMatch(input, ctx);
}

export function applyAction(
  state: MatchState,
  memberId: string,
  raw: unknown,
  ctx = clock(),
) {
  return core.applyAction(state, memberId, raw, ctx, actionDigest);
}

export function advance(state: MatchState, key: core.TimerKey, ctx = clock()) {
  return core.advance(state, key, ctx);
}
