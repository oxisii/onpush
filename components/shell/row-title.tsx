import { cn } from "@/lib/utils"

export function RowTitle({
  name,
  badge,
  leading,
  className,
  nameClassName,
}: {
  name: React.ReactNode
  badge?: React.ReactNode
  leading?: React.ReactNode
  className?: string
  nameClassName?: string
}) {
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5", className)}>
      {leading}
      <span className={cn("min-w-0 truncate", nameClassName)}>{name}</span>
      {badge}
    </div>
  )
}
