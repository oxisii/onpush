"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { TIER_LABELS } from "./mcp-keys-table"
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
import { useToast } from "@/components/ui/use-toast"
import { formatDate } from "@/lib/utils"

export interface ChannelBindingItem {
  id: string
  channelId: string
  channelName: string
  channelType: string
  senderId: string
  mcpKeyId: string
  mcpKeyName: string
  tier: string | null
  keyEnabled: boolean
  createdAt: string
}

export function ChannelBindings({ initial }: { initial: ChannelBindingItem[] }) {
  const [list, setList] = useState<ChannelBindingItem[]>(initial)
  const [busyId, setBusyId] = useState<string | null>(null)
  const { toast } = useToast()

  async function revoke(item: ChannelBindingItem) {
    setBusyId(item.id)
    try {
      const res = await fetch(`/api/mcp-keys/bindings/${item.id}`, { method: "DELETE" })
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(data?.error || "撤销失败")
      }
      setList((prev) => prev.filter((b) => b.id !== item.id))
      toast({ title: "已撤销绑定" })
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : "撤销失败", variant: "destructive" })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="mt-8">
      <h2 className="mb-2 text-base font-semibold">通道绑定授权</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        渠道发送者通过一次性绑定码绑定后获得对应档位能力，密钥删除或重置后绑定自动失效
      </p>
      <TablePanel minWidthClass="lg:min-w-[720px]">
        <TableHeader>
          <TableRow>
            <TableHead>渠道</TableHead>
            <TableHead className="hidden sm:table-cell">发送者</TableHead>
            <TableHead className="hidden md:table-cell">密钥备注</TableHead>
            <TableHead>档位</TableHead>
            <TableHead className="hidden lg:table-cell">绑定时间</TableHead>
            <TableHead className="text-right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {list.length === 0 ? (
            <TableRow>
              <TableCell colSpan={6} className="text-center text-muted-foreground">
                暂无通道绑定
              </TableCell>
            </TableRow>
          ) : (
            list.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="font-medium">
                  <RowTitle name={item.channelName} />
                  <RowMeta className="md:hidden">
                    {item.senderId} · {item.mcpKeyName}
                  </RowMeta>
                </TableCell>
                <TableCell className="hidden sm:table-cell">{item.senderId}</TableCell>
                <TableCell className="hidden md:table-cell">{item.mcpKeyName}</TableCell>
                <TableCell>
                  {item.tier ? TIER_LABELS[item.tier] ?? item.tier : "已失效"}
                  {!item.keyEnabled && item.tier ? <span className="ml-1 text-xs text-muted-foreground">（已停用）</span> : null}
                </TableCell>
                <TableCell className="hidden text-muted-foreground lg:table-cell">
                  {formatDate(item.createdAt)}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busyId === item.id}
                    onClick={() => revoke(item)}
                  >
                    撤销
                  </Button>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </TablePanel>
    </div>
  )
}
