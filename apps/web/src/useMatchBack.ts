import { useEffectEvent, useLayoutEffect } from "react";

// A live room normally replaces the lobby URL, while the simulator runs in
// its own document. Give Back a same-document destination in both cases.
export function useMatchBack(
  playing: boolean,
  mode: "room" | "simulation",
  onReturn: () => void,
) {
  const simulated = mode === "simulation";
  const leave = useEffectEvent(onReturn);
  useLayoutEffect(() => {
    if (simulated && !playing) return;
    const url = location.href;
    const enter = () => history.pushState({ tablioMatch: true }, "", url);
    if (playing && !history.state?.tablioMatch) {
      if (!simulated) history.replaceState(null, "", "/");
      enter();
    }

    function back(event: PopStateEvent) {
      if (!playing || event.state?.tablioMatch) {
        if (!simulated) leave();
        return;
      }
      const question = simulated
        ? "确定返回上一页？当前模拟会结束，本局记录将清空。"
        : "确定返回大厅？对局会继续，座位将保留，可从大厅返回本局。";
      if (!window.confirm(question)) {
        // Restore the URL without remounting the table.
        enter();
        return;
      }
      leave();
      // Direct links with no previous page simply return to setup.
      if (simulated && history.length > 2) history.back();
    }
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("popstate", back);
      if (simulated && history.state?.tablioMatch) history.back();
    };
  }, [playing, simulated]);
}
