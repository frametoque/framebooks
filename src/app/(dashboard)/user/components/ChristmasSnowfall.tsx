"use client";

import React, { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";

export function isChristmasSeason(now: Date = new Date()): boolean {
  const month = now.getMonth() + 1; // 1-12
  const day = now.getDate();
  // Auto-starts every year from December 1 (12-01) to December 31 (12-31)
  return month === 12 && day >= 1 && day <= 31;
}

export function isSeasonalEffectsAllowed(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const val = localStorage.getItem("framebooks_seasonal_effects");
    if (val === "false") return false;
  } catch {}
  return true;
}

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  speedX: number;
  phase: number;
  phaseSpeed: number;
  alpha: number;
}

interface ChristmasSnowfallProps {
  tone?: "auto" | "light" | "dark";
  className?: string;
}

export function ChristmasTitleHat() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 36 32"
      fill="none"
      className="pointer-events-none select-none absolute -top-2.5 -left-1.5 sm:-top-3 sm:-left-2 w-5 h-5 sm:w-6 sm:h-6 skew-x-6 -rotate-12 drop-shadow-[0_2px_3px_rgba(0,0,0,0.28)]"
    >
      <defs>
        <linearGradient id="santaHatRed" x1="8" y1="2" x2="26" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ef4444" />
          <stop offset="55%" stopColor="#dc2626" />
          <stop offset="100%" stopColor="#991b1b" />
        </linearGradient>
        <linearGradient id="santaHatFur" x1="4" y1="20" x2="28" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#e2e8f0" />
        </linearGradient>
      </defs>
      {/* Curved red hat body */}
      <path
        d="M7 21 C8 11 14 4 23 4 C26 4 29 6 30 9 C27 8.5 24 10 24 13 C24 16 25 18.5 26 21 Z"
        fill="url(#santaHatRed)"
      />
      {/* Subtle highlight fold */}
      <path
        d="M11 19 C12.5 12 16 7.5 22 6.5"
        stroke="rgba(255,255,255,0.28)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {/* Fluffy white pom-pom */}
      <circle cx="30" cy="9.5" r="3.2" fill="#ffffff" stroke="#e2e8f0" strokeWidth="0.6" />
      {/* Fluffy white brim */}
      <rect
        x="4.5"
        y="19.5"
        width="23.5"
        height="5.5"
        rx="2.75"
        fill="url(#santaHatFur)"
        stroke="rgba(148,163,184,0.25)"
        strokeWidth="0.5"
      />
    </svg>
  );
}

export function useSeasonalChristmasEnabled(ignoreReducedMotion = false): boolean {
  const [enabled, setEnabled] = useState<boolean>(false);

  useEffect(() => {
    const checkState = () => {
      const reducedMotion =
        !ignoreReducedMotion &&
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const inSeason = isChristmasSeason();
      const userAllowed = isSeasonalEffectsAllowed();
      setEnabled(!reducedMotion && inSeason && userAllowed);
    };

    checkState();

    const handleToggle = (e: Event) => {
      const custom = e as CustomEvent<boolean>;
      if (typeof custom.detail === "boolean") {
        setEnabled(isChristmasSeason() && custom.detail);
      } else {
        checkState();
      }
    };

    window.addEventListener("seasonal-effects:change", handleToggle);
    window.addEventListener("storage", checkState);
    document.addEventListener("visibilitychange", checkState);
    return () => {
      window.removeEventListener("seasonal-effects:change", handleToggle);
      window.removeEventListener("storage", checkState);
      document.removeEventListener("visibilitychange", checkState);
    };
  }, [ignoreReducedMotion]);

  return enabled;
}

export function ChristmasSnowfall({
  tone = "auto",
  className = "z-0",
}: ChristmasSnowfallProps = {}) {
  const { resolvedTheme, theme } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const enabled = useSeasonalChristmasEnabled(false);

  useEffect(() => {
    if (!enabled) return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animationId: number;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const isDark =
      tone === "dark" ? true : tone === "light" ? false : (resolvedTheme || theme) === "dark";

    // Generate balanced snowflake particles
    const count = Math.min(50, Math.max(25, Math.floor(width / 35)));
    const flakes: Snowflake[] = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      radius: 1.2 + Math.random() * 2.4,
      speedY: 0.4 + Math.random() * 0.9,
      speedX: 0,
      phase: Math.random() * Math.PI * 2,
      phaseSpeed: 0.01 + Math.random() * 0.02,
      alpha: 0.25 + Math.random() * 0.55,
    }));

    const handleResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };

    window.addEventListener("resize", handleResize);

    const render = () => {
      if (document.hidden) {
        animationId = 0;
        return;
      }

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i++) {
        const flake = flakes[i];

        flake.phase += flake.phaseSpeed;
        flake.speedX = Math.sin(flake.phase) * 0.45;
        flake.y += flake.speedY;
        flake.x += flake.speedX;

        // Wrap around vertically & horizontally
        if (flake.y > height + 10) {
          flake.y = -10;
          flake.x = Math.random() * width;
        }
        if (flake.x > width + 10) {
          flake.x = -10;
        } else if (flake.x < -10) {
          flake.x = width + 10;
        }

        ctx.beginPath();
        ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);

        if (isDark) {
          ctx.fillStyle = `rgba(255, 255, 255, ${flake.alpha})`;
        } else {
          ctx.fillStyle = `rgba(140, 185, 225, ${flake.alpha * 0.75})`;
        }

        ctx.fill();
      }

      animationId = requestAnimationFrame(render);
    };

    const handleVis = () => {
      if (!document.hidden && !animationId) {
        animationId = requestAnimationFrame(render);
      }
    };
    document.addEventListener("visibilitychange", handleVis);

    animationId = requestAnimationFrame(render);

    return () => {
      if (animationId) cancelAnimationFrame(animationId);
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("visibilitychange", handleVis);
    };
  }, [enabled, resolvedTheme, theme, tone]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 h-full w-full select-none ${className}`}
    />
  );
}

export default ChristmasSnowfall;
