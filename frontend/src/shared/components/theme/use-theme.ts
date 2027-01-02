"use client";

import * as React from "react";
import { THEME_STORAGE_KEY } from "@/shared/components/theme/theme-script";

export type Theme = "dark" | "light";

const THEME_CHANGE_EVENT = "paw-theme-change";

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

function toggleTheme(): void {
  applyThemeToDocument(readDocumentTheme() === "dark" ? "light" : "dark");
}

export function useTheme() {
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

  return { theme, isHydrated, setTheme: applyThemeToDocument, toggleTheme };
}
