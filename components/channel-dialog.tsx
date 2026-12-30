"use client"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Plus, Loader2 } from "lucide-react"
import { useState } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { insertChannelSchema } from "@/lib/db/schema/channels"
import type { ChannelFormData } from "@/lib/db/schema/channels"
import { useToast } from "@/components/ui/use-toast"
import { Channel, CHANNEL_LABELS, CHANNEL_TYPES } from "@/lib/channels"
import { useRouter } from "next/navigation"
import {
  createChannel,
  deleteChannel,
  testChannel,
  updateChannel,
} from "@/lib/services/channels"
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog"
import { StatusBadge } from "@/components/ui/status-badge"
import { channelAuthorizedCount, type ChannelStatus } from "@/lib/channel-status"
import { relativeTimeText } from "@/lib/relative-time"
import { formatZoneDate } from "@/lib/timezone"
import { ChannelAdvancedFields, ChannelFormFields } from "./channel-form"
import { EventSubscriptionFields, SilentWindowFields } from "./channel-form/event-subscription-fields"
import { FieldGrid } from "./channel-form/shared"

interface ChannelDialogProps {
  mode?: "create" | "edit"
  channel?: Channel
  status?: ChannelStatus
  lastPushAt?: string | null
  timezone?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  showTrigger?: boolean
}

function StatusLine({
  channel,
  status,
  lastPushAt,
  timezone,
}: {
  channel: Channel
  status?: ChannelStatus
  lastPushAt?: string | null
  timezone: string
}) {
  const connection = status?.chips.find((chip) => chip.key === "connection")
  const bidirectional = status?.bidirectional ?? false
  const authorized = channelAuthorizedCount(channel)
  const recipient = String(channel.chatId ?? "").trim()
  const push = relativeTimeText(lastPushAt ?? null, timezone) ?? "从未推送"

  return (
    <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {connection ? <StatusBadge tone={connection.tone}>{connection.label}</StatusBadge> : null}
      {bidirectional ? (
        <span className="min-w-0 truncate">
          接收人 <span className="text-foreground">{recipient || "未绑定"}</span>
        </span>
      ) : null}
      {bidirectional ? <span>授权 {authorized} 人</span> : null}
      <span>上次推送 {push}</span>
      <span>创建 {formatZoneDate(channel.createdAt, timezone)}</span>
    </div>
  )
}

