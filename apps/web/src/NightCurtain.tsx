import type { PlayView } from "@tablio/contracts/werewolf";
import { Icon } from "./Pieces";
import s from "./match.module.css";

// Until the player taps, every seat has the same screen. Avoid lighting up
// only the phone belonging to the role that just received an instruction.
export function NightCurtain({
  view,
  open,
  toggle,
}: {
  view: PlayView;
  open: boolean;
  toggle: () => void;
}) {
  const step = view.nightStep!;
  const report = step.kind === "report";
  const canLook = report || step.kind === "act";
  const card = view.self.card;
  const inspection =
    report && open && card.role === "seer" && view.inspection
      ? card.inspections.at(-1)
      : undefined;
  return (
    <section className={s.curtain}>
      <svg aria-hidden="true" viewBox="0 0 160 104" width="144" fill="#ffdb82">
        <path
          d="M75 9a42 42 0 1 0 49 55A44 44 0 0 1 75 9Z"
          stroke="#191747"
          strokeWidth="4"
          strokeLinejoin="round"
        />
        <path
          d="M54 56q5 7 11 0m13 8q6 6 11-1"
          fill="none"
          stroke="#252055"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <path d="M109 8l4 12 11 4-11 4-4 12-4-12-11-4 11-4zm26 31 2 6 7 2-7 2-2 7-2-7-6-2 6-2zM22 20l2 7 7 2-7 3-2 7-3-7-7-3 7-2z" />
        <circle cx="20" cy="68" r="2.5" />
        <circle cx="91" cy="41" r="2" />
        <circle cx="128" cy="85" r="3" />
      </svg>
      {inspection ? (
        <>
          <small>仅你可见 · 第 {view.day} 夜</small>
          <strong>
            查验 {inspection.seat} 号 ·{" "}
            {inspection.camp === "wolf" ? "狼人" : "好人"}
          </strong>
        </>
      ) : (
        <b>
          {open && canLook
            ? report && view.inspection === null
              ? "本夜未查验"
              : "本轮无需行动，请保持闭眼"
            : step.kind === "wake"
              ? "请等待主持公布下一步"
              : canLook
                ? "仅被点到的角色可以查看"
                : step.kind === "open"
                  ? "听完口令再操作"
                  : "听到自己的角色再睁眼"}
        </b>
      )}
      {canLook && (
        <button onClick={toggle}>
          <Icon name={open ? "close" : "book"} />
          {open ? "收起" : report ? "查看结果" : "身份与行动"}
        </button>
      )}
    </section>
  );
}
