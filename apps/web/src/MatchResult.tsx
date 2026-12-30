import { useLayoutEffect, useRef } from "react";
import type { Outcome } from "@tablio/contracts/werewolf";
import { outcomeReasons, outcomeTitles } from "./narration";
import { Icon } from "./Pieces";
import { RoleBadge } from "./RoleBadge";
import s from "./result.module.css";

function Emblem({ winner }: { winner: Outcome["winner"] }) {
  if (winner === "wolves") return <RoleBadge role="wolfKing" />;
  return (
    <svg
      viewBox="0 0 80 80"
      fill="#ffdc55"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {winner === "draw" ? (
        <>
          <path d="M37 13h6v48h-6zM11 19h58v6H11z" />
          <path d="m5 45 12-20 12 20m22 0 12-20 12 20" fill="none" />
          <path d="M5 45h24a12 12 0 0 1-24 0Zm46 0h24a12 12 0 0 1-24 0Z" />
          <circle cx="40" cy="17" r="7" fill="#ffac57" />
        </>
      ) : (
        <>
          <path
            d="M20 16H5q0 24 22 24m33-24h15q0 24-22 24"
            fill="none"
            strokeWidth="10"
          />
          <path
            d="M20 16H5q0 24 22 24m33-24h15q0 24-22 24"
            fill="none"
            stroke="#fba638"
          />
          <path d="M34 46h12v15H34z" fill="#fba638" />
          <path d="M17 9h46q0 42-23 42T17 9Z" />
          <path d="M23 15q0 10 3 16M23 15h23" stroke="#fff6b2" fill="none" />
          <path
            d="m40 18 4 7 8 1-6 6 1 8-7-4-7 4 1-8-6-6 8-1Z"
            fill="#ff9453"
            strokeWidth="2.5"
          />
        </>
      )}
      <path d="M22 69v-6l8-5h20l8 5v6Z" />
      <rect x="17" y="67" width="46" height="7" rx="3" fill="#fa9e4f" />
    </svg>
  );
}

export function MatchResult({
  outcome,
  day,
  dismiss,
  replay,
  settings,
  failed,
}: {
  outcome: Outcome;
  day: number;
  dismiss: () => void;
  replay?: () => void;
  settings?: React.ReactNode;
  failed: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={s.result}
      data-winner={outcome.winner}
      aria-label="本局结果"
      aria-describedby="outcome-title outcome-reason"
      onClose={dismiss}
    >
      <div className={s.emblem} aria-hidden="true">
        <Emblem winner={outcome.winner} />
      </div>
      <small>第 {day} 天 · 本局结束</small>
      <h2 id="outcome-title">{outcomeTitles[outcome.winner]}</h2>
      <p id="outcome-reason">{outcomeReasons[outcome.reason]}</p>
      {failed && <p role="status">播报失败，点喇叭重试</p>}
      <form method="dialog">
        {settings}
        {replay && (
          <button
            type="button"
            aria-label="重播结果"
            title="重播结果"
            onClick={replay}
          >
            <Icon name="voice" />
          </button>
        )}
        <button autoFocus>
          <Icon name="book" />
          查看复盘
        </button>
      </form>
    </dialog>
  );
}
