import type { RoleId } from "@tablio/contracts/werewolf";

function Wolf({ king, white }: { king?: boolean; white?: boolean }) {
  return (
    <>
      <path
        d="M6 4 18 13Q24 11 30 13L42 4 40 21 44 30 36 31 24 43 12 31 4 30 8 21Z"
        fill={white ? "#fff" : "#8281cc"}
      />
      <path d="m10 12 6 5-5 3zm28 0-6 5 5 3z" fill="#ff9893" stroke="none" />
      <path
        d="M11 28q8-1 13 6 5-7 13-6L24 41Z"
        stroke="none"
        fill={white ? "#c6d4ff" : "#fffbef"}
      />
      <path d="m13 23 6 3m16-3-6 3m-8 6h6l-3 3Z" fill="currentColor" />
      {king && <path d="m15 7 5 3 4-7 4 7 5-3-2 10H17Z" fill="#ffcf4d" />}
    </>
  );
}

const badges = {
  wolf: <Wolf />,
  wolfKing: <Wolf king />,
  whiteWolfKing: <Wolf king white />,
  seer: (
    <>
      <path d="M24 4v5M8 10l4 4m28-4-4 4" />
      <path d="M3 26Q24 1 45 26 24 51 3 26Z" fill="#fff" />
      <circle cx="24" cy="26" r="10" fill="#7de2de" />
      <circle cx="24" cy="26" r="4" fill="currentColor" />
      <circle cx="27" cy="22" r="2.5" fill="#fff" stroke="none" />
    </>
  ),
  witch: (
    <>
      <path d="M19 6h10v8H19Z" fill="#ffb757" />
      <path d="M16 12h16v5h-3v4a12 12 0 1 1-10 0v-4h-3z" fill="#fff" />
      <path
        d="M13 30q6-5 11-1 6 3 11-1a11.5 11.5 0 1 1-22 2"
        fill="#f28abb"
        stroke="none"
      />
      <path d="M19 17h10m10-1v6m-3-3h6" />
      <circle cx="20" cy="33" r="2.3" fill="#fff" stroke="none" />
    </>
  ),
  hunter: (
    <>
      <path d="M5 9q29-1 34 33L5 9Z" fill="#ffbb5a" />
      <path d="m4 44 34-34m-21 21-9 1-5 6 7-1-1 7 6-5z" fill="#ff9375" />
      <path d="M31 8 43 5l-3 12Z" fill="#f6f5ff" />
    </>
  ),
  guard: (
    <>
      <path d="m24 4 18 7Q42 34 24 44 6 34 6 11Z" fill="#66b6f8" />
      <path d="M24 9 11 14q1 16 13 24Z" fill="#aedcff" stroke="none" />
      <path
        d="m24 14 3 6 6 1-5 5 1 6-5-3-5 3 1-6-5-5 6-1Z"
        fill="#ffdf68"
        strokeWidth="2"
      />
    </>
  ),
  idiot: (
    <>
      <path
        d="M11 34Q7 16 5 19q5-14 19-3 15-11 19 3-6-4-7 15Z"
        fill="#b8a1ff"
      />
      <path d="M17 33Q17 11 25 5q7 6 6 28Z" fill="#ff927e" />
      <path d="M10 33q14-6 28 0v7q-14-5-28 0Z" fill="#ffdf68" />
      {[6, 24, 42].map((x) => (
        <circle key={x} cx={x} cy={x === 24 ? 6 : 21} r="3" fill="#ffdf68" />
      ))}
    </>
  ),
  knight: (
    <>
      <path d="M15 25 32 7l11-2-2 11-18 17Z" fill="#d8e8ff" />
      <path d="M21 27 36 12" stroke="#7896d2" />
      <path d="m16 28-11 11 4 4 11-11Z" fill="#ba85cb" />
      <path d="m10 23 4-3 14 14-3 4Z" fill="#ffda58" />
    </>
  ),
  villager: (
    <>
      <path d="M10 20h28v21H10Z" fill="#fff0b6" />
      <path d="M3 22 24 5l21 17-4 5-17-13L7 27Z" fill="#f89265" />
      <path d="M20 41V31a4 4 0 0 1 8 0v10Z" fill="#b18776" />
    </>
  ),
} satisfies Record<RoleId, React.ReactNode>;

export function RoleBadge({ role }: { role: RoleId }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.7"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {badges[role]}
    </svg>
  );
}
