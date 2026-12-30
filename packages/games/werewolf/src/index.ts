import { deckFor, defaultBoard } from "./boards";
export { defaultBoard, validateBoard } from "./boards";
export type { BoardError, BoardWarning, BoardResult } from "./boards";

// Compatibility with the current six-seat lobby.
export const roles = Object.freeze(deckFor(defaultBoard(6)));
export const capacity = roles.length;

export const werewolf = {
  id: "werewolf",
  title: "狼人杀",
  genre: "社交推理",
  capacity,
  rules: [
    "2 名狼人、1 名预言家、1 名女巫、2 名村民。",
    "夜晚，狼人选择袭击目标，预言家查验一人的阵营，女巫拥有一瓶解药和一瓶毒药。",
    "白天，存活玩家轮流发言并投票放逐一人。最高票并列时进行一轮 PK，再次平票或全员弃票则无人出局。",
    "默认屠边。狼人全部出局则好人获胜，神职或平民全部出局则狼人获胜。双方同时满足条件或连续三个昼夜无人出局则平局。",
  ],
};
