"use client";

import Link from "next/link";
import { useEffect, useState, type ComponentProps } from "react";

// Keep automatic shell prefetching. Fetch page data only after sustained intent.
export function NavigationLink(props: ComponentProps<typeof Link>) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [ready, setReady] = useState(false);
  const interested = props.prefetch !== false && (hovered || focused) && !props["aria-current"];

  useEffect(() => {
    if (!interested) return;
    const timer = window.setTimeout(() => setReady(true), 35);
    return () => {
      window.clearTimeout(timer);
      setReady(false);
    };
  }, [interested, props.href]);

  return (
    <Link
      {...props}
      prefetch={interested && ready ? true : props.prefetch}
      onMouseEnter={(event) => { setHovered(true); props.onMouseEnter?.(event); }}
      onMouseLeave={(event) => { setHovered(false); props.onMouseLeave?.(event); }}
      onFocus={(event) => { setFocused(true); props.onFocus?.(event); }}
      onBlur={(event) => { setFocused(false); props.onBlur?.(event); }}
    />
  );
}
