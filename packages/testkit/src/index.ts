import { io, type Socket } from "socket.io-client";
import type { Events, Requests, Room, Command } from "@tablio/contracts";
export function player(url: string) {
  const socket: Socket<Events, Requests> = io(url, {
    forceNew: true,
    transports: ["websocket"],
  });
  let room: Room | null = null;
  socket.on("snapshot", (value) => {
    room = value;
  });
  return {
    room: () => room,
    send: (command: Command) =>
      socket.timeout(2000).emitWithAck("command", command),
    close: () => socket.disconnect(),
  };
}
