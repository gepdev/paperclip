import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

type Theme = "light" | "dark";

/**
 * The themes a person can choose. "control-room" is a dark theme: the document
 * carries `dark` and `control-room`, and `theme` reads "dark" for it, so code
 * that asks for the colour scheme needs no third case.
 */
export type ThemeName = Theme | "control-room";

export const THEME_OPTIONS: readonly { value: ThemeName; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "control-room", label: "Control room" },
];

interface ThemeContextValue {
  /** The colour scheme. "dark" while the Control room theme is on. */
  theme: Theme;
  /** The chosen theme by name, for a control that lists the themes. */
  themeName: ThemeName;
  setTheme: (theme: ThemeName) => void;
  toggleTheme: () => void;
}

const THEME_STORAGE_KEY = "paperclip.theme";
const CONTROL_ROOM_CLASS = "control-room";
const DARK_THEME_COLOR = "#18181b";
const LIGHT_THEME_COLOR = "#ffffff";
const CONTROL_ROOM_THEME_COLOR = "#050809";
const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function colorSchemeOf(theme: ThemeName): Theme {
  return theme === "light" ? "light" : "dark";
}

function resolveThemeFromDocument(): ThemeName {
  if (typeof document === "undefined") return "dark";
  const classes = document.documentElement.classList;
  if (!classes.contains("dark")) return "light";
  return classes.contains(CONTROL_ROOM_CLASS) ? "control-room" : "dark";
}

function hasStoredTheme(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return THEME_OPTIONS.some((option) => option.value === stored);
  } catch {
    return false;
  }
}

// Keep in step with the inline script of index.html, which applies the stored
// theme before the first paint.
function applyTheme(theme: ThemeName) {
  if (typeof document === "undefined") return;
  const isDark = theme !== "light";
  const root = document.documentElement;
  root.classList.toggle("dark", isDark);
  root.classList.toggle(CONTROL_ROOM_CLASS, theme === "control-room");
  root.style.colorScheme = isDark ? "dark" : "light";
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta instanceof HTMLMetaElement) {
    themeColorMeta.setAttribute(
      "content",
      theme === "control-room" ? CONTROL_ROOM_THEME_COLOR : isDark ? DARK_THEME_COLOR : LIGHT_THEME_COLOR,
    );
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themeName, setThemeState] = useState<ThemeName>(() => resolveThemeFromDocument());
  // Track whether the user has explicitly chosen a theme. If false, the
  // theme is being derived from the OS `prefers-color-scheme` and should
  // follow OS-level changes mid-session without being persisted.
  const [hasExplicitChoice, setHasExplicitChoice] = useState<boolean>(() => hasStoredTheme());

  const setTheme = useCallback((nextTheme: ThemeName) => {
    setHasExplicitChoice(true);
    setThemeState(nextTheme);
  }, []);

  const toggleTheme = useCallback(() => {
    setHasExplicitChoice(true);
    setThemeState((current) => (current === "light" ? "dark" : "light"));
  }, []);

  useEffect(() => {
    applyTheme(themeName);
    if (!hasExplicitChoice) return;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeName);
    } catch {
      // Ignore local storage write failures in restricted environments.
    }
  }, [themeName, hasExplicitChoice]);

  // When the user has not made an explicit choice, follow OS-level
  // `prefers-color-scheme` changes so the UI flips alongside the OS theme.
  useEffect(() => {
    if (hasExplicitChoice) return;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (event: MediaQueryListEvent) => {
      setThemeState(event.matches ? "dark" : "light");
    };
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, [hasExplicitChoice]);

  const value = useMemo(
    () => ({
      theme: colorSchemeOf(themeName),
      themeName,
      setTheme,
      toggleTheme,
    }),
    [themeName, setTheme, toggleTheme],
  );

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}

/**
 * The current theme, re-rendering on change. Outside a ThemeProvider (tests,
 * isolated stories) it falls back to the document's class.
 */
export function useResolvedTheme(): Theme {
  return useContext(ThemeContext)?.theme ?? colorSchemeOf(resolveThemeFromDocument());
}
