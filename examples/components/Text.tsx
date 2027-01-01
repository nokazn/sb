import type { ReactNode } from "react";

type TextProps = {
  children: ReactNode;
};

/** Sample of a plain string `className`. */
export const Text = ({ children }: TextProps) => (
  <p className="text-sm text-slate-700">{children}</p>
);
