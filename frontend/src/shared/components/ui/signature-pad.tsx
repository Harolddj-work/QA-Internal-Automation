"use client";

import * as React from "react";
import { Eraser, PenTool } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Label } from "@/shared/components/ui/label";
import { cn } from "@/shared/utils/utils";

interface NormalizedPoint {
  x: number;
  y: number;
}

type NormalizedStroke = NormalizedPoint[];

export interface SignaturePadProps {
  id?: string;
  label?: string;
  signerName?: string | null;
  roleLabel?: string;
  disabled?: boolean;
  error?: string | null;
  onChange: (dataUrl: string | null) => void;
  className?: string;
}

const MIN_STROKE_DISTANCE_PX = 14;
const EXPORT_WIDTH = 640;
const EXPORT_HEIGHT = 200;

function drawStrokesToContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: readonly NormalizedStroke[],
  includeBackground: boolean,
) {
  ctx.clearRect(0, 0, width, height);
  if (includeBackground) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
  }

  ctx.strokeStyle = "#0f172a";
  ctx.lineWidth = Math.max(2, Math.min(3, width * 0.0042));
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const stroke of strokes) {
    const first = stroke[0];
    if (!first) continue;
    ctx.beginPath();
    ctx.moveTo(first.x * width, first.y * height);
    if (stroke.length === 1) {
      ctx.lineTo(first.x * width + 0.5, first.y * height + 0.5);
    } else {
      for (let i = 1; i < stroke.length; i += 1) {
        const prev = stroke[i - 1];
        const curr = stroke[i];
        if (!prev || !curr) continue;
        const midX = ((prev.x + curr.x) / 2) * width;
        const midY = ((prev.y + curr.y) / 2) * height;
        ctx.quadraticCurveTo(prev.x * width, prev.y * height, midX, midY);
      }
      const last = stroke[stroke.length - 1];
      if (last) {
        ctx.lineTo(last.x * width, last.y * height);
      }
    }
    ctx.stroke();
  }
}

function measureStrokeDistancePx(
  strokes: readonly NormalizedStroke[],
  width: number,
  height: number,
): number {
  let total = 0;
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.length; i += 1) {
      const prev = stroke[i - 1];
      const curr = stroke[i];
      if (!prev || !curr) continue;
      const dx = (curr.x - prev.x) * width;
      const dy = (curr.y - prev.y) * height;
      total += Math.hypot(dx, dy);
    }
  }
  return total;
}

function exportNormalizedStrokesPng(
  strokes: readonly NormalizedStroke[],
): string | null {
  if (
    measureStrokeDistancePx(strokes, EXPORT_WIDTH, EXPORT_HEIGHT) <
    MIN_STROKE_DISTANCE_PX
  ) {
    return null;
  }
  const offscreen = document.createElement("canvas");
  offscreen.width = EXPORT_WIDTH;
  offscreen.height = EXPORT_HEIGHT;
  const ctx = offscreen.getContext("2d");
  if (!ctx) return null;
  drawStrokesToContext(ctx, EXPORT_WIDTH, EXPORT_HEIGHT, strokes, true);
  return offscreen.toDataURL("image/png");
}

