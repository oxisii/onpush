"use client"

import * as React from "react"
import {
  CHANNEL_BADGE_ELLIPSIS_WIDTH,
  CHANNEL_BADGE_GAP,
  CHANNEL_BADGE_MIN_WIDTH,
  fitChannelBadges,
  type ChannelBadgeFit,
} from "@/lib/channel-badge-fit"
import { cn } from "@/lib/utils"

interface ChannelBadgeItem {
  id: string
  name: string
}

interface ChannelBadgesProps<T extends ChannelBadgeItem> {
  channels: T[]
  titleFor?: (channel: T) => string | undefined
  emptyLabel?: string
  className?: string
}

interface MeasuredLayout {
  fit: ChannelBadgeFit
  naturals: number[]
}

function sameLayout(prev: MeasuredLayout | null, next: MeasuredLayout): boolean {
  if (prev === null) return false
  if (
    prev.fit.hiddenCount !== next.fit.hiddenCount ||
    prev.fit.ellipsis !== next.fit.ellipsis ||
    prev.fit.widths.length !== next.fit.widths.length ||
    prev.naturals.length !== next.naturals.length
  ) {
    return false
  }
  return (
    prev.fit.widths.every((width, index) => Math.abs(width - next.fit.widths[index]) < 0.5) &&
    prev.naturals.every((width, index) => Math.abs(width - next.naturals[index]) < 0.5)
  )
}

export function ChannelBadges<T extends ChannelBadgeItem>({
  channels,
  titleFor,
  emptyLabel = "未配置渠道",
  className,
}: ChannelBadgesProps<T>) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const measureRef = React.useRef<HTMLDivElement | null>(null)
  const [layout, setLayout] = React.useState<MeasuredLayout | null>(null)

  const measure = React.useCallback(() => {
    const container = containerRef.current
    const layer = measureRef.current
    if (!container || !layer) return
    const naturals = Array.from(layer.children)
      .slice(0, layer.children.length - 1)
      .map((node) => node.getBoundingClientRect().width)
    const fit = fitChannelBadges(naturals, container.clientWidth, {
      gap: CHANNEL_BADGE_GAP,
      ellipsisWidth: CHANNEL_BADGE_ELLIPSIS_WIDTH,
      minWidth: CHANNEL_BADGE_MIN_WIDTH,
    })
    const next = { fit, naturals }
    setLayout((prev) => (sameLayout(prev, next) ? prev : next))
  }, [])

  React.useLayoutEffect(() => {
    if (channels.length > 0) measure()
  }, [channels, measure])

  const hasItems = channels.length > 0
  React.useLayoutEffect(() => {
    if (!hasItems) return
    const container = containerRef.current
    const layer = measureRef.current
    if (!container || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    if (layer) observer.observe(layer)
    return () => observer.disconnect()
  }, [hasItems, measure])

  if (channels.length === 0) {
    return <span className={cn("text-xs text-muted-foreground", className)}>{emptyLabel}</span>
  }

  const visibleCount = layout ? layout.fit.widths.length : channels.length
  const visible = channels.slice(0, visibleCount)
  const hidden = layout ? channels.slice(visibleCount) : []

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative flex h-[22px] w-full min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-hidden",
        className,
      )}
    >
      <div
        ref={measureRef}
        aria-hidden
        className="pointer-events-none invisible absolute left-0 top-0 flex w-max items-center gap-1.5"
      >
        {channels.map((channel) => (
          <span key={channel.id} className="kumo-badge kumo-badge-neutral whitespace-nowrap">
            {channel.name}
          </span>
        ))}
        <span className="kumo-badge kumo-badge-neutral whitespace-nowrap">…</span>
      </div>
      {visible.map((channel, index) => {
        const width = layout?.fit.widths[index]
        const truncated =
          layout !== null && width !== undefined && width < layout.naturals[index] - 0.5
        const base = titleFor?.(channel)
        return (
          <span
            key={channel.id}
            className="kumo-badge kumo-badge-neutral shrink-0"
            style={width === undefined ? undefined : { maxWidth: width }}
            title={truncated ? [base, channel.name].filter(Boolean).join("｜") : base}
          >
            <span className="min-w-0 truncate">{channel.name}</span>
          </span>
        )
      })}
      {hidden.length > 0 ? (
        <span
          className="kumo-badge kumo-badge-neutral shrink-0"
          title={hidden.map((channel) => channel.name).join("、")}
        >
          …
        </span>
      ) : null}
    </div>
  )
}
