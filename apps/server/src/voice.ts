import { randomUUID } from "node:crypto";
import {
  maxOpenMics,
  voiceSamples,
  voiceRate,
  type MicSlot,
  type MatchView,
  type VoiceGrant,
} from "@tablio/contracts";

type Rights = Omit<VoiceGrant, "id">;
type VoiceView = Pick<
  MatchView,
  "mode" | "phase" | "actions" | "paused" | "poll"
> & {
  self: { seat: number };
  alive?: number[];
  speaker?: number;
};

// Use the authenticated player's projection. The engine already resolves
// guest speakers, last words, mixed discussion and all three wolf types.
export function rights(view?: VoiceView): Rights | undefined {
  if (view && (view.mode !== "online" || view.paused || view.poll)) return;
  if (!view || view.phase === "result") return { channel: "table", talk: true };
  const alive = view.alive?.includes(view.self.seat) === true;
  if (view.phase === "night" && alive && view.actions.includes("wolfChat"))
    return { channel: "wolves", talk: true };
  if (view.phase === "discussion") return { channel: "table", talk: alive };
  if (
    view.speaker !== undefined &&
    ["campaign", "sheriffPkSpeech", "speech", "pkSpeech", "lastWords"].includes(
      view.phase,
    )
  )
    return {
      channel: "table",
      talk:
        view.speaker === view.self.seat &&
        (alive || view.phase === "lastWords"),
    };
}

// A room has one FIFO shared by all of its eligible speakers. Coalesce
// changes so a phase transition never promotes someone from the old phase.
export class VoiceRoom {
  readonly members = new Set<VoiceLink>();
  private readonly requests = new Set<VoiceLink>();
  private scheduled = false;

  queue(link: VoiceLink, wantsMic: boolean) {
    if (wantsMic) this.requests.add(link);
    else if (!this.requests.delete(link)) return;
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      let index = 0;
      for (const member of this.requests)
        member.place(Math.max(0, ++index - maxOpenMics));
    });
  }
}

// The client cannot select a room, audience, source seat or channel.
// A new grant invalidates buffered packets even across pause/resume.
export class VoiceLink {
  private grant?: VoiceGrant;
  private stage = "";
  private seat = 0;
  private until: number | null = null;
  private listening = false;
  private request?: number;
  private position?: number;
  private credit = 5;
  private last = 0;

  constructor(
    private readonly room: VoiceRoom,
    private readonly notify: (slot: MicSlot) => void,
    private readonly deliver: (
      id: string,
      seat: number,
      pcm: Uint8Array,
    ) => void,
  ) {
    room.members.add(this);
  }

  close() {
    this.update("", 0);
    this.room.members.delete(this);
  }

  update(
    stage: string,
    seat: number,
    access?: Rights,
    until: number | null = null,
  ) {
    const old = this.grant;
    if (
      this.stage !== stage ||
      this.seat !== seat ||
      old?.talk !== access?.talk ||
      old?.channel !== access?.channel
    ) {
      this.listening = false;
      this.setRequest(undefined);
      this.grant = access ? { ...access, id: randomUUID() } : undefined;
    }
    this.stage = stage;
    this.seat = seat;
    this.until = until;
    return this.grant;
  }

  listen(id: string, enabled: boolean, request?: number) {
    if (!this.grant || this.grant.id !== id) return;
    this.listening = enabled === true;
    this.setRequest(
      this.listening &&
        this.grant.talk &&
        request !== undefined &&
        Number.isSafeInteger(request) &&
        request > 0
        ? request
        : undefined,
    );
  }

  private setRequest(request?: number) {
    if (this.request === request) return;
    this.position = undefined;
    this.request = request;
    this.room.queue(this, request !== undefined);
  }

  place(position: number) {
    if (!this.grant || !this.request || this.position === position) return;
    this.position = position;
    this.notify({ id: this.grant.id, request: this.request, position });
  }

  send(id: string, pcm: unknown, now: number) {
    const grant = this.grant;
    if (
      !grant?.talk ||
      !this.listening ||
      this.position !== 0 ||
      id !== grant.id ||
      (this.until !== null && now >= this.until) ||
      !Buffer.isBuffer(pcm) ||
      pcm.byteLength !== voiceSamples * 2
    )
      return;
    // Allow a small burst for jitter, never queue a backlog of audio.
    this.credit = Math.min(
      5,
      this.credit + ((now - this.last) * voiceRate) / (1000 * voiceSamples),
    );
    this.last = now;
    if (this.credit < 1) return;
    this.credit--;
    for (const p of this.room.members) {
      if (
        p === this ||
        !p.listening ||
        p.stage !== this.stage ||
        p.grant?.channel !== grant.channel ||
        (p.until !== null && now >= p.until)
      )
        continue;
      p.deliver(p.grant.id, this.seat, pcm);
    }
  }
}
