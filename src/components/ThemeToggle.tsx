import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

// Light (default) or dark theme for the whole app. The choice is saved in this
// browser; THEME_SCRIPT (run in <head>) applies it before the first paint.
const KEY = "theme";
export const THEME_SCRIPT = `try{if(localStorage.getItem("${KEY}")==="dark")document.documentElement.classList.add("dark")}catch(e){}`;

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  const pick = (next: boolean) => {
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem(KEY, next ? "dark" : "light"); } catch { /* storage unavailable */ }
  };
  return (
    <div role="group" aria-label="Theme" className="flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5">
      {([[false, Sun, "Light"], [true, Moon, "Dark"]] as const).map(([v, Icon, label]) => (
        <button key={label} type="button" aria-pressed={dark === v} title={`${label} theme`} onClick={() => pick(v)}
          className={`flex h-7 items-center gap-1 rounded px-2 text-xs font-medium transition-colors ${dark === v ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
          <Icon size={13} /><span className="hidden sm:inline">{label}</span>
        </button>
      ))}
    </div>
  );
}
