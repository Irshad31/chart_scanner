import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

// Dark (default) or light theme for the whole app. The choice is saved in this
// browser; THEME_SCRIPT (run in <head>) applies it before the first paint.
const KEY = "theme";
export const THEME_SCRIPT = `try{if(localStorage.getItem("${KEY}")!=="light")document.documentElement.classList.add("dark")}catch(e){document.documentElement.classList.add("dark")}`;

/** One button that switches between light and dark; shows the theme it switches to. */
export function ThemeToggle() {
  const [dark, setDark] = useState(true);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem(KEY, next ? "dark" : "light"); } catch { /* storage unavailable */ }
  };
  const label = dark ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button type="button" onClick={toggle} aria-label={label} title={label}
      className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
      {dark ? <Sun size={15} /> : <Moon size={15} />}
    </button>
  );
}
