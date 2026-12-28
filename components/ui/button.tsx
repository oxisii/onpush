import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-kumo-brand-hover dark:disabled:opacity-100 dark:disabled:bg-secondary dark:disabled:text-muted-foreground dark:disabled:ring-1 dark:disabled:ring-kumo-hairline",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-kumo-text-danger dark:disabled:opacity-100 dark:disabled:bg-secondary dark:disabled:text-muted-foreground",
        outline:
          "border border-kumo-hairline bg-kumo-base text-foreground hover:bg-kumo-fill-hover dark:disabled:opacity-100 dark:disabled:bg-kumo-recessed dark:disabled:text-muted-foreground",
        secondary:
          "border border-kumo-hairline bg-kumo-base text-foreground hover:bg-kumo-fill-hover dark:disabled:opacity-100 dark:disabled:bg-kumo-recessed dark:disabled:text-muted-foreground",
        ghost: "text-foreground hover:bg-kumo-fill-hover",
        link: "text-kumo-link font-medium underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-3",
        sm: "h-8 px-3 text-xs",
        lg: "h-10 px-4",
        icon: "size-8 rounded-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
