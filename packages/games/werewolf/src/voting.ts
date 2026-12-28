import { enter, playerAt, type MatchState, type Player } from "./state";

type Poll = "vote" | "pkVote" | "sheriffVote" | "sheriffPkVote";

// Use the same eligibility check for accepting a command and closing the poll.
export function canVote(s: MatchState, p: Player, poll: Poll) {
  if (!p.alive || !p.canVote) return false;
  if (poll === "sheriffVote" || poll === "sheriffPkVote")
    return !s.election!.nominees.includes(p.seat);
  return poll === "vote" || !s.candidates.includes(p.seat);
}

export function openPoll(s: MatchState, poll: Poll, now: number) {
  s.votes = {};
  if (poll === "vote") {
    s.candidates = s.players
      .filter((p) => p.alive && p.canBeExiled)
      .map((p) => p.seat);
  }
  if (!s.candidates.length || !s.players.some((p) => canVote(s, p, poll)))
    return false;
  enter(s, poll, now, s.board.voteSeconds);
  return true;
}

export function tally(s: MatchState, poll: Poll) {
  const sheriff = poll === "sheriffVote" || poll === "sheriffPkVote";
  const pk = poll === "pkVote" || poll === "sheriffPkVote";
  const votes = s.players
    .filter((p) => canVote(s, p, poll))
    .map((p) => ({
      seat: p.seat,
      targetSeat: s.votes[p.seat] ?? null,
    }));
  // Half-votes keep the sheriff's 1.5 weight exact. The election is unweighted.
  const totals = new Map<number, number>();
  for (const { seat, targetSeat } of votes) {
    if (targetSeat === null) continue;
    const weight = !sheriff && s.sheriff === seat ? 3 : 2;
    totals.set(targetSeat, (totals.get(targetSeat) ?? 0) + weight);
  }
  const high = Math.max(0, ...totals.values());
  const leaders = s.candidates.filter((seat) => totals.get(seat) === high);
  const tied = leaders.length > 1 ? leaders : [];
  const selected = leaders.length === 1 ? leaders[0] : null;
  const round: 1 | 2 = pk ? 2 : 1;
  const record = { day: s.day, round, votes, tied };
  // The selected idiot is revealed, but the public death record must stay empty.
  const exiled =
    selected !== null && playerAt(s, selected).card.role === "idiot"
      ? null
      : selected;
  s.history.push(
    sheriff
      ? { type: "sheriffBallot", ...record, elected: selected }
      : { type: "ballot", ...record, exiled },
  );
  s.votes = {};
  s.candidates = [];
  return { selected, tied };
}
