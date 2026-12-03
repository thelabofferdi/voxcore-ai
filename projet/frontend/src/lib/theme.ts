import { useEffect, useState } from "react";

type Theme = "light" | "dark";
const KEY = "voxcore.theme";
const initial = (): Theme => (localStorage.getItem(KEY) as Theme) || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
export function applyTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem(KEY, t);
}
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => applyTheme(theme), [theme]);
  return { theme, toggle: () => setTheme((t) => (t === "dark" ? "light" : "dark")) };
}
