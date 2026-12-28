import { cn } from "@/lib/utils";

export function EmptyScreen({
  icon,
  headline,
  description,
  button,
  className,
  inset = false,
}: {
  icon?: React.ReactNode;
  headline: string;
  description?: string;
  button?: React.ReactNode;
  inset?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-[220px] flex-col items-center justify-center px-4 py-10 text-center sm:min-h-[240px] sm:px-6 sm:py-12",
        !inset && "kumo-panel",
        className,
      )}
    >
      {icon ? (
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-md bg-kumo-recessed text-muted-foreground">
          {icon}
        </div>
      ) : null}
      <h2 className="kumo-title-section">{headline}</h2>
      {description ? (
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">{description}</p>
      ) : null}
      {button ? <div className="mt-6">{button}</div> : null}
    </div>
  );
}

export function EmptyPanel({ text, className, inset = false }: {
  text: string
  className?: string
  inset?: boolean
}) {
  return (
    <div
      className={cn(
        "flex min-h-40 items-center justify-center px-4 py-10 text-center text-sm text-muted-foreground",
        !inset && "kumo-panel",
        className,
      )}
    >
      {text}
    </div>
  );
}