export function SignaturePad({
  id,
  label = "Handwritten Signature",
  signerName,
  roleLabel,
  disabled = false,
  error,
  onChange,
  className,
}: SignaturePadProps) {
  const generatedId = React.useId();
  const padId = id ?? generatedId;
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const strokesRef = React.useRef<NormalizedStroke[]>([]);
  const activePointerIdRef = React.useRef<number | null>(null);
  const [hasInk, setHasInk] = React.useState(false);

  const redrawVisibleCanvas = React.useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    // Use clientWidth (excludes border) and never mutate canvas.style.width so
    // ResizeObserver cannot trigger a border-box expansion feedback loop.
    const cssWidth = Math.max(200, Math.floor(container.clientWidth));
    const cssHeight = 160;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetPixelWidth = Math.floor(cssWidth * dpr);
    const targetPixelHeight = Math.floor(cssHeight * dpr);

    if (
      canvas.width !== targetPixelWidth ||
      canvas.height !== targetPixelHeight
    ) {
      canvas.width = targetPixelWidth;
      canvas.height = targetPixelHeight;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawStrokesToContext(ctx, cssWidth, cssHeight, strokesRef.current, true);
  }, []);

  // Preserve strokes cleanly whenever the container resizes.
  React.useEffect(() => {
    redrawVisibleCanvas();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      redrawVisibleCanvas();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [redrawVisibleCanvas]);

  const toNormalizedPoint = (
    event: React.PointerEvent<HTMLCanvasElement>,
  ): NormalizedPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || (event.pointerType === "mouse" && event.button !== 0)) {
      return;
    }
    const point = toNormalizedPoint(event);
    if (!point) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    activePointerIdRef.current = event.pointerId;
    strokesRef.current = [...strokesRef.current, [point]];
    setHasInk(true);
    redrawVisibleCanvas();
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || activePointerIdRef.current !== event.pointerId) return;
    const point = toNormalizedPoint(event);
    if (!point) return;

    event.preventDefault();
    const strokes = strokesRef.current;
    const currentStroke = strokes[strokes.length - 1];
    if (!currentStroke) return;
    currentStroke.push(point);
    redrawVisibleCanvas();
  };

  const finishStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const png = exportNormalizedStrokesPng(strokesRef.current);
    onChange(png);
  };

  const handleClear = () => {
    if (disabled) return;
    strokesRef.current = [];
    activePointerIdRef.current = null;
    setHasInk(false);
    redrawVisibleCanvas();
    onChange(null);
  };

  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={padId} className="flex items-center gap-1.5 text-sm">
          <PenTool
            className="h-3.5 w-3.5 text-[var(--primary)]"
            aria-hidden="true"
          />
          <span>{label}</span>
          <span className="text-[var(--status-fail-fg)]" aria-hidden="true">
            *
          </span>
        </Label>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || !hasInk}
          onClick={handleClear}
          className="h-7 px-2.5 text-xs"
        >
          <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
          Clear
        </Button>
      </div>

      <div
        ref={containerRef}
        className={cn(
          "relative w-full min-w-0 overflow-hidden rounded-xl border bg-white shadow-inner transition-colors",
          error
            ? "border-[var(--status-fail-fg)] ring-1 ring-[var(--status-fail-fg)]/40"
            : "border-[var(--border-subtle)] focus-within:ring-2 focus-within:ring-[var(--ring)]",
          disabled && "cursor-not-allowed opacity-60",
        )}
      >
        <canvas
          id={padId}
          ref={canvasRef}
          role="application"
          tabIndex={disabled ? -1 : 0}
          aria-label={`${label}${roleLabel ? ` for ${roleLabel}` : ""}. Draw your signature using mouse, touch, or stylus.`}
          aria-describedby={`${padId}-hint`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className="block h-[160px] w-full touch-none select-none cursor-crosshair"
        />

        {/* Visible signing baseline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 bottom-7 border-b border-dashed border-slate-300"
        />

        {!hasInk ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 px-4 text-center"
          >
            <span className="text-sm font-medium text-slate-400">
              Sign above the line
            </span>
            <span className="text-[11px] text-slate-400">
              Use mouse, touch, or stylus
            </span>
          </div>
        ) : null}

        {signerName || roleLabel ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1.5 left-6 right-6 flex items-center justify-between text-[10px] font-medium text-slate-400"
          >
            <span className="truncate">{signerName || "Authenticated signer"}</span>
            {roleLabel ? <span className="shrink-0">{roleLabel}</span> : null}
          </div>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-xs font-medium text-[var(--status-fail-fg)]">
          {error}
        </p>
      ) : null}

      <p id={`${padId}-hint`} className="text-[11px] text-[var(--text-muted)]">
        Recorded as internal electronic approval evidence bound to your account,
        role, and review revision.
      </p>
    </div>
  );
}
