export const roles = [
  "wolf",
  "wolf",
  "seer",
  "guard",
  "villager",
  "villager",
] as const;
export const capacity = roles.length;

export const werewolf = {
  id: "werewolf",
  title: "狼人杀",
  genre: "社交推理",
  capacity,
  rules: [
    "2 名狼人、1 名预言家、1 名守卫、2 名村民。",
    "夜晚，狼人选择袭击目标，预言家查验一人的阵营，守卫保护一人，不能连续两晚守同一人。",
    "白天，存活玩家轮流发言并投票放逐一人。最高票并列或全员弃票时无人出局。",
    "狼人全部出局则好人获胜。存活狼人数不少于其他存活人数时狼人获胜。连续三个昼夜无人出局则平局。",
  ],
};
