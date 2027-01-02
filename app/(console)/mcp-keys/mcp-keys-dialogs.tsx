import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import type { McpKeyItem } from "./mcp-keys-manager"
import { formatDate } from "@/lib/utils"
import { InfoHint } from "@/components/shell/info-hint"
import { errorText, useSaveFeedback } from "@/components/shell/save-toast"
import {
  ACCESS_TIERS,
  ACCESS_TIER_OPTION_LABELS,
  ACCESS_TIER_SCOPE_HINT,
} from "@/lib/access/tiers"

export function CreateKeyDialog({
  open,
  name,
  tier,
  busy,
  error,
  userName,
  onNameChange,
  onTierChange,
  onClose,
  onSubmit,
}: {
  open: boolean
  name: string
  tier: string
  busy: boolean
  error: string
  userName: string
  onNameChange: (value: string) => void
  onTierChange: (value: string) => void
  onClose: () => void
  onSubmit: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>创建 MCP 密钥</DialogTitle>
          <DialogDescription>
            创建后可随时复制密钥；名称留空时推送历史里按脱敏标识显示
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-key-name">名称</Label>
            <Input
              id="mcp-key-name"
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder={`例如：${userName || "主"}的 AI 客户端`}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1">
              <Label>权限档位</Label>
              <InfoHint label="权限档位说明">{ACCESS_TIER_SCOPE_HINT}</InfoHint>
            </div>
            <Select value={tier} onValueChange={onTierChange}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACCESS_TIERS.map((t) => (
                  <SelectItem key={t} value={t}>
                    {ACCESS_TIER_OPTION_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button onClick={onSubmit} disabled={busy}>
            创建
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function RenameKeyDialog({
  open,
  value,
  onValueChange,
  onClose,
  onConfirm,
}: {
  open: boolean
  value: string
  onValueChange: (value: string) => void
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>更改备注</DialogTitle>
          <DialogDescription>备注只用于区分密钥，不影响密钥本身</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mcp-key-rename">备注</Label>
          <Input
            id="mcp-key-rename"
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button disabled={!value.trim()} onClick={onConfirm}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function TierKeyDialog({
  open,
  value,
  onValueChange,
  onClose,
  onConfirm,
}: {
  open: boolean
  value: string
  onValueChange: (value: string) => void
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>修改权限</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1">
            <Label>权限档位</Label>
            <InfoHint label="权限档位说明">{ACCESS_TIER_SCOPE_HINT}</InfoHint>
          </div>
          <Select value={value} onValueChange={onValueChange}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACCESS_TIERS.map((t) => (
                <SelectItem key={t} value={t}>
                  {ACCESS_TIER_OPTION_LABELS[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button onClick={onConfirm}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ResetKeyDialog({
  open,
  item,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean
  item: McpKeyItem | null
  busy: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>重置密钥</AlertDialogTitle>
          <AlertDialogDescription>
            重置「{item?.name}」的密钥后旧密钥立即失效，需要把新密钥更新到客户端里
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(e) => {
              e.preventDefault()
              onConfirm()
            }}
            className="border border-kumo-text-warning bg-transparent text-kumo-text-warning shadow-none hover:bg-kumo-text-warning/10"
          >
            重置密钥
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function RevealKeyDialog({
  open,
  rawKey,
  onClose,
}: {
  open: boolean
  rawKey: string | null
  onClose: () => void
}) {
  const feedback = useSaveFeedback()
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>密钥已生成</DialogTitle>
          <DialogDescription>
            复制保存后关闭，之后可在操作菜单里再次复制
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-md bg-muted p-3 font-mono text-sm break-all select-all">
          {rawKey}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={!rawKey}
            onClick={async () => {
              if (!rawKey) return
              try {
                await navigator.clipboard.writeText(rawKey)
                feedback.saved("密钥已复制")
              } catch (e) {
                feedback.failed("复制失败", errorText(e, "请稍后重试"))
              }
            }}
          >
            复制
          </Button>
          <Button onClick={onClose}>关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function BindCodeDialog({
  open,
  code,
  expiresAt,
  onClose,
}: {
  open: boolean
  code: string | null
  expiresAt: string | null
  onClose: () => void
}) {
  const feedback = useSaveFeedback()
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>绑定码已生成</DialogTitle>
          <DialogDescription>
            一次性有效，10 分钟内未使用自动失效；在渠道里回复「绑定」，然后在 5 分钟内发送此码，即可把密钥档位绑定到发送者
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-md bg-muted p-3 font-mono text-sm break-all select-all">
          {code}
        </div>
        {expiresAt ? (
          <p className="text-sm text-muted-foreground">有效期至 {formatDate(expiresAt)}</p>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={async () => {
              try {
                if (code) await navigator.clipboard.writeText(code)
                feedback.saved("绑定码已复制")
              } catch (e) {
                feedback.failed("复制失败", errorText(e, "请稍后重试"))
              }
            }}
          >
            复制
          </Button>
          <Button onClick={onClose}>关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
