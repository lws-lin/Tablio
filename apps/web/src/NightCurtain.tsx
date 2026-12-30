import type { PlayView } from "@tablio/contracts/werewolf";
import { Icon, SleepingMoon } from "./Pieces";
import s from "./match.module.css";

export function NightCurtain({
  view,
  canAct,
  canReview,
  open,
  toggle,
}: {
  view: PlayView;
  canAct: boolean;
  canReview: boolean;
  open: boolean;
  toggle: () => void;
}) {
  const step = view.nightStep!;
  const card = view.self.card;
  const inspection =
    canReview && card.role === "seer" ? card.inspections.at(-1) : undefined;
  const waiting = {
    wake: "请等待主持公布下一步",
    open: "听完口令再操作",
    sleep: "听到自己的角色再睁眼",
    close: "听到自己的角色再睁眼",
    act: "请保持闭眼",
    report: "请保持闭眼",
  };
  return (
    <section className={s.curtain}>
      <SleepingMoon />
      {open && inspection ? (
        <>
          <small>仅你可见 · 第 {view.day} 夜</small>
          <strong>
            查验 {inspection.seat} 号 ·{" "}
            {inspection.camp === "wolf" ? "狼人" : "好人"}
          </strong>
        </>
      ) : (
        <b>
          {canAct
            ? "轮到你行动了"
            : inspection
              ? "请私下查看查验结果"
              : waiting[step.kind]}
        </b>
      )}
      {(canAct || inspection) && (
        <button onClick={toggle}>
          <Icon name={open ? "close" : inspection ? "eye" : "play"} />
          {open ? "收起" : inspection ? "查看结果" : "开始行动"}
        </button>
      )}
    </section>
  );
}
