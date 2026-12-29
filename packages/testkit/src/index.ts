import { io, type Socket } from "socket.io-client";
import type {
  Events,
  Requests,
  Room,
  Command,
  PersonalCode,
  MatchPacket,
} from "@tablio/contracts";
export function player(url: string) {
  const socket: Socket<Events, Requests> = io(url, {
    forceNew: true,
    transports: ["websocket"],
  });
  let room: Room | null = null;
  const codes: PersonalCode[] = [];
  const views: MatchPacket[] = [];
  const snapshots: (Room | null)[] = [];
  const removed: string[] = [];
  let token = "";
  socket.on("match.deal", (value) => {
    token = value.token;
    codes.push(value.personal);
  });
  socket.on("match.view", (packet) => {
    views.push(packet);
  });
  socket.on("removed", (message) => {
    removed.push(message);
  });
  socket.on("personalCode", (value) => {
    codes.push(value);
  });
  socket.on("snapshot", (value) => {
    room = value;
    snapshots.push(value);
  });
  return {
    codes,
    views,
    snapshots,
    removed,
    token: () => token,
    view: () => views.at(-1)?.view,
    room: () => room,
    send: (command: Command) =>
      socket.timeout(2000).emitWithAck("command", command),
    close: () => socket.disconnect(),
  };
}
