import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table"
import { TablePanel } from "@/components/shell/table-panel"
import { RowMeta } from "@/components/shell/row-meta"
import { RowTitle } from "@/components/shell/row-title"
import { MoreHorizontal } from "lucide-react"
import { formatDate } from "@/lib/utils"
import { ACCESS_TIER_LABELS } from "@/lib/access/tiers"
import { pauseToggleLabel } from "@/lib/pause-toggle"
import type { McpKeyItem } from "./mcp-keys-manager"

export const TIER_LABELS: Record<string, string> = ACCESS_TIER_LABELS

export function McpKeysTable({
  list,
  onToggle,
  onCopyKey,
  onBindCode,
  onOpenRename,
  onOpenTier,
  onOpenReset,
  onRemove,
  onPrefetchKey,
}: {
  list: McpKeyItem[]
  onToggle: (item: McpKeyItem) => void
  onCopyKey: (item: McpKeyItem) => void
  onBindCode: (item: McpKeyItem) => void
  onOpenRename: (item: McpKeyItem) => void
  onOpenTier: (item: McpKeyItem) => void
  onOpenReset: (item: McpKeyItem) => void
  onRemove: (item: McpKeyItem) => void
  onPrefetchKey: (item: McpKeyItem) => void
}) {
  return (
    <TablePanel minWidthClass="lg:min-w-[640px]">
      <TableHeader>
        <TableRow>
          <TableHead>名称</TableHead>
          <TableHead className="hidden sm:table-cell">权限</TableHead>
          <TableHead className="hidden sm:table-cell">状态</TableHead>
          <TableHead className="hidden lg:table-cell">创建时间</TableHead>
          <TableHead className="text-right">操作</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {list.length === 0 ? (
          <TableRow>
            <TableCell colSpan={5} className="text-center text-muted-foreground">
              还没有 MCP 密钥，点击右上角新建一个
            </TableCell>
          </TableRow>
        ) : (
          list.map((item) => (
            <TableRow key={item.id}>
              <TableCell className="font-medium">
                <RowTitle
                  className="justify-between gap-2"
                  name={item.name}
                  badge={
                    <Switch
                      className="shrink-0 sm:hidden"
                      checked={item.enabled}
                      onCheckedChange={() => onToggle(item)}
                    />
                  }
                />
                <RowMeta>
                  <span className="sm:hidden">{TIER_LABELS[item.tier] ?? item.tier}</span>
                  <span>{formatDate(item.createdAt)}</span>
                </RowMeta>
              </TableCell>
              <TableCell className="hidden sm:table-cell">
                {TIER_LABELS[item.tier] ?? item.tier}
              </TableCell>
              <TableCell className="hidden sm:table-cell">
                <Switch checked={item.enabled} onCheckedChange={() => onToggle(item)} />
              </TableCell>
              <TableCell className="hidden text-muted-foreground lg:table-cell">
                {formatDate(item.createdAt)}
              </TableCell>
              <TableCell className="text-right">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-9 w-9 p-0 sm:h-8 sm:w-8"
                      onPointerDown={() => onPrefetchKey(item)}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => onToggle(item)}>
                      {pauseToggleLabel(!item.enabled)}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={!item.hasKeyValue}
                      onClick={() => onCopyKey(item)}
                    >
                      <span className="flex flex-col">
                        复制密钥
                        {!item.hasKeyValue && (
                          <span className="text-xs text-muted-foreground">
                            旧密钥无法查看原文
                          </span>
                        )}
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onOpenRename(item)}>
                      更改备注
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onBindCode(item)}>
                      绑定码
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onOpenTier(item)}>
                      修改权限
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-kumo-text-warning"
                      onClick={() => onOpenReset(item)}
                    >
                      重置密钥
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-kumo-text-danger"
                      onClick={() => onRemove(item)}
                    >
                      删除
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </TablePanel>
  )
}
