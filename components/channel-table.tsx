"use client"

import { Button } from "@/components/ui/button"
import { SearchInput } from "@/components/search-input"
import { EmptyPanel, EmptyScreen } from "@/components/shell/empty-screen"
import { RecordCard, RecordList } from "@/components/shell/record-list"
import { PageToolbar } from "@/components/shell/page-toolbar"
import { 
  DropdownMenu, 
  DropdownMenuContent, 
  DropdownMenuItem, 
  DropdownMenuTrigger 
} from "@/components/ui/dropdown-menu"
import { MoreHorizontal, Loader2, BellRing } from "lucide-react"
import { useState, useEffect } from "react"
import { ChannelDialog } from "@/components/channel-dialog"
import { Channel, CHANNEL_LABELS } from "@/lib/channels"
import { pauseToggleLabel } from "@/lib/pause-toggle"
import { useToast } from "@/components/ui/use-toast"
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog"
import { useRouter } from "next/navigation"
import { deleteChannel, testChannel, updateChannel } from "@/lib/services/channels"
import { matchesKeywords } from "@/lib/utils"
import { relativeTimeText } from "@/lib/relative-time"
import { ChannelStatusChips } from "@/components/channel-status-chips"
import type { ChannelStatus } from "@/lib/channel-status"

interface ChannelTableProps {
  channels: Channel[]
  statuses: Record<string, ChannelStatus>
  lastPushAt: Record<string, string | null>
  timezone: string
}

export function ChannelTable({ channels, statuses, lastPushAt, timezone }: ChannelTableProps) {
  const [searchQuery, setSearchQuery] = useState("")
  const [channelsState, setChannels] = useState(channels)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [channelToDelete, setChannelToDelete] = useState<Channel | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const { toast } = useToast()
  const router = useRouter()

  useEffect(() => {
    setChannels(channels)
  }, [channels])

  const filteredChannels = channelsState.filter((channel) =>
    matchesKeywords(searchQuery, [channel.id, channel.name, CHANNEL_LABELS[channel.type]]),
  )

  const handleDelete = async () => {
    if (!channelToDelete) return
    
    try {
      setIsDeleting(true)
      await deleteChannel(channelToDelete.id)
      toast({ title: '删除成功' })
      router.refresh()
      setChannels(channelsState.filter(c => c.id !== channelToDelete.id))
      setDeleteDialogOpen(false)
    } catch (error) {
      console.error('Error deleting channel:', error)
      toast({ 
        title: '删除失败',
        description: '未删除，请稍后重试',
        variant: 'destructive'
      })
    } finally {
      setIsDeleting(false)
    }
  }

  const getChannelText = (type: Channel["type"]) => {
    return CHANNEL_LABELS[type]
  }

  const editingChannel = editingId
    ? channelsState.find((channel) => channel.id === editingId) ?? null
    : null

  const pushText = (channelId: string) =>
    relativeTimeText(lastPushAt[channelId] ?? null, timezone) ?? "从未推送"

  const handleToggleStatus = async (channel: Channel) => {
    const nextStatus = channel.status === "active" ? "inactive" : "active"
    try {
      const values = Object.fromEntries(
        Object.entries({ ...channel, status: nextStatus }).map(([key, value]) => [
          key,
          value ?? undefined,
        ]),
      ) as Parameters<typeof updateChannel>[1]
      await updateChannel(channel.id, values)
      toast({ description: channel.status === "active" ? "已停用，本通道不再推送" : "已启用" })
      setChannels(channelsState.map((c) => (c.id === channel.id ? { ...c, status: nextStatus } : c)))
      router.refresh()
    } catch (error) {
      console.error('Channel status error:', error)
      toast({ description: "操作失败，请重试", variant: "destructive" })
    }
  }

  const handleTest = async (channel: Channel) => {
    if (channel.status !== "active") {
      toast({
        title: "通知渠道已禁用",
        description: "请启用通知渠道后再测试推送",
        variant: "destructive",
      })
      return
    }

    setTestingId(channel.id)
    try {
      await testChannel(channel.id)
      toast({ title: "测试消息已发送", description: `已向「${channel.name}」发送连通性测试` })
    } catch (error) {
      const code = (error as Error & { code?: string }).code
      toast({
        title: "测试推送失败",
        description:
          code === "weixin_context_missing"
            ? "个人微信会话尚未就绪，请让收件人先发一条消息并在通知渠道编辑页刷新会话"
            : error instanceof Error
              ? error.message
              : "请稍后重试",
        variant: "destructive",
      })
    } finally {
      setTestingId(null)
    }
  }

  return (
    <div className="space-y-4">
      <PageToolbar
        start={
          <SearchInput
            placeholder="搜索通知渠道..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        }
        actions={<ChannelDialog />}
      />

      <RecordList
        title="渠道列表"
        icon={<BellRing />}
        count={filteredChannels.length}
        empty={filteredChannels.length === 0 ? (
          searchQuery
            ? <EmptyPanel inset text="未找到匹配的通知渠道" />
            : <EmptyScreen inset icon={<BellRing className="size-5" />} headline="还没有通知渠道"
                description="先添加通知渠道，再创建推送接口" />
        ) : undefined}
      >
        {filteredChannels.map((channel) => {
          const chips = statuses[channel.id]?.chips ?? []
          const push = pushText(channel.id)
          return (
            <RecordCard
              key={channel.id}
              category={getChannelText(channel.type)}
              status={<ChannelStatusChips chips={chips} align="end" className="max-w-[70%]" />}
              title={<span title={channel.name}>{channel.name}</span>}
              value={
                <div className="flex h-8 min-w-0 items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs" title={channel.id}>{channel.id}</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="shrink-0" aria-label={`${channel.name}的操作`}>
                        <MoreHorizontal aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" onCloseAutoFocus={(event) => event.preventDefault()}>
                      <DropdownMenuItem onClick={() => handleToggleStatus(channel)}>
                        {pauseToggleLabel(channel.status !== "active")}
                      </DropdownMenuItem>
                      <DropdownMenuItem disabled={testingId === channel.id} onClick={() => handleTest(channel)}>
                        {testingId === channel.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                        测试
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setEditingId(channel.id)}>编辑</DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-kumo-text-danger"
                        onClick={() => {
                          setChannelToDelete(channel)
                          setDeleteDialogOpen(true)
                        }}
                      >
                        删除
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              }
              detail="上次推送"
              date={push}
            />
          )
        })}
      </RecordList>

      {editingChannel ? (
        <ChannelDialog
          mode="edit"
          channel={editingChannel}
          status={statuses[editingChannel.id]}
          lastPushAt={lastPushAt[editingChannel.id] ?? null}
          timezone={timezone}
          open
          showTrigger={false}
          onOpenChange={(next) => {
            if (!next) setEditingId(null)
          }}
        />
      ) : null}

      <ConfirmDeleteDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        description={`删除通知渠道「${channelToDelete?.name}」？引用它的推送接口、追踪和通道绑定将不再通过它推送，无法恢复`}
        pending={isDeleting}
        onConfirm={handleDelete}
      />
    </div>
  )
} 
