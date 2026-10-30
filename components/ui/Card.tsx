import type { HTMLAttributes } from "react";

import { cn } from "@/lib/ui/cn";

export function Card({
  className,
  ...props
}: HTMLAttributes<HTMLElement>) {
  return (
    <section
      className={cn(
        "rounded-2xl border border-line bg-surface p-5 shadow-[0_16px_40px_-28px_rgba(28,25,23,0.28)] sm:p-6",
        className,
      )}
      {...props}
    />
  );
}
