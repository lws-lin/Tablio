import type { MatchView } from "@tablio/contracts";
import type { Action, Potion } from "@tablio/contracts/werewolf";
import { potion, target } from "./Chronicle";
import { Icon } from "./Pieces";
import { RoleBadge } from "./RoleBadge";
import s from "./match.module.css";

// Derive each change from the accepted choice, including after a reconnect.
export function witchOptions(view: MatchView) {
  if (
    view.phase !== "witch" ||
    view.self.card.role !== "witch" ||
    !view.alive.includes(view.self.seat)
  )
    return;
  const { potion: choice, attackTarget, actions } = view;
  const saving = choice?.kind === "save" || choice?.kind === "saveAndPoison";
  const poisonSeat =
    choice?.kind === "poison" || choice?.kind === "saveAndPoison"
      ? choice.targetSeat
      : undefined;
  const both = actions.includes("saveAndPoison");
  function toggle(change: "save" | number): Potion {
    let save = both && saving;
    let poison = both ? poisonSeat : undefined;
    if (change === "save") save = !saving;
    else poison = change === poisonSeat ? undefined : change;
    if (poison !== undefined)
      return { kind: save ? "saveAndPoison" : "poison", targetSeat: poison };
    return { kind: save ? "save" : "skipPotion" };
  }
  return {
    choice,
    saving,
    poisonSeat,
    toggle,
    attackTarget,
    double: view.board.witchDoublePotion,
    canSave: actions.includes("save"),
    canPoison: actions.includes("poison"),
    canFinish: actions.includes("finishPotion"),
    finished: view.potionFinished,
  };
}

export function WitchTurn({
  options,
  act,
  disabled,
}: {
  options: NonNullable<ReturnType<typeof witchOptions>>;
  act: (choice: Action) => void;
  disabled: boolean;
}) {
  const {
    choice,
    saving,
    poisonSeat,
    attackTarget,
    double,
    canSave,
    canPoison,
    canFinish,
    finished,
    toggle,
  } = options;
  if (finished && choice)
    return (
      <div className={s.potions} role="group" aria-label="女巫用药">
        <div role="status">
          <strong>已完成 · {potion(choice, attackTarget)}</strong>
          <small>等待结算</small>
        </div>
      </div>
    );
  const selected = saving || poisonSeat !== undefined;
  const conflict = saving && poisonSeat === attackTarget;
  let hint = choice ? "完成后不能改选" : "超时默认不用药";
  if (!double && canSave && canPoison && selected)
    hint = saving ? "下毒将取消救人" : "救人将取消下毒";
  if (conflict) hint = "仍会中毒";
  return (
    <div className={s.potions} role="group" aria-label="女巫用药">
      <div>
        <strong>
          {attackTarget === undefined
            ? "解药已用"
            : "今晚遇袭 · " +
              target(attackTarget, "无人") +
              (attackTarget && !canSave ? "（不能自救）" : "")}
        </strong>
        <small>{double ? "同夜可用两瓶" : "每晚限一瓶"}</small>
      </div>
      {canSave || canPoison ? (
        <>
          <div>
            {canSave && (
              <button
                className={s.antidote}
                disabled={disabled}
                aria-pressed={saving}
                onClick={() => act(toggle("save"))}
              >
                <Icon name={saving ? "check" : "plus"} />救 {attackTarget} 号
              </button>
            )}
            <b>
              <RoleBadge role="witch" />
              {canPoison ? "点座位下毒" : "毒药已用"}
            </b>
            <button
              disabled={disabled}
              onClick={() => act({ kind: "skipPotion" })}
            >
              不用药
            </button>
          </div>
          <div>
            <div className={s.nightInfo} aria-live="polite" aria-atomic="true">
              <strong>
                当前选择 · {choice ? potion(choice, attackTarget) : "未选择"}
              </strong>
              <small className={conflict ? s.warning : undefined}>{hint}</small>
            </div>
            <button
              className={s.finishPotion}
              title="锁定本夜选择，全部完成后立即推进"
              disabled={disabled || !canFinish}
              onClick={() => act({ kind: "finishPotion" })}
            >
              <Icon name="check" />
              完成
            </button>
          </div>
        </>
      ) : (
        <b>
          {attackTarget === undefined
            ? "毒药也已用完"
            : "毒药已用，本夜无需行动"}
        </b>
      )}
    </div>
  );
}
