import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";

import { cn } from "../lib/cn.ts";

const buttonVariants = cva("rounded-md px-3 py-2 text-sm text-white", {
  variants: {
    variant: {
      primary: "bg-primary",
      danger: "bg-danger",
    },
  },
  defaultVariants: {
    variant: "primary",
  },
});

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants>;

/** Sample of a `className` built with `cva` variants. Passes the rest of its props to the DOM. */
export const Button = ({ variant, className, ...props }: ButtonProps) => (
  <button type="button" {...props} className={cn(buttonVariants({ variant }), className)} />
);
