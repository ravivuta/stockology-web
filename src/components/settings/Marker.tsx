"use client";

import { useEffect, useState, type RefObject } from "react";
import { motion, useReducedMotion } from "framer-motion";

type Box = { x: number; y: number; width: number; height: number };

/**
 * Slides to the `[data-marked]` child of `container`, which must be its offset parent.
 * Measured inside the container, so page scrolling or content growing above never moves it.
 */
export function Marker({ container, value, className }: { container: RefObject<HTMLElement | null>; value: string | null; className: string }) {
  const reduce = useReducedMotion();
  const [box, setBox] = useState<Box | null>(null);

  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const measure = () => {
      const el = root.querySelector<HTMLElement>("[data-marked]");
      if (el) setBox({ x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [container, value]);

  if (!box) return null;
  return (
    <motion.span
      aria-hidden="true"
      className={`pointer-events-none absolute left-0 top-0 ${className}`}
      initial={false}
      animate={box}
      transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 460, damping: 40 }}
    />
  );
}
