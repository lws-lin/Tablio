import type { Socket } from "socket.io";
import type { Events, Member, Requests } from "@tablio/contracts";

type Peer = Socket<Requests, Events>;
const sent = new WeakMap<Peer, Record<string, string>>();

// Image data is independent of seats, ready status and private game views.
// Send a fresh set on connection or profile changes, never on each move.
export function syncAvatars(
  peer: Peer,
  roster: Pick<Member, "id" | "avatar">[],
) {
  const last = sent.get(peer);
  const images: Record<string, string> = {};
  for (const { id, avatar } of roster) {
    if (avatar) images[id] = avatar;
  }
  if (
    last &&
    Object.keys(last).length === Object.keys(images).length &&
    Object.keys(images).every((id) => last[id] === images[id])
  )
    return;
  peer.emit("avatars", images);
  sent.set(peer, images);
}
