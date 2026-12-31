import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "@/lib/utils";

/**
 * Things you press are round; things you read are flat. `go` is the single
 * main action on a screen, so there should rarely be two of them in view.
 */
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition-colors select-none disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        go: "bg-signal text-matte hover:bg-[#5cffb0]",
        quiet: "bg-raised text-ink hover:bg-line",
        dark: "bg-matte text-ink hover:bg-raised",
        light: "bg-ink text-matte hover:bg-white",
        danger: "bg-noise text-matte hover:bg-[#ff7c92]",
      },
      size: {
        default: "min-h-[46px] px-6 text-[16px]",
        sm: "min-h-9 px-4 text-[14px]",
        lg: "min-h-[54px] px-7 text-[17px]",
      },
    },
    defaultVariants: { variant: "quiet", size: "default" },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  type,
  ...props
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      {...(asChild ? {} : { type: type ?? "button" })}
      {...props}
    />
  );
}

export { Button, buttonVariants };
