"use client"

import { useState } from "react"
import { PageToolbar, ToolbarButton } from "@/components/shell/page-toolbar"
import { errorText, readApiError, useSaveFeedback } from "@/components/shell/save-toast"
import { DEFAULT_ACCESS_TIER } from "@/lib/access/tiers"
import { McpKeysTable } from "./mcp-keys-table"
import {
  BindCodeDialog,
  CreateKeyDialog,
  RenameKeyDialog,
  ResetKeyDialog,
  RevealKeyDialog,
  TierKeyDialog,
} from "./mcp-keys-dialogs"

export interface McpKeyItem {
  id: string
  name: string
  tier: string
  enabled: boolean
  createdAt: string
  hasKeyValue: boolean
}

type McpKeyDialogState =
  | { kind: "closed" }
  | { kind: "create" }
  | { kind: "rename"; item: McpKeyItem }
  | { kind: "tier"; item: McpKeyItem }
  | { kind: "reset"; item: McpKeyItem }
  | { kind: "reveal"; rawKey: string }
  | { kind: "bindcode"; code: string; expiresAt: string }

export function McpKeysManager({
  initial,
  userName,
}: {
  initial: McpKeyItem[]
  userName: string
}) {
  const [list, setList] = useState<McpKeyItem[]>(initial)
  const [dialog, setDialog] = useState<McpKeyDialogState>({ kind: "closed" })
  const [name, setName] = useState("")
  const [tier, setTier] = useState<string>(DEFAULT_ACCESS_TIER)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [renameValue, setRenameValue] = useState("")
  const [tierValue, setTierValue] = useState<string>(DEFAULT_ACCESS_TIER)
  const [resetBusy, setResetBusy] = useState(false)
  const [keyCache, setKeyCache] = useState<Record<string, string>>({})
  const feedback = useSaveFeedback()

  async function refresh() {
    const res = await fetch("/api/mcp-keys")
    if (res.ok) setList((await res.json()) as McpKeyItem[])
  }

  async function submit() {
    setBusy(true)
    setError("")
    try {
      const res = await fetch("/api/mcp-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, tier }),
      })
      const data = (await res.json()) as any
      if (!res.ok) throw new Error(data.error || "创建失败")
      setDialog({ kind: "reveal", rawKey: data.rawKey as string })
      setName("")
      setTier(DEFAULT_ACCESS_TIER)
      await refresh()
      feedback.saved("密钥已创建")
    } catch (e) {
      const message = errorText(e, "创建失败")
      setError(message)
      feedback.failed("创建失败", message)
    } finally {
      setBusy(false)
    }
  }

  async function toggle(item: McpKeyItem) {
    await patch(item, { enabled: !item.enabled }, item.enabled ? "密钥已停用" : "密钥已启用")
  }

  async function patch(item: McpKeyItem, body: Record<string, unknown>, done: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/mcp-keys/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(await readApiError(res, "保存失败"))
      await refresh()
      feedback.saved(done)
      return true
    } catch (e) {
      feedback.failed("保存失败", errorText(e, "请稍后重试"))
      return false
    }
  }

  async function fetchKey(item: McpKeyItem): Promise<string> {
    const res = await fetch(`/api/mcp-keys/${item.id}/reveal`)
    const data = (await res.json()) as { key?: string; error?: string }
    if (!res.ok || !data.key) throw new Error(data.error || "复制失败")
    setKeyCache((cache) => ({ ...cache, [item.id]: data.key as string }))
    return data.key
  }

  async function prefetchKey(item: McpKeyItem) {
    if (!item.hasKeyValue || keyCache[item.id]) return
    await fetchKey(item).catch(() => undefined)
  }

  async function copyKey(item: McpKeyItem) {
    try {
      const cached = keyCache[item.id]
      const key = cached ?? (await fetchKey(item))
      await navigator.clipboard.writeText(key)
      feedback.saved("密钥已复制")
    } catch (e) {
      feedback.failed("复制失败", errorText(e, "请稍后重试"))
    }
  }

  async function resetKey(item: McpKeyItem): Promise<string | null> {
    setResetBusy(true)
    try {
      const res = await fetch(`/api/mcp-keys/${item.id}/regenerate`, { method: "POST" })
      const data = (await res.json()) as { key?: string; error?: string }
      if (!res.ok || !data.key) {
        feedback.failed("重置密钥失败", data.error || "旧密钥仍可用，请稍后重试")
        return null
      }
      setKeyCache((cache) => {
        const next = { ...cache }
        delete next[item.id]
        return next
      })
      await refresh()
      return data.key
    } finally {
      setResetBusy(false)
    }
  }

  async function remove(item: McpKeyItem) {
    if (!window.confirm(`删除密钥「${item.name}」？使用它的客户端立即失去访问，通道绑定一并失效，无法恢复`)) return
    try {
      const res = await fetch(`/api/mcp-keys/${item.id}`, { method: "DELETE" })
      if (!res.ok) throw new Error(await readApiError(res, "删除失败"))
      setKeyCache((cache) => {
        if (!(item.id in cache)) return cache
        const next = { ...cache }
        delete next[item.id]
        return next
      })
      await refresh()
      feedback.saved("密钥已删除")
    } catch (e) {
      feedback.failed("删除失败", errorText(e, "未删除，请稍后重试"))
    }
  }

  async function bindCode(item: McpKeyItem) {
    try {
      const res = await fetch(`/api/mcp-keys/${item.id}/bind-code`, { method: "POST" })
      const data = (await res.json()) as { code?: string; expiresAt?: string; error?: string }
      if (!res.ok || !data.code || !data.expiresAt) {
        throw new Error(data.error || "生成绑定码失败")
      }
      setDialog({ kind: "bindcode", code: data.code, expiresAt: data.expiresAt })
    } catch (e) {
      feedback.failed("生成绑定码失败", errorText(e, "请稍后重试"))
    }
  }

  async function confirmRename() {
    if (dialog.kind !== "rename") return
    const ok = await patch(dialog.item, { name: renameValue.trim() }, "备注已更新")
    if (ok) setDialog({ kind: "closed" })
  }

  async function confirmTier() {
    if (dialog.kind !== "tier") return
    const ok = await patch(dialog.item, { tier: tierValue }, "档位已更新")
    if (ok) setDialog({ kind: "closed" })
  }

  async function confirmReset() {
    if (dialog.kind !== "reset") return
    const key = await resetKey(dialog.item)
    if (key) {
      feedback.saved("密钥已重置")
      setDialog({ kind: "reveal", rawKey: key })
    }
  }

  function openCreate() {
    setError("")
    setDialog({ kind: "create" })
  }

  function openRename(item: McpKeyItem) {
    setRenameValue(item.name)
    setDialog({ kind: "rename", item })
  }

  function openTier(item: McpKeyItem) {
    setTierValue(item.tier)
    setDialog({ kind: "tier", item })
  }

  return (
    <div>
      <PageToolbar
        actions={
          <ToolbarButton onClick={openCreate}>
            新建
          </ToolbarButton>
        }
      />
      <McpKeysTable
        list={list}
        onToggle={toggle}
        onCopyKey={copyKey}
        onBindCode={bindCode}
        onOpenRename={openRename}
        onOpenTier={openTier}
        onOpenReset={(item) => setDialog({ kind: "reset", item })}
        onRemove={remove}
        onPrefetchKey={prefetchKey}
      />

      <CreateKeyDialog
        open={dialog.kind === "create"}
        name={name}
        tier={tier}
        busy={busy}
        error={error}
        userName={userName}
        onNameChange={setName}
        onTierChange={setTier}
        onClose={() => setDialog({ kind: "closed" })}
        onSubmit={submit}
      />

      <RenameKeyDialog
        open={dialog.kind === "rename"}
        value={renameValue}
        onValueChange={setRenameValue}
        onClose={() => setDialog({ kind: "closed" })}
        onConfirm={confirmRename}
      />

      <TierKeyDialog
        open={dialog.kind === "tier"}
        value={tierValue}
        onValueChange={setTierValue}
        onClose={() => setDialog({ kind: "closed" })}
        onConfirm={confirmTier}
      />

      <ResetKeyDialog
        open={dialog.kind === "reset"}
        item={dialog.kind === "reset" ? dialog.item : null}
        busy={resetBusy}
        onClose={() => setDialog({ kind: "closed" })}
        onConfirm={confirmReset}
      />

      <RevealKeyDialog
        open={dialog.kind === "reveal"}
        rawKey={dialog.kind === "reveal" ? dialog.rawKey : null}
        onClose={() => setDialog({ kind: "closed" })}
      />

      <BindCodeDialog
        open={dialog.kind === "bindcode"}
        code={dialog.kind === "bindcode" ? dialog.code : null}
        expiresAt={dialog.kind === "bindcode" ? dialog.expiresAt : null}
        onClose={() => setDialog({ kind: "closed" })}
      />
    </div>
  )
}
