export function isTabHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/** Runs `task` now if the tab is visible, otherwise once the tab becomes visible. Returns a cancel function. */
export function whenTabVisible(task: () => void): () => void {
  if (!isTabHidden()) {
    task();
    return () => {};
  }
  const onChange = () => {
    if (isTabHidden()) return;
    document.removeEventListener("visibilitychange", onChange);
    task();
  };
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}
