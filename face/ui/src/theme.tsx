import { Monitor, Moon, Sun } from "lucide-react";
import { useLayoutEffect } from "react";
import { useSearchParams } from "react-router-dom";

import { Button } from "@/components/ui/button";

const choices = [
  { name: "system", label: "System", Icon: Monitor },
  { name: "light", label: "Light", Icon: Sun },
  { name: "dark", label: "Dark", Icon: Moon },
] as const;

function savedTheme() {
  try {
    const { theme } = JSON.parse(localStorage.getItem("gravit-ui.prefs") ?? "{}");
    if (theme === "cream" || theme === "light") return "light";
    if (theme === "black" || theme === "dark") return "dark";
  } catch {
    // Storage may be unavailable or from an older client.
  }
  return "system";
}

function useTheme() {
  const [params, setParams] = useSearchParams();
  const query = params.get("theme");
  const theme = choices.find(({ name }) => name === query)?.name ?? savedTheme();
  return { theme, select: (name: string) => {
    const next = new URLSearchParams(params);
    next.set("theme", name);
    setParams(next, { replace: true });
  } };
}

export function Theme() {
  const { theme } = useTheme();
  useLayoutEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    function apply() {
      document.documentElement.classList.toggle("dark", theme === "system" ? media.matches : theme === "dark");
    }
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
  return null;
}

export function ThemePicker() {
  const { theme, select } = useTheme();
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Theme">
      {choices.map(({ name, label, Icon }) => (
        <Button key={name} type="button" size="sm" variant={theme === name ? "default" : "outline"}
          aria-pressed={theme === name} onClick={() => select(name)}>
          <Icon />{label}
        </Button>
      ))}
    </div>
  );
}

export function ThemeSwitch() {
  const { select } = useTheme();
  return (
    <button type="button" aria-label="Switch theme" title="Switch theme"
      className="grid size-8 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-accent"
      onClick={() => select(document.documentElement.classList.contains("dark") ? "light" : "dark")}>
      <Moon size={16} className="dark:hidden" /><Sun size={16} className="hidden dark:block" />
    </button>
  );
}