export function ChannelDialog({
  mode = "create",
  channel,
  status,
  lastPushAt = null,
  timezone = "Asia/Singapore",
  open,
  onOpenChange,
  showTrigger = true,
}: ChannelDialogProps) {
  const [internalOpen, setInternalOpen] = useState(false)
  const [isPending, setIsPending] = useState(false)
  const [isTesting, setIsTesting] = useState(false)
  const [isToggling, setIsToggling] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const { toast } = useToast()
  const [selectedType, setSelectedType] = useState(channel?.type ?? CHANNEL_TYPES.DINGTALK)
  const router = useRouter()
  const active = channel?.status !== "inactive"
  const dialogOpen = open ?? internalOpen
  const setDialogOpen = onOpenChange ?? setInternalOpen

  const form = useForm<ChannelFormData>({
    resolver: zodResolver(insertChannelSchema),
    defaultValues: {
      name: channel?.name || "",
      type: channel?.type || CHANNEL_TYPES.DINGTALK,
      webhook: channel?.webhook || "",
      secret: channel?.secret || "",
      corpId: channel?.corpId || "",
      agentId: channel?.agentId || "",
      botToken: channel?.botToken || "",
      chatId: channel?.chatId || "",
      config: channel?.config || "",
      subscribedEvents: channel?.subscribedEvents || "",
      silentEnabled: channel?.silentEnabled ?? false,
      silentStart: channel?.silentStart || "",
      silentEnd: channel?.silentEnd || "",
    },
  })

  async function onSubmit(data: ChannelFormData) {
    try {
      setIsPending(true)
      if (mode === "edit" && channel) {
        await updateChannel(channel.id, data)
        toast({ description: "通知渠道已更新" })
      } else {
        await createChannel(data)
        toast({ description: "通知渠道已创建" })
        form.reset()
      }
      setDialogOpen(false)
      router.refresh()
    } catch (error) {
      console.error('Channel dialog error:', error)
      toast({
        variant: "destructive",
        description: mode === "edit" ? "更新失败，请重试" : "创建失败，请重试" 
      })
    } finally {
      setIsPending(false)
    }
  }

  async function handleTest() {
    if (!channel) return
    if (!active) {
      toast({ title: "已停用", description: "启用后再测试推送", variant: "destructive" })
      return
    }
    setIsTesting(true)
    try {
      await testChannel(channel.id)
      toast({ title: "测试消息已发送", description: `已向「${channel.name}」发送连通性测试` })
    } catch (error) {
      const code = (error as Error & { code?: string }).code
      toast({
        title: "测试推送失败",
        description:
          code === "weixin_context_missing"
            ? "个人微信会话尚未就绪，请让收件人先发一条消息再刷新会话"
            : error instanceof Error
              ? error.message
              : "请稍后重试",
        variant: "destructive",
      })
    } finally {
      setIsTesting(false)
    }
  }

  async function handleToggleStatus() {
    if (!channel) return
    setIsToggling(true)
    try {
      await updateChannel(channel.id, {
        ...form.getValues(),
        status: active ? "inactive" : "active",
      })
      toast({ description: active ? "已停用，本通道不再推送" : "已启用" })
      router.refresh()
    } catch (error) {
      console.error('Channel status error:', error)
      toast({ description: "操作失败，请重试", variant: "destructive" })
    } finally {
      setIsToggling(false)
    }
  }

  async function handleDelete() {
    if (!channel) return
    setIsDeleting(true)
    try {
      await deleteChannel(channel.id)
      toast({ title: "删除成功" })
      setDeleteOpen(false)
      setDialogOpen(false)
      router.refresh()
    } catch (error) {
      console.error('Error deleting channel:', error)
      toast({ title: "删除失败", description: "未删除，请稍后重试", variant: "destructive" })
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      {showTrigger ? (
        <DialogTrigger asChild>
          <Button size="sm" className="gap-2">
            <Plus className="h-4 w-4" />
            新建
          </Button>
        </DialogTrigger>
      ) : null}
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[min(100dvh-1.5rem,100vh-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[680px] sm:p-0"
      >
        <DialogHeader className="shrink-0 gap-0 border-b border-kumo-hairline px-5 pb-3 pt-4 text-left sm:px-6">
          <DialogTitle>{mode === "edit" ? "渠道设置" : "新建渠道"}</DialogTitle>
          {mode === "edit" && channel ? (
            <StatusLine
              channel={channel}
              status={status}
              lastPushAt={lastPushAt}
              timezone={timezone}
            />
          ) : null}
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
              <div className="grid gap-4">
                <FieldGrid>
                  <FormField
                    control={form.control}
                    name="name"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          名称
                          <span className="text-kumo-text-danger ml-1">*</span>
                        </FormLabel>
                        <FormControl>
                          <Input placeholder="渠道名称" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="type"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          类型
                          <span className="text-kumo-text-danger ml-1">*</span>
                        </FormLabel>
                        <Select
                          onValueChange={(value) => {
                            field.onChange(value as keyof typeof CHANNEL_TYPES)
                            setSelectedType(value as typeof selectedType)
                          }}
                          value={selectedType}
                          disabled={mode === "edit"}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="选择类型" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {Object.entries(CHANNEL_LABELS).map(([value, label]) => (
                              <SelectItem key={value} value={value}>
                                {label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </FieldGrid>

                {selectedType && (
                  <ChannelFormFields
                    type={selectedType}
                    form={form}
                    channelId={channel?.id}
                  />
                )}

                <div className="grid gap-3 lg:grid-cols-2">
                  <EventSubscriptionFields form={form} />
                  <SilentWindowFields form={form} />
                </div>

                {selectedType && <ChannelAdvancedFields type={selectedType} form={form} />}
              </div>
            </div>

            <div className="shrink-0 border-t border-kumo-hairline bg-kumo-base px-5 py-3 sm:px-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {mode === "edit" && channel ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isTesting || !active}
                        onClick={handleTest}
                      >
                        {isTesting && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                        测试
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isToggling}
                        onClick={handleToggleStatus}
                      >
                        {isToggling && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                        {active ? "停用" : "启用"}
                      </Button>
                    </>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {mode === "create" ? (
                    <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)}>
                      取消
                    </Button>
                  ) : null}
                  <Button type="submit" disabled={isPending}>
                    {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {mode === "edit" ? "保存" : "创建"}
                  </Button>
                </div>
              </div>
              {mode === "edit" && channel ? (
                <div className="mt-3 flex justify-end border-t border-kumo-hairline pt-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-kumo-text-danger hover:text-kumo-text-danger"
                    onClick={() => setDeleteOpen(true)}
                  >
                    删除
                  </Button>
                </div>
              ) : null}
            </div>
          </form>
        </Form>
      </DialogContent>

      <ConfirmDeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        description={`删除通知渠道「${channel?.name}」？引用它的推送接口、追踪和通道绑定将不再通过它推送，无法恢复`}
        pending={isDeleting}
        onConfirm={handleDelete}
      />
    </Dialog>
  )
}
