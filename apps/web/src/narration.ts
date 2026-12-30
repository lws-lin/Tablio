import type { MatchView } from "@tablio/contracts";
import type {
  NightRole,
  NightStep,
  PublicEvent,
} from "@tablio/contracts/werewolf";

const roles: Record<NightRole, [string, string]> = {
  guard: ["守卫", "请选择今晚要守护的玩家"],
  wolf: ["狼人", "请确认同伴，选择今晚的袭击目标"],
  seer: ["预言家", "请选择要查验的玩家"],
  witch: ["女巫", "请查看手机，决定是否用药"],
};

// Only the public schedule, never a player's role, target or result.
export function nightInstruction(step: NightStep, resuming = false) {
  if (step.kind === "sleep")
    return { title: "天黑请闭眼", prompt: "天黑了，所有玩家请闭眼。" };
  if (step.kind === "wake")
    return { title: "天亮请睁眼", prompt: "天亮了，所有玩家请睁眼。" };
  if (step.kind === "report")
    return { title: "确认查验结果", prompt: "预言家请确认查验结果。" };
  const [role, task] = roles[step.role];
  if (step.kind === "close")
    return { title: role + "请闭眼", prompt: role + "请闭眼。" };
  if (step.kind === "open")
    return { title: role + "请睁眼", prompt: role + "请睁眼，" + task + "。" };
  return {
    title: role + "行动",
    prompt: resuming
      ? "游戏继续，请大家闭眼。" + role + "请睁眼，继续行动。"
      : role + "请行动，其他玩家请保持闭眼。",
  };
}

// A device may also be a wolf, seer, witch or eliminated player. Accept only
// public fields here, never their action list, private reports or chat.
export function phasePrompt(phase: MatchView["phase"], speaker?: number) {
  switch (phase) {
    case "deal":
      return "请各自查看身份，看完后确认。";
    case "night":
      return "请按手机提示完成本轮夜间行动。";
    case "witch":
      return "女巫请行动，其他玩家请保持安静。";
    case "nomination":
      return "请选择是否上警。";
    case "campaign":
      return "请 " + speaker + " 号发表竞选宣言。";
    case "withdrawal":
      return "请候选人决定是否退水。";
    case "sheriffVote":
      return "请投票选出警长。";
    case "sheriffPkSpeech":
      return "警长加赛，请 " + speaker + " 号发言。";
    case "sheriffPkVote":
      return "请为警长候选人再次投票。";
    case "direction":
      return "请警长选择发言方向。";
    case "shot":
    case "resolution":
      return "正在结算，请稍候。";
    case "badge":
      return "请警长决定警徽归属。";
    case "lastWords":
      return "请 " + speaker + " 号发表遗言。";
    case "speech":
      return "请 " + speaker + " 号玩家发言。";
    case "discussion":
      return "现在开始自由讨论。";
    case "vote":
      return "发言结束，请投票放逐。";
    case "pkSpeech":
      return "平票加赛，请 " + speaker + " 号发言。";
    case "pkVote":
      return "请在平票玩家中再次投票。";
    case "result":
      return "本局结束，请查看复盘。";
  }
}

export function publicAnnouncement(event: PublicEvent) {
  switch (event.type) {
    case "dawn":
      return event.deaths.length
        ? "昨晚 " + event.deaths.join(" 号、") + " 号出局。"
        : "昨晚是平安夜。";
    case "ballot":
      return event.exiled
        ? event.exiled + " 号被放逐。"
        : event.round === 1 && event.tied.length
          ? ""
          : "本轮无人被放逐。";
    case "sheriff":
      return event.seat ? event.seat + " 号当选警长。" : "本局没有警长。";
    case "explosion":
      return (
        event.seat +
        " 号自爆。" +
        (event.targetSeat ? event.targetSeat + " 号出局。" : "")
      );
    case "shot":
      return event.seat + " 号开枪带走 " + event.targetSeat + " 号。";
    case "duel":
      return "决斗结束，" + event.died + " 号出局。";
    case "idiot":
      return event.seat + " 号翻牌，继续留场。";
    case "badge":
      return event.targetSeat
        ? "警徽交给 " + event.targetSeat + " 号。"
        : "警徽已撕毁。";
    case "finished":
      return {
        good: "好人阵营获胜。",
        wolves: "狼人阵营获胜。",
        draw: "本局平局。",
      }[event.outcome.winner];
    default:
      return "";
  }
}
