import type { ReactNode } from "react";

import { cn } from "../lib/cn.ts";

type CardProps = {
  title: string;
  elevated?: boolean;
  children?: ReactNode;
  className?: string;
};

/** Sample of a `className` built with `cn()`, next to a plain one. */
export const Card = ({ title, elevated = false, children, className }: CardProps) => (
  <section
    className={cn(
      "rounded-card border border-border bg-surface p-4",
      elevated && "shadow-md",
      className,
    )}
  >
    <h3 className="mb-2 font-semibold">{title}</h3>
    {children}
  </section>
);
