const paths = {
  settings:
    "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  play: "M8 5v14l11-7Z",
  enter: "M3 12h13m-5-5 5 5-5 5M14 3h6v18h-6",
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14",
  check: "m4 12 5 5L20 6",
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
