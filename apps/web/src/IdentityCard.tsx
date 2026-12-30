import { useLayoutEffect, useRef } from "react";
import type { MatchView } from "@tablio/contracts";
import {
  isWolf,
  roleInfo,
  type RoleId,
  type WolfRole,
} from "@tablio/contracts/werewolf";
import { seats, target } from "./Chronicle";
import { Icon } from "./Pieces";
import { RoleBadge } from "./RoleBadge";
import s from "./identity.module.css";

const tips: Record<RoleId, string> = {
  wolf: "夜里和队友商量袭击谁，白天隐藏身份。",
  wolfKing: "参与夜袭。符合条件出局时，可以开枪带走一人。",
  whiteWolfKing: "自爆时可带走一名非狼队友的存活玩家。",
  seer: "每晚查验一名其他存活玩家。确认后立即得知阵营，不能改选。",
  witch: "解药和毒药各一瓶，毒药只能给其他存活玩家。",
  hunter: "符合条件出局时，可开枪带走一人。被毒杀不能开枪。",
  guard: "每晚可守护一人，不能连续两夜守护同一人。",
  idiot: "首次被放逐时翻牌存活，失去投票权。",
  knight: "白天可发动一次决斗，选中狼人则狼人出局，选错则自己出局。",
  villager: "听发言，看票型，投票找出狼人。",
};

export function CardBack({ onReveal }: { onReveal: () => void }) {
  return (
    <button className={s.card} aria-label="翻开身份牌" onClick={onReveal}>
      <span>✦</span>
      <strong>?</strong>
      <span>点击翻牌</span>
    </button>
  );
}

export function IdentityCard({
  view,
  onClose,
  onConfirm,
  disabled,
}: {
  view: MatchView;
  onClose: () => void;
  onConfirm?: () => void;
  disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    // A phase change or loss of focus may unmount the card while it is open.
    return () => modal.close();
  }, []);

  const { card } = view.self;
  const wolf = isWolf(card.role);
  const pack = new Map<WolfRole, number[]>();
  for (const { role, seat } of view.teammates)
    pack.set(role, [...(pack.get(role) ?? []), seat]);
  return (
    <dialog
      ref={dialog}
      className={s.dialog}
      aria-label="我的身份"
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      <header>
        <strong>{view.self.seat} 号</strong>
        我的身份
        <small>仅你可见</small>
      </header>
      <div
        role="group"
        aria-label="我的身份牌"
        tabIndex={0}
        className={s.identity}
        data-camp={wolf ? "wolves" : "good"}
      >
        <div className={s.card}>
          <RoleBadge role={card.role} />
          <h2>{roleInfo[card.role].name}</h2>
        </div>
        <div className={s.notes}>
          <strong className={s.camp}>{wolf ? "狼人" : "好人"}阵营</strong>
          <div className={s.tip}>
            {tips[card.role]}
            {card.role === "witch" &&
              (view.board.witchDoublePotion
                ? "同夜可用两瓶药。"
                : "每晚限用一瓶药。")}
          </div>
        </div>
        <div className={s.records}>
          {[...pack].map(([role, numbers]) => (
            <b key={role}>
              队友 · {roleInfo[role].name} <span>{seats(numbers)}</span>
            </b>
          ))}
          {card.role === "seer" &&
            [...card.inspections].reverse().map((i, n) => (
              <b key={n}>
                查验 {i.seat} 号 · {i.camp === "wolf" ? "狼人" : "好人"}
              </b>
            ))}
          {card.role === "witch" && (
            <b>
              解药 {Number(card.antidote)}　毒药 {Number(card.poison)}
            </b>
          )}
          {card.role === "guard" && (
            <b>上夜守护　{target(card.lastProtectedSeat, "无")}</b>
          )}
          {card.role === "knight" && !card.canDuel && <b>决斗已使用</b>}
        </div>
      </div>
      <footer>
        <button
          className={onConfirm ? s.secondary : undefined}
          onClick={() => dialog.current?.close()}
        >
          <Icon name="close" />
          收起身份
        </button>
        {onConfirm && (
          <button disabled={disabled} onClick={onConfirm}>
            <Icon name="check" />
            确认身份
          </button>
        )}
      </footer>
    </dialog>
  );
}
