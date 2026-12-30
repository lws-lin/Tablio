import {
  boardSchema,
  roleId,
  roleInfo,
  tableSize,
  type Board,
  type RoleId,
} from "@tablio/contracts/werewolf";

type God = Extract<
  RoleId,
  "seer" | "witch" | "hunter" | "guard" | "idiot" | "knight"
>;
const trio = ["seer", "witch", "hunter"] as const;
const five = [...trio, "guard", "idiot"] as const;
// Counts mirror docs/werewolf/presets.md. Villagers fill all remaining seats.
const presets: Record<number, readonly [number, readonly God[]]> = {
  5: [1, ["seer"]],
  6: [2, ["seer", "witch"]],
  7: [2, ["seer", "witch"]],
  8: [2, trio],
  9: [3, trio],
  10: [3, trio],
  11: [3, [...trio, "guard"]],
  12: [4, [...trio, "idiot"]],
  13: [4, [...trio, "guard"]],
  14: [4, five],
  15: [5, five],
  16: [5, five],
  17: [5, five],
  18: [6, five],
};

export function defaultBoard(
  size: number,
  variant: "standard" | "twelveGuard" = "standard",
): Board {
  tableSize.parse(size);
  if (variant === "twelveGuard" && size !== 12)
    throw new RangeError("预女猎守变体仅适用于十二人局");
  const [wolves, standard] = presets[size];
  const gods =
    variant === "twelveGuard" ? ([...trio, "guard"] as const) : standard;
  const counts: Board["counts"] = {
    wolf: wolves,
    villager: size - wolves - gods.length,
  };
  for (const role of gods) counts[role] = 1;
  return boardSchema.parse({
    size,
    counts,
    victory: "eliminateGroup",
    sheriff: size >= 10,
  });
}

export type BoardWarning =
  "GROUP_FALLBACK" | "WOLF_MAJORITY" | "NONSTANDARD_RATIO";
export type BoardError =
  "INVALID_BOARD" | "COUNT_MISMATCH" | "MISSING_CAMP" | "INITIAL_PARITY";
export type BoardResult =
  | { ok: true; board: Board; warnings: BoardWarning[] }
  | { ok: false; code: BoardError };

export function validateBoard(input: unknown): BoardResult {
  const parsed = boardSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "INVALID_BOARD" };
  const board = parsed.data;
  const { size, counts } = board;
  const totals = { wolf: 0, god: 0, villager: 0 };
  for (const role of roleId.options)
    totals[roleInfo[role].group] += counts[role] ?? 0;
  const { wolf, god, villager } = totals;
  if (wolf + god + villager !== size)
    return { ok: false, code: "COUNT_MISMATCH" };
  if (!wolf || wolf === size) return { ok: false, code: "MISSING_CAMP" };
  const warnings: BoardWarning[] = [];
  if (board.victory === "eliminateGroup" && (!god || !villager)) {
    board.victory = "eliminateAll";
    warnings.push("GROUP_FALLBACK");
  }
  if (wolf >= size - wolf) {
    if (board.victory === "parity")
      return { ok: false, code: "INITIAL_PARITY" };
    warnings.push("WOLF_MAJORITY");
  } else if (wolf !== presets[size][0]) warnings.push("NONSTANDARD_RATIO");
  return { ok: true, board, warnings };
}

export function deckFor(board: Board): RoleId[] {
  return roleId.options.flatMap((role) =>
    Array<RoleId>(board.counts[role] ?? 0).fill(role),
  );
}

// Existing games keep their original single-potion rule, even if presets change.
export function boardFromSnapshot(board: Board): Board {
  return board.witchDoublePotion === undefined
    ? { ...board, witchDoublePotion: false }
    : board;
}
