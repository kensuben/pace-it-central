"use client";

import { useId } from "react";

import { cn } from "@/lib/utils";

type PaceLogoVariant = "lockup" | "full" | "compact";

/**
 * Geometric SVG wordmark following the 2025 PACE Brand Guideline:
 * bold P-A-C-E letterforms in white with the iconic cyan-to-blue upward triangle
 * forming the counter of the letter A.
 */
function PaceWordmark({ className }: { className?: string }) {
  const gradientId = useId();
  return (
    <svg
      aria-hidden="true"
      className={cn("block shrink-0", className)}
      fill="none"
      viewBox="0 0 184 44"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={gradientId}
          x1="56"
          x2="78"
          y1="42"
          y2="25"
        >
          <stop offset="0%" stopColor="#0047af" />
          <stop offset="55%" stopColor="#2885f1" />
          <stop offset="100%" stopColor="#6ce0ff" />
        </linearGradient>
      </defs>

      {/* P */}
      <path
        clipRule="evenodd"
        d="M2 2H26.5C35.2 2 41 7.2 41 15.2C41 23.2 35.2 28.4 26.5 28.4H12V42H2V2ZM12 10.2V20.2H25.2C28.8 20.2 31.1 18.2 31.1 15.2C31.1 12.2 28.8 10.2 25.2 10.2H12Z"
        fill="#FFFFFF"
        fillRule="evenodd"
      />

      {/* A (without crossbar; inner peak triangle in PACE cyan-to-blue gradient) */}
      <path
        d="M61.8 2H72.2L91 42H79.9L67 12.8L54.1 42H43L61.8 2Z"
        fill="#FFFFFF"
      />
      <polygon fill={`url(#${gradientId})`} points="67,26.5 57,42 77,42" />

      {/* C */}
      <path
        d="M115.6 43C102.4 43 93.4 34.4 93.4 22C93.4 9.6 102.4 1 115.6 1C123.8 1 130.6 4.4 134.8 10.8L126.4 16C123.9 12 120.2 9.8 115.5 9.8C108.1 9.8 103.5 14.7 103.5 22C103.5 29.3 108.1 34.2 115.5 34.2C120.4 34.2 124.2 31.9 126.8 27.8L135.2 32.8C130.9 39.4 124 43 115.6 43Z"
        fill="#FFFFFF"
      />

      {/* E */}
      <path
        d="M142.5 2H182V10.6H152.5V17.6H178.4V25.9H152.5V33.4H182.5V42H142.5V2Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export function PaceLogo({
  variant = "lockup",
  className,
}: {
  variant?: PaceLogoVariant;
  className?: string;
}) {
  if (variant === "full") {
    return (
      <div className={cn("inline-flex flex-col items-start", className)}>
        <PaceWordmark className="h-10 w-auto sm:h-11" />
        <span className="mt-2 font-display text-[11px] font-medium uppercase tracking-[0.24em] text-[#abe3fe]/85">
          Institute of Management
        </span>
      </div>
    );
  }

  if (variant === "compact") {
    return (
      <div className={cn("inline-flex items-center gap-2.5", className)}>
        <PaceWordmark className="h-[1.15rem] w-auto" />
        <span aria-hidden="true" className="h-4 w-px bg-white/20" />
        <span className="font-display text-xs font-semibold uppercase tracking-[0.14em] text-foreground">
          IT Central
        </span>
      </div>
    );
  }

  return (
    <div className={cn("inline-flex items-center gap-3", className)}>
      <PaceWordmark className="h-[1.4rem] w-auto" />
      <span aria-hidden="true" className="h-5 w-px bg-white/18" />
      <span className="whitespace-nowrap font-display text-sm font-semibold tracking-wide text-foreground">
        IT Central
      </span>
    </div>
  );
}
