"use client";

import * as React from "react";
import Image from "next/image";
import {
  Award,
  ClipboardCheck,
  FileSpreadsheet,
  Play,
} from "lucide-react";
import { ThemeToggle } from "@/shared/components/layout/theme-toggle";

const WORKFLOW_STAGES = [
  {
    id: "prepare",
    label: "Prepare",
    detail: "Workbooks & cases",
    icon: FileSpreadsheet,
    delayMs: 240,
  },
  {
    id: "execute",
    label: "Execute",
    detail: "Playwright suites",
    icon: Play,
    delayMs: 290,
  },
  {
    id: "review",
    label: "Review",
    detail: "QA verification",
    icon: ClipboardCheck,
    delayMs: 340,
  },
  {
    id: "certify",
    label: "Certify",
    detail: "Release sign-off",
    icon: Award,
    delayMs: 390,
  },
] as const;

export function LoginExperience({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div
      className="relative flex min-h-dvh w-full flex-col overflow-hidden bg-[var(--bg-deep)] text-[var(--text-primary)]"
    >
      {/* Preserved Original Background Image (/images/power-orb-circular.png) with Calmer Ambient Motion */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      >
        <div className="login-bg-image absolute -inset-[6%]" />
        <div className="login-bg-veil absolute inset-0" />
      </div>

      {/* Top Controls: Mobile Brand + Theme Toggle */}
      <header className="relative z-20 flex w-full items-center justify-between px-4 py-3.5 sm:px-6 lg:px-10">
        <div className="flex items-center gap-2.5 lg:hidden">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--brand-navy)]">
            <Image
              src="/images/cnx-hd-logo.png"
              alt="Concentrix logo"
              width={32}
              height={32}
              className="h-8 w-8 object-contain"
              priority
            />
          </span>
          <span className="text-xs font-semibold tracking-tight text-[var(--text-primary)]">
            QA Automation Workbench
          </span>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle />
        </div>
      </header>

      {/* Main 55/45 Full-Viewport Enterprise Landing Stage */}
      <main
        id="main-content"
        className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 items-center px-4 pb-8 pt-2 sm:px-6 lg:px-10 lg:py-6"
      >
        <div className="login-glass-stage grid w-full items-center gap-8 rounded-3xl p-6 sm:p-8 lg:grid-cols-[minmax(0,55fr)_minmax(0,45fr)] lg:gap-12 lg:p-10">
          {/* Left Section (55%): Branding, Product Messaging & QA Lifecycle Visualization */}
          <section
            aria-label="QA Automation Workbench overview"
            className="order-2 space-y-6 lg:order-1 lg:space-y-7"
          >
            {/* Desktop Brand Identity */}
            <div className="login-enter hidden items-center gap-3 lg:flex">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--brand-navy)] shadow-xs">
                <Image
                  src="/images/cnx-hd-logo.png"
                  alt="Concentrix logo"
                  width={40}
                  height={40}
                  className="h-10 w-10 object-contain"
                  priority
                />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                  QA Automation Workbench
                </p>
                <p className="text-[11px] font-medium tracking-wide text-[var(--text-secondary)]">
                  Enterprise Quality Engineering
                </p>
              </div>
            </div>

            {/* Eyebrow + Headline + Supporting Description */}
            <div className="space-y-3.5">
              <div className="login-enter login-enter-delay-1 inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)]/80 bg-[var(--surface-elevated)]/70 px-3 py-1">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-[var(--primary)]"
                />
                <span className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[var(--text-secondary)]">
                  QA AUTOMATION WORKSPACE
                </span>
              </div>

              <h1 className="login-enter login-enter-delay-2 max-w-xl text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-[2.65rem] lg:leading-[1.12]">
                Test smarter. Deliver with confidence.
              </h1>

              <p className="login-enter login-enter-delay-3 max-w-lg text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
                One connected workspace for automated testing, quality reviews,
                and release certification.
              </p>
            </div>

            {/* Quality Lifecycle Representation (One-Time Staggered Entrance) */}
            <div
              aria-label="QA automation lifecycle: Prepare, Execute, Review, Certify"
              className="login-enter login-enter-delay-4 rounded-xl border border-[var(--border-subtle)]/80 bg-[var(--surface-elevated)]/65 p-4"
            >
              <div className="mb-3.5 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-wide text-[var(--text-primary)]">
                  Quality Lifecycle
                </span>
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  End-to-end governance
                </span>
              </div>

              <ol className="grid grid-cols-2 gap-x-4 gap-y-3.5 sm:grid-cols-4 sm:gap-x-3">
                {WORKFLOW_STAGES.map((stage, index) => {
                  const Icon = stage.icon;
                  return (
                    <li
                      key={stage.id}
                      style={{ animationDelay: `${stage.delayMs}ms` }}
                      className="login-lifecycle-item relative flex flex-col gap-2"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--primary)]">
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </div>
                        {index < WORKFLOW_STAGES.length - 1 ? (
                          <div
                            aria-hidden="true"
                            className="hidden h-px flex-1 bg-[var(--border-subtle)] sm:block"
                          />
                        ) : null}
                      </div>

                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs font-semibold text-[var(--text-primary)]">
                          {stage.label}
                        </p>
                        <p className="text-[11px] leading-snug text-[var(--text-secondary)]">
                          {stage.detail}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          </section>

          {/* Right Section (45%): Authentication Form Surface */}
          <section
            aria-label="Sign in"
            className="login-enter login-enter-delay-2 order-1 flex w-full justify-center lg:order-2 lg:justify-end"
          >
            {children}
          </section>
        </div>
      </main>
    </div>
  );
}
