import type { ReactNode } from "react"
import { PanelHeading } from "@/components/shell/panel-heading"

export function RecordList({
  title, icon, count, actions, loading, empty, children,
}: {
  title: string
  icon: ReactNode
  count?: number
  actions?: ReactNode
  loading?: boolean
  empty?: ReactNode
  children?: ReactNode
}) {
  return (
    <section className="kumo-panel p-4 sm:p-6" aria-busy={loading}>
      <PanelHeading title={title} icon={icon} count={count} actions={actions} className="mb-4" />
      {loading || !empty ? (
        <ul className="kumo-card-grid">
          {loading
            ? Array.from({ length: 3 }, (_, index) => <RecordCard key={index} skeleton />)
            : children}
        </ul>
      ) : empty}
    </section>
  )
}

type RecordCardProps = {
  category?: string
  title?: ReactNode
  status?: ReactNode
  value?: ReactNode
  detail?: ReactNode
  date?: ReactNode
  skeleton?: boolean
}

export function RecordCard({ category, title, status, value, detail, date, skeleton }: RecordCardProps) {
  return (
    <li
      className="grid min-w-0 gap-3 rounded-2xl border border-kumo-hairline bg-kumo-base p-4 sm:p-6"
      aria-hidden={skeleton || undefined}
    >
      <div className="flex min-h-[22px] min-w-0 items-center justify-between gap-2">
        <span className="kumo-meta shrink-0">{skeleton ? <Skeleton /> : category}</span>
        {skeleton ? <Skeleton /> : status}
      </div>
      <h3 className="min-w-0 truncate text-base leading-6">{skeleton ? <Skeleton /> : title}</h3>
      <div className="min-w-0 truncate text-sm leading-5 text-muted-foreground">{skeleton ? <Skeleton /> : value}</div>
      <footer className="kumo-meta flex min-w-0 items-center justify-between gap-2 border-t border-kumo-hairline pt-3">
        <span className="min-w-0 truncate">{skeleton ? <Skeleton /> : detail}</span>
        <span className="shrink-0">{skeleton ? <Skeleton /> : date}</span>
      </footer>
    </li>
  )
}

function Skeleton() {
  return <span className="inline-block h-3 w-12 rounded-full bg-kumo-recessed align-middle motion-safe:animate-pulse" />
}
