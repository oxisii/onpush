import { Switch } from "@/components/ui/switch"
import {
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table"
import { TablePanel } from "@/components/shell/table-panel"
import { RowActions } from "@/components/shell/row-actions"
import { RowMeta } from "@/components/shell/row-meta"
import { RowTitle } from "@/components/shell/row-title"
import { formatDate } from "@/lib/utils"
import { CHANNEL_LABELS } from "@/lib/channels"
import { stripPlatformSuffix } from "@/lib/following/name"
import { channelNamesPreview } from "@/lib/following/channel-preview"
import { ChannelBadges } from "@/components/channel-badges"
import { followingTypeLabel } from "@/lib/following/type-label"
import { isRetiredRsshubTarget } from "@/lib/following/retired-sources"
import { formatCheckInterval } from "@/lib/following/interval"
import type { FollowingWithChannels } from "@/lib/db/schema/followings"

const STATUS_META: Record<string, { label: string; cls: string }> = {
  active: { label: "追踪中", cls: "kumo-badge kumo-badge-success" },
  paused: { label: "已暂停", cls: "kumo-badge kumo-badge-neutral" },
  invalid: { label: "源失效", cls: "kumo-badge" },
}

export function channelTypeLabel(type: string): string {
  return CHANNEL_LABELS[type as keyof typeof CHANNEL_LABELS] ?? type
}

export function FollowingTable({
  list,
  onToggleNotify,
  onRunNow,
  onOpenSettings,
  onRemove,
  onResume,
}: {
  list: FollowingWithChannels[]
  onToggleNotify: (f: FollowingWithChannels) => void
  onRunNow: (f: FollowingWithChannels) => void
  onOpenSettings: (f: FollowingWithChannels) => void
  onRemove: (f: FollowingWithChannels) => void
  onResume: (f: FollowingWithChannels) => void
}) {
  return (
    <TablePanel minWidthClass="lg:min-w-[968px]" tableClassName="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead>名称</TableHead>
          <TableHead className="hidden lg:table-cell lg:w-[88px]">类型</TableHead>
          <TableHead className="hidden lg:table-cell lg:w-[200px]">通道</TableHead>
          <TableHead className="hidden lg:table-cell lg:w-[88px]">频率</TableHead>
          <TableHead className="hidden lg:table-cell lg:w-[128px]">上次检查</TableHead>
          <TableHead className="hidden lg:table-cell lg:w-[88px]">状态</TableHead>
          <TableHead className="hidden lg:table-cell lg:w-[64px]">推送</TableHead>
          <TableHead className="w-[56px] text-right lg:w-[232px]">操作</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {list.length === 0 ? (
          <TableRow>
            <TableCell colSpan={8} className="h-24 text-center text-muted-foreground">
              未找到匹配的追踪
            </TableCell>
          </TableRow>
        ) : null}
        {list.map((f) => {
          const meta = STATUS_META[f.status] ?? STATUS_META.active
          const retired = isRetiredRsshubTarget(f.rsshubTarget)
          return (
            <TableRow key={f.id}>
              <TableCell className="font-medium text-foreground">
                <RowTitle
                  name={stripPlatformSuffix(f.name)}
                  badge={<span className={`${meta.cls} lg:hidden`}>{meta.label}</span>}
                />
                <RowMeta>
                  <span>{followingTypeLabel(f)}</span>
                  <span>每 {formatCheckInterval(f.checkIntervalMinutes)} 检查</span>
                  <span>{f.lastCheckedAt ? formatDate(f.lastCheckedAt) : "未检查"}</span>
                  <span className="min-w-0 truncate">
                    {channelNamesPreview((f.channels ?? []).map((c) => c.name)) || "未挂通道"}
                  </span>
                </RowMeta>
              </TableCell>
              <TableCell className="hidden text-muted-foreground lg:table-cell">{followingTypeLabel(f)}</TableCell>
              <TableCell className="hidden lg:table-cell">
                <ChannelBadges
                  channels={f.channels ?? []}
                  titleFor={(c) => channelTypeLabel(c.type)}
                  emptyLabel="未挂通道"
                />
              </TableCell>
              <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">
                每 {formatCheckInterval(f.checkIntervalMinutes)}
              </TableCell>
              <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">
                {f.lastCheckedAt ? formatDate(f.lastCheckedAt) : "—"}
              </TableCell>
              <TableCell className="hidden lg:table-cell">
                <span className={meta.cls}>{meta.label}</span>
                {f.lastError ? (
                  <div className="mt-1 max-w-[180px] truncate text-xs text-muted-foreground" title={f.lastError}>
                    {f.lastError}
                  </div>
                ) : null}
              </TableCell>
              <TableCell className="hidden lg:table-cell">
                <Switch checked={f.notify} onCheckedChange={() => onToggleNotify(f)} />
              </TableCell>
              <TableCell className="text-right">
                <RowActions
                  actions={
                    retired
                      ? [{ label: "删除", onSelect: () => onRemove(f), danger: true }]
                      : [
                          ...(f.status !== "active"
                            ? [{ label: "恢复", onSelect: () => onResume(f) }]
                            : []),
                          { label: "检查", onSelect: () => onRunNow(f) },
                          { label: "设置", onSelect: () => onOpenSettings(f) },
                          { label: "删除", onSelect: () => onRemove(f), danger: true },
                        ]
                  }
                />
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </TablePanel>
  )
}
