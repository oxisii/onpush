"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import {
  PageToolbar,
  ToolbarButton,
  ToolbarSecondaryButton,
} from "@/components/shell/page-toolbar"
import { SearchInput } from "@/components/search-input"
import { StatusBadge } from "@/components/ui/status-badge"
import { errorText, readApiError, useSaveFeedback } from "@/components/shell/save-toast"
import { stripPlatformSuffix } from "@/lib/following/name"
import { filterFollowingsByName } from "@/lib/following/search"
import type { FollowingWithChannels } from "@/lib/db/schema/followings"
import { FollowingTable } from "./following-table"
import { EmptyPanel } from "@/components/shell/empty-screen"
import {
  FollowingFormDialog,
  type ChannelOption,
  type FollowingDialogState,
} from "./following-form-dialog"

/** RSSHub 配置只暴露「是否已配置」，地址与密钥由部署注入，页面不展示 */
interface RsshubStatus {
  configured: boolean
}

export function FollowingManager({
  initialFollowings,
  channels,
  initialRsshub,
}: {
  initialFollowings: FollowingWithChannels[]
  channels: ChannelOption[]
  initialRsshub: RsshubStatus
}) {
  const router = useRouter()
  const feedback = useSaveFeedback()
  const [list, setList] = useState<FollowingWithChannels[]>(initialFollowings)
  const [dialog, setDialog] = useState<FollowingDialogState>({ kind: "closed" })
  const [searchQuery, setSearchQuery] = useState("")
  const [rsshub] = useState<RsshubStatus>(initialRsshub)
  const [rsshubBusy, setRsshubBusy] = useState(false)
  const [rsshubMsg, setRsshubMsg] = useState("")

  async function testRsshub() {
    setRsshubBusy(true)
    setRsshubMsg("")
    try {
      const res = await fetch("/api/followings/rsshub-test", { method: "POST" })
      const data = (await res.json().catch(() => ({}))) as any
      if (!res.ok) throw new Error(data.error || data.message || "测试失败")
      setRsshubMsg(data.ok ? "连接成功" : data.message || "连接失败")
      if (data.ok) feedback.saved("RSSHub 可用", "连接成功")
      else feedback.failed("RSSHub 不可用", data.message || "连接失败")
    } catch (e) {
      const message = errorText(e, "测试失败")
      setRsshubMsg(message)
      feedback.failed("RSSHub 不可用", message)
    } finally {
      setRsshubBusy(false)
    }
  }

  async function refresh() {
    router.refresh()
    const fresh = await fetch("/api/followings").then((r) => r.json() as Promise<any>)
    setList(fresh)
  }

  async function remove(f: FollowingWithChannels) {
    if (!window.confirm(`删除追踪「${stripPlatformSuffix(f.name)}」？已见记录一并删除，之后不再推送新条目，无法恢复`)) return
    try {
      const res = await fetch(`/api/followings/${f.id}`, { method: "DELETE" })
      if (!res.ok) throw new Error(await readApiError(res, "删除失败"))
      router.refresh()
      setList((prev) => prev.filter((x) => x.id !== f.id))
      feedback.saved("追踪已删除")
    } catch (e) {
      feedback.failed("删除失败", errorText(e, "未删除，请稍后重试"))
    }
  }

  async function runNow(f: FollowingWithChannels) {
    try {
      const res = await fetch(`/api/followings/${f.id}/run`, { method: "POST" })
      if (!res.ok) throw new Error(await readApiError(res, "检查失败"))
      await refresh()
      feedback.saved("检查完成")
    } catch (e) {
      feedback.failed("检查失败", errorText(e, "请稍后重试"))
    }
  }

  async function patchFollowing(f: FollowingWithChannels, body: Record<string, unknown>, done: string) {
    try {
      const res = await fetch(`/api/followings/${f.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(await readApiError(res, "保存失败"))
      await refresh()
      feedback.saved(done)
    } catch (e) {
      feedback.failed("保存失败", errorText(e, "请稍后重试"))
    }
  }

  function toggleNotify(f: FollowingWithChannels) {
    return patchFollowing(f, { notify: !f.notify }, f.notify ? "通知已关闭" : "通知已开启")
  }

  function togglePause(f: FollowingWithChannels) {
    const paused = f.status === "active"
    return patchFollowing(f, paused ? { pause: true } : { resume: true }, paused ? "已暂停" : "已恢复")
  }

  const filteredList = filterFollowingsByName(list, searchQuery)
  const rsshubStatus = rsshubMsg || (rsshub.configured ? "" : "未配置实例，需先在仓库机密里配置并部署")

  return (
    <div>
      <PageToolbar
        start={
          <SearchInput
            placeholder="搜索追踪..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        }
        actions={
          <div className="kumo-panel flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2 sm:h-10 sm:w-auto sm:flex-nowrap sm:py-0">
            <span className="shrink-0 text-sm font-medium">RSSHub</span>
            <StatusBadge tone={rsshub.configured ? "success" : "idle"}>
              {rsshub.configured ? "已配置" : "未配置"}
            </StatusBadge>
            {rsshubStatus ? (
              <span
                className="min-w-0 max-w-full text-xs text-muted-foreground sm:truncate"
                title={rsshubMsg || undefined}
              >
                {rsshubStatus}
              </span>
            ) : null}
            <div className="ml-auto flex shrink-0 items-center gap-2 sm:ml-1">
              <ToolbarSecondaryButton
                onClick={testRsshub}
                disabled={rsshubBusy || !rsshub.configured}
              >
                测试连接
              </ToolbarSecondaryButton>
              <ToolbarButton onClick={() => setDialog({ kind: "create" })}>新建</ToolbarButton>
            </div>
          </div>
        }
      />

      {list.length === 0 ? (
        <EmptyPanel text="还没有追踪，点击右上角新建一个" />
      ) : (
        <FollowingTable
          list={filteredList}
          onToggleNotify={toggleNotify}
          onRunNow={runNow}
          onOpenSettings={(f) => setDialog({ kind: "edit", following: f })}
          onRemove={remove}
          onTogglePause={togglePause}
        />
      )}

      <FollowingFormDialog
        key={dialog.kind === "edit" ? `edit:${dialog.following.id}` : dialog.kind}
        state={dialog}
        channels={channels}
        rsshubConfigured={rsshub.configured}
        onClose={() => setDialog({ kind: "closed" })}
        onSaved={refresh}
      />
    </div>
  )
}
