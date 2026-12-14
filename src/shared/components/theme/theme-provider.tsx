"use client";

import * as React from "react";

export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "paw-theme";
const THEME_CHANGE_EVENT = "paw-theme-change";

/**
 * Synchronous pre-hydration script placed in RootLayout <head> so the saved
 * theme class and data-theme attribute apply before first paint.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");var v=t==="light"||t==="dark"?t:"dark";var r=document.documentElement;r.classList.remove("dark","light");r.classList.add(v);r.setAttribute("data-theme",v);r.style.colorScheme=v;}catch(e){}})();`;

function readDocumentTheme(): Theme {
  if (typeof document === "undefined") {
    return "dark";
  }
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "light" || attr === "dark") {
    return attr;
  }
  return document.documentElement.classList.contains("light") ? "light" : "dark";
}

function applyThemeToDocument(next: Theme): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  root.classList.remove("dark", "light");
  root.classList.add(next);
  root.setAttribute("data-theme", next);
  root.style.colorScheme = next;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Ignore storage quota or private browsing errors
  }
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

function subscribeTheme(callback: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY) {
      const next: Theme = event.newValue === "light" ? "light" : "dark";
      const root = document.documentElement;
      root.classList.remove("dark", "light");
      root.classList.add(next);
      root.setAttribute("data-theme", next);
      root.style.colorScheme = next;
      callback();
    }
  };
  window.addEventListener(THEME_CHANGE_EVENT, callback);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, callback);
    window.removeEventListener("storage", handleStorage);
  };
}

function subscribeClientReady(): () => void {
  return () => {};
}

export interface ThemeContextValue {
  theme: Theme;
  isHydrated: boolean;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const ThemeContext = React.createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = React.useSyncExternalStore<Theme>(
    subscribeTheme,
    readDocumentTheme,
    () => "dark",
  );

  const isHydrated = React.useSyncExternalStore(
    subscribeClientReady,
    () => true,
    () => false,
  );

  const setTheme = React.useCallback((next: Theme) => {
    applyThemeToDocument(next);
  }, []);

  const toggleTheme = React.useCallback(() => {
    const current = readDocumentTheme();
    applyThemeToDocument(current === "dark" ? "light" : "dark");
  }, []);

  const value = React.useMemo<ThemeContextValue>(
    () => ({
      theme,
      isHydrated,
      setTheme,
      toggleTheme,
    }),
    [theme, isHydrated, setTheme, toggleTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = React.useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}
