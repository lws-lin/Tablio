import { useLayoutEffect, useRef } from "react";
import { Icon } from "./Pieces";
import { RoleBadge } from "./RoleBadge";
import s from "./match.module.css";

export function InspectionResult({
  day,
  seat,
  name,
  camp,
  dismiss,
  onReading,
}: {
  day: number;
  seat: number;
  name?: string;
  camp: "wolf" | "good";
  dismiss: () => void;
  onReading?: (reading: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
    onReading?.(true);
    return () => onReading?.(false);
  }, [onReading]);

  return (
    <dialog
      ref={dialog}
      className={s.report}
      aria-labelledby="inspection-title"
      aria-describedby="inspection-result"
      onClose={dismiss}
    >
      <header>
        <RoleBadge role="seer" />
        <h2 id="inspection-title">查验结果</h2>
        <small>第 {day} 夜</small>
      </header>
      <div id="inspection-result" data-camp={camp}>
        <b>
          {seat} 号{name && " · " + name}
        </b>
        <strong>{camp === "wolf" ? "狼人阵营" : "好人阵营"}</strong>
      </div>
      <p>仅你可见 · 本夜查验已锁定</p>
      <form method="dialog">
        <button>
          <Icon name="check" />
          知道了
        </button>
      </form>
    </dialog>
  );
}
