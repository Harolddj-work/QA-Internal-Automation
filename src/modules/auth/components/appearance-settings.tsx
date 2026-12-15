"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/shared/components/theme/theme-provider";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/components/ui/card";

export function AppearanceSettings() {
  const { theme, isHydrated, setTheme } = useTheme();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance</CardTitle>
        <CardDescription>Your theme is saved in this browser.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          variant={isHydrated && theme === "dark" ? "default" : "outline"}
          aria-pressed={isHydrated && theme === "dark"}
          onClick={() => setTheme("dark")}
        >
          <Moon aria-hidden="true" />
          Dark Theme
        </Button>
        <Button
          size="sm"
          variant={isHydrated && theme === "light" ? "default" : "outline"}
          aria-pressed={isHydrated && theme === "light"}
          onClick={() => setTheme("light")}
        >
          <Sun aria-hidden="true" />
          Light Theme
        </Button>
      </CardContent>
    </Card>
  );
}
