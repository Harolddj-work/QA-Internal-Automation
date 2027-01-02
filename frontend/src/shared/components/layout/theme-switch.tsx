"use client";

import * as React from "react";
import { cn } from "@/shared/utils/utils";

export interface ThemeSwitchProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type" | "role"> {
  /** True when dark theme is active (thumb on right); false for light theme (thumb on left). */
  checked: boolean;
  /** Handler invoked when the user toggles the switch via pointer or keyboard. */
  onToggle: () => void;
}

const SPRING_EASING = "cubic-bezier(0.34, 1.56, 0.64, 1)";
const SUN_RAY_ANGLES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

/**
 * Custom animated Concentrix Light/Dark toggle switch (`76px x 38px`) with spring physics,
 * light-mode golden thumb glow + sun rays + "Light" indicator, and dark-mode cyan glow
 * + crescent moon + twinkling stars.
 */
export const ThemeSwitch = React.forwardRef<HTMLButtonElement, ThemeSwitchProps>(
  ({ checked, onToggle, className, onClick, style, ...props }, ref) => {
    const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
      onClick?.(event);
      onToggle();
    };

    return (
      <button
        ref={ref}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={handleClick}
        style={{
          transitionTimingFunction: SPRING_EASING,
          ...style,
        }}
        className={cn(
          "group relative inline-flex h-[38px] w-[76px] shrink-0 cursor-pointer items-center overflow-visible rounded-full border-0 bg-transparent p-0 select-none transition-transform duration-[400ms] hover:scale-[1.04] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#29E7CD] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--header-bg)]",
          className,
        )}
        {...props}
      >
        {/* Clipped pill track surface + state indicators */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-full"
        >
          {/* Light Mode gradient layer */}
          <span
            className={cn(
              "absolute inset-0 rounded-full transition-opacity duration-[400ms]",
              checked ? "opacity-0" : "opacity-100",
            )}
            style={{
              background: "linear-gradient(135deg, #29E7CD 0%, #7CE8FF 100%)",
              boxShadow: "inset 0 0 0 1px rgba(7, 45, 66, 0.1)",
            }}
          />

          {/* Dark Mode gradient layer */}
          <span
            className={cn(
              "absolute inset-0 rounded-full transition-opacity duration-[400ms]",
              checked ? "opacity-100" : "opacity-0",
            )}
            style={{
              background: "linear-gradient(135deg, #0C3846 0%, #051E29 100%)",
              boxShadow: "inset 0 0 0 1px rgba(41, 231, 205, 0.24)",
            }}
          />

          {/* Right-side Sun + "Light" label (visible in Light Mode) */}
          <span
            style={{ transitionTimingFunction: SPRING_EASING }}
            className={cn(
              "absolute right-[5.5px] top-1/2 flex -translate-y-1/2 items-center gap-[2px] transition-all duration-[400ms]",
              checked ? "translate-x-1.5 opacity-0" : "translate-x-0 opacity-100",
            )}
          >
            <svg
              width="9"
              height="9"
              viewBox="0 0 16 16"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="shrink-0 text-[#072D42]"
            >
              <circle cx="8" cy="8" r="3" fill="currentColor" />
              <g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                <line x1="8" y1="1.2" x2="8" y2="3" />
                <line x1="8" y1="13" x2="8" y2="14.8" />
                <line x1="1.2" y1="8" x2="3" y2="8" />
                <line x1="13" y1="8" x2="14.8" y2="8" />
                <line x1="3.2" y1="3.2" x2="4.5" y2="4.5" />
                <line x1="11.5" y1="11.5" x2="12.8" y2="12.8" />
                <line x1="12.8" y1="3.2" x2="11.5" y2="4.5" />
                <line x1="4.5" y1="11.5" x2="3.2" y2="12.8" />
              </g>
            </svg>
            <span className="text-[9px] font-semibold leading-none tracking-[-0.01em] text-[#072D42]">
              Light
            </span>
          </span>

          {/* Left-side Crescent Moon + Twinkling 4-point Stars (visible in Dark Mode) */}
          <span
            style={{ transitionTimingFunction: SPRING_EASING }}
            className={cn(
              "absolute left-[7px] top-1/2 flex -translate-y-1/2 items-center transition-all duration-[400ms]",
              checked ? "translate-x-0 opacity-100" : "-translate-x-1.5 opacity-0",
            )}
          >
            <svg
              width="31"
              height="26"
              viewBox="0 0 31 26"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              {/* Crescent moon */}
              <path
                d="M11.6 9.3a4.9 4.9 0 0 0 4.6 6.5c.7 0 1.4-.15 2-.42A5.25 5.25 0 1 1 11.6 9.3Z"
                fill="rgba(124, 232, 255, 0.24)"
                stroke="#7CE8FF"
                strokeWidth="1.15"
                strokeLinejoin="round"
              />
              {/* Star 1 (top right) */}
              <path
                d="M23 3.2L23.65 5.15L25.6 5.8L23.65 6.45L23 8.4L22.35 6.45L20.4 5.8L22.35 5.15L23 3.2Z"
                fill="#7CE8FF"
              >
                <animate
                  attributeName="opacity"
                  values="0.35;1;0.35"
                  dur="2.4s"
                  repeatCount="indefinite"
                />
              </path>
              {/* Star 2 (bottom middle-right) */}
              <path
                d="M19.8 18.2L20.3 19.7L21.8 20.2L20.3 20.7L19.8 22.2L19.3 20.7L17.8 20.2L19.3 19.7L19.8 18.2Z"
                fill="#29E7CD"
              >
                <animate
                  attributeName="opacity"
                  values="0.9;0.25;0.9"
                  dur="2.9s"
                  repeatCount="indefinite"
                />
              </path>
              {/* Star 3 (top left accent) */}
              <path
                d="M5.4 4.2L5.78 5.35L6.93 5.73L5.78 6.11L5.4 7.26L5.02 6.11L3.87 5.73L5.02 5.35L5.4 4.2Z"
                fill="#7CE8FF"
              >
                <animate
                  attributeName="opacity"
                  values="0.45;0.95;0.45"
                  dur="3.3s"
                  repeatCount="indefinite"
                />
              </path>
            </svg>
          </span>
        </span>

        {/* Sliding thumb container (4px inset; 38px horizontal travel) */}
        <span
          aria-hidden="true"
          style={{
            transform: checked ? "translateX(38px)" : "translateX(0px)",
            transitionTimingFunction: SPRING_EASING,
          }}
          className="pointer-events-none absolute left-[4px] top-[4px] h-[30px] w-[30px] transition-transform duration-[400ms]"
        >
          {/* Faint golden sun rays radiating around the thumb in Light Mode */}
          <svg
            width="40"
            height="40"
            viewBox="0 0 40 40"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            style={{ transitionTimingFunction: SPRING_EASING }}
            className={cn(
              "pointer-events-none absolute -left-[5px] -top-[5px] h-[40px] w-[40px] transition-all duration-[400ms]",
              checked ? "scale-75 opacity-0" : "scale-100 opacity-65",
            )}
          >
            <g stroke="#FFE58F" strokeWidth="1.15" strokeLinecap="round">
              {SUN_RAY_ANGLES.map((angle) => (
                <line
                  key={angle}
                  x1="20"
                  y1="1.6"
                  x2="20"
                  y2="3.7"
                  transform={`rotate(${angle} 20 20)`}
                />
              ))}
            </g>
          </svg>

          {/* White circular thumb with mode-specific glow and Concentrix "C" mark */}
          <span
            className="relative flex h-[30px] w-[30px] items-center justify-center rounded-full bg-white transition-shadow duration-[400ms]"
            style={{
              boxShadow: checked
                ? "0 0 14px rgba(41, 231, 205, 0.75), 0 1px 3px rgba(0, 0, 0, 0.35)"
                : "0 0 12px rgba(255, 215, 100, 0.85), 0 1px 3px rgba(7, 45, 66, 0.16)",
            }}
          >
            <svg
              width="17"
              height="17"
              viewBox="56 87 72.8 72.8"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                d="M64.8 123.4c0-17.6 14.3-31.3 33.1-31.3 11.9 0 18.6 4.2 22.1 6.7l-6.9 13c-2.8-1.8-6.9-4.1-13.2-4.1-10.5 0-17.6 6.6-17.6 15.7 0 9.2 6.9 15.7 17.3 15.7 6.7 0 10.7-2.2 13.5-4.1l6.8 12.8c-3.7 2.4-10.1 6.8-22 6.8-19.2.1-33.1-13.5-33.1-31.2z"
                fill="#072D42"
              />
            </svg>
          </span>
        </span>
      </button>
    );
  },
);

ThemeSwitch.displayName = "ThemeSwitch";
