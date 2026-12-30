"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { signOut } from "next-auth/react"
import { KeyRound, Monitor, ShieldCheck, Smartphone, Tablet, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { useToast } from "@/components/ui/use-toast"
import { PageHeader } from "@/components/shell/page-header"
import { SettingsRow, SettingsSection } from "@/components/shell/settings-section"
import { formatDate } from "@/lib/utils"
import { prepareAvatarImage } from "@/lib/avatar-image"

const CUSTOM_AVATAR_RE = /^data:image\/(png|jpeg|webp);base64,/

type SessionRow = {
  id: string
  current: boolean
  createdAt: string
  lastActiveAt: string | null
  ip: string | null
  browser: string | null
  os: string | null
  device: string | null
}

export function ProfileManager({
  profile,
  github,
  initialSessions,
  githubBanner,
}: {
  profile: {
    name: string | null
    username: string | null
    email: string | null
    image: string | null
    hasPassword: boolean
  }
  github: { bound: boolean; login: string | null }
  initialSessions: SessionRow[]
  githubBanner: "bound" | "error" | null
}) {
  const router = useRouter()
  const { toast } = useToast()
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [name, setName] = useState(profile.name ?? "")
  const [username, setUsername] = useState(profile.username ?? "")
  const [profileBusy, setProfileBusy] = useState(false)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [githubBusy, setGithubBusy] = useState(false)
  const [sessionBusy, setSessionBusy] = useState(false)
  const displayName = profile.name || profile.username || "未知用户"
  const hasCustomAvatar = CUSTOM_AVATAR_RE.test(profile.image ?? "")

  useEffect(() => {
    if (githubBanner === "bound") {
      toast({ title: "GitHub 已绑定" })
    } else if (githubBanner === "error") {
      toast({ title: "GitHub 绑定失败", description: "请重试", variant: "destructive" })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [githubBanner])

  function apiError(data: unknown, fallback: string) {
    const message = (data as { error?: string } | null)?.error
    return typeof message === "string" && message ? message : fallback
  }

  async function saveProfile() {
    setProfileBusy(true)
    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, username }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(apiError(data, "保存失败"))
      toast({ title: "已保存" })
      router.refresh()
    } catch (error) {
      toast({
        title: "保存失败",
        description: error instanceof Error ? error.message : "请稍后重试",
        variant: "destructive",
      })
    } finally {
      setProfileBusy(false)
    }
  }

  async function uploadAvatar(file: File) {
    setAvatarBusy(true)
    try {
      const image = await prepareAvatarImage(file)
      const res = await fetch("/api/profile/avatar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(apiError(data, "头像更新失败"))
      toast({ title: "头像已更新" })
      router.refresh()
    } catch (error) {
      toast({
        title: "头像更新失败",
        description: error instanceof Error ? error.message : "请稍后重试",
        variant: "destructive",
      })
    } finally {
      setAvatarBusy(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  async function resetAvatar() {
    setAvatarBusy(true)
    try {
      const res = await fetch("/api/profile/avatar", { method: "DELETE" })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(apiError(data, "头像恢复失败"))
      toast({ title: "头像已恢复默认" })
      router.refresh()
    } catch (error) {
      toast({
        title: "头像恢复失败",
        description: error instanceof Error ? error.message : "请稍后重试",
        variant: "destructive",
      })
    } finally {
      setAvatarBusy(false)
    }
  }

  async function savePassword() {
    if (newPassword !== confirmPassword) {
      toast({ title: "两次输入的密码不一致", variant: "destructive" })
      return
    }
    setPasswordBusy(true)
    try {
      const res = await fetch("/api/profile/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: currentPassword || undefined,
          newPassword,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(apiError(data, "密码保存失败"))
      toast({ title: "密码已保存", description: "其他会话已撤销" })
      setCurrentPassword("")
      setNewPassword("")
      setConfirmPassword("")
      router.refresh()
    } catch (error) {
      toast({
        title: "密码保存失败",
        description: error instanceof Error ? error.message : "请稍后重试",
        variant: "destructive",
      })
    } finally {
      setPasswordBusy(false)
    }
  }

  async function unbindGithub() {
    setGithubBusy(true)
    try {
      const res = await fetch("/api/profile/github/unbind", { method: "POST" })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(apiError(data, "解绑失败"))
      toast({ title: "GitHub 已解绑" })
      router.refresh()
    } catch (error) {
      toast({
        title: "解绑失败",
        description: error instanceof Error ? error.message : "请稍后重试",
        variant: "destructive",
      })
    } finally {
      setGithubBusy(false)
    }
  }

  async function revokeSession(row: SessionRow) {
    setSessionBusy(true)
    try {
      const res = await fetch("/api/profile/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id }),
      })
      const data = (await res.json().catch(() => null)) as { self?: boolean } | null
      if (!res.ok) throw new Error(apiError(data, "撤销失败"))
      if (data?.self) {
        await signOut({ redirect: false })
        router.push("/login")
        return
      }
      toast({ title: "会话已撤销" })
      router.refresh()
    } catch (error) {
      toast({
        title: "撤销失败",
        description: error instanceof Error ? error.message : "请稍后重试",
        variant: "destructive",
      })
      setSessionBusy(false)
    }
  }

  async function revokeOtherSessions() {
    setSessionBusy(true)
    try {
      const res = await fetch("/api/profile/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ others: true }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(apiError(data, "撤销失败"))
      toast({ title: "其他会话已撤销" })
      router.refresh()
    } catch (error) {
      toast({
        title: "撤销失败",
        description: error instanceof Error ? error.message : "请稍后重试",
        variant: "destructive",
      })
    } finally {
      setSessionBusy(false)
    }
  }

  function deviceIcon(row: SessionRow) {
    if (row.device === "手机") return <Smartphone className="h-4 w-4 shrink-0 text-muted-foreground" />
    if (row.device === "平板") return <Tablet className="h-4 w-4 shrink-0 text-muted-foreground" />
    return <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" />
  }

  function sessionTitle(row: SessionRow) {
    const parts = [row.browser, row.os, row.device].filter(Boolean)
    return parts.length > 0 ? parts.join(" · ") : "未知设备"
  }

  return (
    <div>
      <PageHeader title="个人设置" />
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-col gap-5 lg:flex-1">
          <SettingsSection title="个人资料" icon={<UserRound />}>
            <SettingsRow label="头像">
              <Avatar className="h-12 w-12">
                <AvatarImage src={profile.image ?? ""} alt={displayName} />
                <AvatarFallback>{displayName.charAt(0).toUpperCase()}</AvatarFallback>
              </Avatar>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) uploadAvatar(file)
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={avatarBusy}
                onClick={() => fileRef.current?.click()}
              >
                上传
              </Button>
              {hasCustomAvatar ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={avatarBusy}
                  onClick={resetAvatar}
                >
                  恢复默认
                </Button>
              ) : null}
              <p className="w-full text-xs text-muted-foreground">
                支持 PNG、JPEG 或 WebP，不超过 2MB，上传时自动压缩裁剪；重新绑定 GitHub 会恢复 GitHub 头像
              </p>
            </SettingsRow>
            <SettingsRow label="显示名" htmlFor="profile-name">
              <Input
                id="profile-name"
                className="h-9 w-full sm:w-56"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={profileBusy}
              />
            </SettingsRow>
            <SettingsRow
              label="用户名"
              htmlFor="profile-username"
              hint={<p>用于密码登录，可包含字母、数字、下划线和横杠，不超过 20 个字符</p>}
            >
              <Input
                id="profile-username"
                className="h-9 w-full sm:w-56"
                value={username}
                placeholder={profile.username ? undefined : "设置后可用密码登录"}
                onChange={(e) => setUsername(e.target.value)}
                disabled={profileBusy}
                autoCapitalize="none"
                autoCorrect="off"
              />
            </SettingsRow>
            <SettingsRow label="邮箱">
              <span className="text-sm text-muted-foreground">
                {profile.email ?? "未设置，绑定 GitHub 后自动同步"}
              </span>
            </SettingsRow>
            <div className="flex justify-end">
              <Button type="button" size="sm" disabled={profileBusy} onClick={saveProfile}>
                保存
              </Button>
            </div>
          </SettingsSection>
          <SettingsSection
            title="登录方式" icon={<ShieldCheck />}
            hint={<p>解绑前需保留至少一种可用的登录方式，密码登录需先设置用户名和密码</p>}
          >
            <SettingsRow label="密码登录">
              <span className="text-sm text-muted-foreground">
                {profile.hasPassword && profile.username ? "已设置" : "未设置"}
              </span>
            </SettingsRow>
            <SettingsRow label="GitHub 登录">
              <span className="text-sm text-muted-foreground">
                {github.bound ? `已绑定${github.login ? ` @${github.login}` : ""}` : "未绑定"}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={githubBusy}
                onClick={() => {
                  window.location.href = "/api/profile/github/bind"
                }}
              >
                {github.bound ? "重新绑定" : "绑定 GitHub"}
              </Button>
              {github.bound ? (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button type="button" variant="outline" size="sm" disabled={githubBusy}>
                      解绑
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>解绑 GitHub</AlertDialogTitle>
                      <AlertDialogDescription>
                        解绑后将无法使用 GitHub 登录，其他登录方式不受影响
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>取消</AlertDialogCancel>
                      <AlertDialogAction onClick={unbindGithub}>解绑</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              ) : null}
            </SettingsRow>
          </SettingsSection>
        </div>
        <div className="flex min-w-0 flex-col gap-5 lg:flex-1">
          <SettingsSection title="密码" icon={<KeyRound />}>
            {profile.hasPassword ? (
              <SettingsRow label="当前密码" htmlFor="current-password">
                <Input
                  id="current-password"
                  type="password"
                  autoComplete="current-password"
                  className="h-9 w-full sm:w-56"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  disabled={passwordBusy}
                />
              </SettingsRow>
            ) : null}
            <SettingsRow label="新密码" htmlFor="new-password" hint={<p>至少 8 位</p>}>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                className="h-9 w-full sm:w-56"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={passwordBusy}
              />
            </SettingsRow>
            <SettingsRow label="确认新密码" htmlFor="confirm-password">
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                className="h-9 w-full sm:w-56"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={passwordBusy}
              />
            </SettingsRow>
            <div className="flex justify-end">
              <Button type="button" size="sm" disabled={passwordBusy} onClick={savePassword}>
                {profile.hasPassword ? "修改密码" : "设置密码"}
              </Button>
            </div>
          </SettingsSection>
          <SettingsSection
            title="活跃会话"
            icon={<Monitor />}
            count={initialSessions.length}
            hint={<p>撤销后对应设备需要重新登录</p>}
          >
            {initialSessions.length === 0 ? (
              <p className="text-xs text-muted-foreground">暂无活跃会话</p>
            ) : (
              <div className="space-y-2">
                {initialSessions.map((row) => (
                  <div
                    key={row.id}
                    className="flex items-center gap-3 rounded-md border border-kumo-hairline px-3 py-2.5"
                  >
                    {deviceIcon(row)}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{sessionTitle(row)}</p>
                      <p className="text-xs text-muted-foreground">
                        登录于 {formatDate(row.createdAt)}
                        {row.lastActiveAt ? ` · 最近活跃 ${formatDate(row.lastActiveAt)}` : ""}
                        {row.ip ? ` · ${row.ip}` : ""}
                      </p>
                    </div>
                    {row.current ? (
                      <span className="kumo-badge kumo-badge-neutral">
                        当前
                      </span>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={sessionBusy}
                      onClick={() => revokeSession(row)}
                    >
                      撤销
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {initialSessions.length > 1 ? (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={sessionBusy}
                  onClick={revokeOtherSessions}
                >
                  撤销其他会话
                </Button>
              </div>
            ) : null}
          </SettingsSection>
        </div>
      </div>
    </div>
  )
}
