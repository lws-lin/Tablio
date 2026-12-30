const paths = {
  mic: "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6",
  micOff:
    "m3 3 18 18M9 5a3 3 0 0 1 6 0v6M5 10v1a7 7 0 0 0 11.5 5.3M19 10v1q0 1-.4 2M12 18v4M9 22h6",
  globe:
    "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2q-8 10 0 20 8-10 0-20Z",
  voice: "M3 9h4l6-5v16l-6-5H3ZM17 9q3 3 0 6M20 6q6 6 0 12",
  mute: "M3 9h4l6-5v16l-6-5H3ZM17 10l5 5m-5 0 5-5",
  reset: "M3 4v6h6M3 10a9 9 0 1 1 1 7",
  close: "M6 6l12 12M6 18 18 6",
  minus: "M5 12h14",
  clock: "M9 2h6M12 2v3m7 2 2-2M12 9v5l3 1m5-2a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  cards: "M12 5l9 2-3 14-10-2zM8 4 4 5l1 12M14 10l2 3-3 2-1-3z",
  camera:
    "M4 6h4l2-3h4l2 3h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  crown: "M3 6l5 4 4-7 4 7 5-4-2 12H5ZM6 21h12",
  key: "M14 13a5.5 5.5 0 1 0-3-3L3 18v3h4v-3h3v-2Zm3-6h.1",
  settings:
    "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  play: "M8 5v14l11-7Z",
  enter: "M3 12h13m-5-5 5 5-5 5M14 3h6v18h-6",
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14",
  check: "m4 12 5 5L20 6",
  next: "M9 5l7 7-7 7",
  back: "M20 12H4m7-7-7 7 7 7",
  exit: "M10 3H4v18h6m-1-9h12m-5-5 5 5-5 5",
  plus: "M5 12h14M12 5v14",
  people:
    "M3 20v-2a6 6 0 0 1 12 0v2M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 1 0 0 7m7-6a3 3 0 0 1 0 6m1 3q5 1 4 7",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill={name === "play" ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Logo() {
  return (
    <div className="wordmark">
      <svg viewBox="0 0 40 42" aria-hidden="true">
        <rect
          x="2"
          y="6"
          width="36"
          height="34"
          rx="9"
          fill="#f59141"
          stroke="#192156"
          strokeWidth="3"
        />
        <rect
          x="2"
          y="2"
          width="36"
          height="33"
          rx="9"
          fill="#ffdc55"
          stroke="#192156"
          strokeWidth="3"
        />
        {[
          [11, 10],
          [29, 10],
          [20, 18],
          [11, 26],
          [29, 26],
        ].map(([x, y]) => (
          <circle key={x + "-" + y} cx={x} cy={y} r="3.2" fill="#202354" />
        ))}
      </svg>
      Tablio
    </div>
  );
}
