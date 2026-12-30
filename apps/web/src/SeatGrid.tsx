import type { ComponentProps, ReactNode } from "react";
import { Avatar } from "./Avatar";
import { Icon } from "./Pieces";
import s from "./app.module.css";

function seatColumns(count: number) {
  if (count <= 3) return count;
  if (count === 4) return 4;
  if (count <= 6) return 3;
  if (count <= 8) return 4;
  if (count <= 10 || (count >= 13 && count <= 15)) return 5;
  return 6;
}

export function SeatGrid({
  count,
  label,
  children,
  className = "",
}: {
  count: number;
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={s.grid + " " + className}
      data-columns={seatColumns(count)}
      role="group"
      aria-label={label}
    >
      {children}
    </div>
  );
}

export function SpeakerBadge({ live }: { live: boolean }) {
  const label = live ? "正在说话" : "当前发言位";
  return (
    <span
      className={s.speaker}
      data-live={live}
      role="img"
      aria-label={label}
      title={label}
    >
      {live ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 18 18"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        >
          <path d="M3 7v4M15 7v4" />
          <path d="M7 3v12" />
          <path d="M11 5v8" />
        </svg>
      ) : (
        <Icon name="mic" />
      )}
    </span>
  );
}

export function SeatTile({
  seat,
  name,
  image,
  highlight,
  crown,
  talking = false,
  turn,
  badge,
  vacant,
  children,
  ...props
}: ComponentProps<"button"> & {
  seat: number;
  name?: string;
  image?: string | null;
  highlight?: boolean;
  crown?: boolean;
  talking?: boolean;
  turn?: boolean;
  vacant?: boolean;
  badge?: ReactNode;
}) {
  return (
    <button {...props} data-mine={highlight} data-occupied={!!name}>
      <span className={s.disc}>
        {name ? (
          <Avatar image={image} size={44} />
        ) : vacant ? (
          <Icon name="plus" />
        ) : null}
        <span className={s.number}>{seat}</span>
        {crown && (
          <span className={s.crown} title="房主">
            <Icon name="crown" />
          </span>
        )}
        {badge}
        {(talking || turn) && <SpeakerBadge live={talking} />}
      </span>
      {name && (
        <b>
          {/^玩家\d{4}$/.test(name) ? (
            <>
              <span className={s.playerPrefix}>玩家</span>
              {name.slice(2)}
            </>
          ) : (
            name
          )}
        </b>
      )}
      {children}
    </button>
  );
}
