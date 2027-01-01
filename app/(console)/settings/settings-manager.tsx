"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Archive, Bot, CalendarDays, CalendarRange, Clock, FileText, Loader2, SlidersHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PageHeader } from "@/components/shell/page-header"
import { errorText, readApiError, useSaveFeedback } from "@/components/shell/save-toast"
import {
  SettingsField,
  SettingsGrid,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/shell/settings-section"
import {
  formatIntervalMinutes,
  SCHEDULED_TASKS,
  taskIntervalOptions,
  type ScheduledTaskKey,
  type TaskIntervals,
} from "@/lib/task-schedule"
import { WEEKDAY_LABELS, type WeeklyReportConfig } from "@/lib/weekly-report"
import type { DailyReportConfig } from "@/lib/daily-report"
import { setActiveTimezone, timezoneChoices } from "@/lib/timezone"
import {
  AI_MODEL_PRESETS,
  isValidAiModelName,
  MAX_AI_MODEL_NAME,
} from "@/lib/commands/model"
import { MAX_AI_CUSTOM_PROMPT } from "@/lib/commands/store"

const CUSTOM_MODEL_VALUE = "custom"

const CHANNEL_KEEPALIVE_TASK_KEYS: ScheduledTaskKey[] = ["weixin_poll", "cmcc_poll", "qq_poll"]
const SYSTEM_TASK_KEYS = SCHEDULED_TASKS.map((t) => t.key).filter(
  (key) => !CHANNEL_KEEPALIVE_TASK_KEYS.includes(key),
)
const TASK_LABELS: Record<ScheduledTaskKey, string> = {
  following: "追踪检查",
  monitor: "监控检查",
  heartbeat: "心跳扫描",
  scheduled_push: "定时推送",
  history_cleanup: "历史清理",
  digest_delivery: "日报与暂存",
  weekly_report: "周报投递",
  weixin_poll: "微信轮询",
  cmcc_poll: "CMCC 短连",
  qq_poll: "QQ 短连",
}

export function SettingsManager({
  version,
  initialRetentionDays,
  initialTaskIntervals,
  tickIntervalMinutes,
  initialDailyReport,
  initialWeeklyReport,
  channels,
  initialAiCommandEnabled,
  initialAiCommandModel,
  initialAiCommandPrompt,
  initialTimezone,
}: {
  version: string
  initialRetentionDays: number
  initialTaskIntervals: TaskIntervals
  tickIntervalMinutes: number
  initialDailyReport: DailyReportConfig
  initialWeeklyReport: WeeklyReportConfig
  channels: { id: string; name: string; type: string }[]
  initialAiCommandEnabled: boolean
  initialAiCommandModel: string
  initialAiCommandPrompt: string
  initialTimezone: string
}) {
  const router = useRouter()
  const feedback = useSaveFeedback()
  const [days, setDays] = useState(String(initialRetentionDays))
  const [intervals, setIntervals] = useState<TaskIntervals>(initialTaskIntervals)
  const [daily, setDaily] = useState<DailyReportConfig>(initialDailyReport)
  const [weekly, setWeekly] = useState<WeeklyReportConfig>(initialWeeklyReport)
  const [aiCommandEnabled, setAiCommandEnabled] = useState(initialAiCommandEnabled)
  const [aiModel, setAiModel] = useState(initialAiCommandModel)
  const [aiPrompt, setAiPrompt] = useState(initialAiCommandPrompt)
  const [customModel, setCustomModel] = useState(
    !AI_MODEL_PRESETS.some((preset) => preset.value === initialAiCommandModel),
  )
  const [testingModel, setTestingModel] = useState(false)
  const [timezone, setTimezone] = useState(initialTimezone)
  const [busy, setBusy] = useState(false)
  const options = taskIntervalOptions(tickIntervalMinutes)
  const zoneOptions = timezoneChoices()

  function changeModel(value: string) {
    if (value === CUSTOM_MODEL_VALUE) {
      setCustomModel(true)
      if (AI_MODEL_PRESETS.some((preset) => preset.value === aiModel)) setAiModel("")
      return
    }
    setCustomModel(false)
    setAiModel(value)
  }

  async function testModel() {
    const model = aiModel.trim()
    if (!model) {
      feedback.failed("模型不可用", "请先填写模型名")
      return
    }
    setTestingModel(true)
    try {
      const res = await fetch("/api/settings/ai-model-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string }
      const ok = res.ok && data.ok === true
      if (ok) feedback.saved("模型可用", `${model} 试连成功`)
      else feedback.failed("模型不可用", data.message || `${model} 试连失败`)
    } catch (error) {
      feedback.failed("模型不可用", errorText(error, "试连失败"))
    } finally {
      setTestingModel(false)
    }
  }

  function toggleDailyChannel(id: string, checked: boolean) {
    setDaily((prev) => ({
      ...prev,
      channelIds: checked ? [...prev.channelIds, id] : prev.channelIds.filter((x) => x !== id),
    }))
  }

  function toggleWeeklyChannel(id: string, checked: boolean) {
    setWeekly((prev) => ({
      ...prev,
      channelIds: checked ? [...prev.channelIds, id] : prev.channelIds.filter((x) => x !== id),
    }))
  }

  async function save() {
    setBusy(true)
    try {
      const value = Number.parseInt(days, 10)
      if (!Number.isFinite(value) || value < 1) throw new Error("保留天数至少 1 天")
      const model = aiModel.trim()
      if (!model) throw new Error("请填写识别模型名")
      if (!isValidAiModelName(model)) {
        throw new Error(`模型名不合法，最多 ${MAX_AI_MODEL_NAME} 个字符且只能包含字母、数字和 @ / . _ : -`)
      }
      if (aiPrompt.trim().length > MAX_AI_CUSTOM_PROMPT) {
        throw new Error(`自定义提示词不能超过 ${MAX_AI_CUSTOM_PROMPT} 字`)
      }
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pushHistoryRetentionDays: value,
          taskIntervals: intervals,
          dailyReport: {
            enabled: daily.enabled,
            time: daily.time,
            channelIds: daily.channelIds,
          },
          aiCommandEnabled,
          aiCommandModel: model,
          aiCommandPrompt: aiPrompt,
          timezone,
          weeklyReport: {
            enabled: weekly.enabled,
            weekday: weekly.weekday,
            time: weekly.time,
            channelIds: weekly.channelIds,
          },
        }),
      })
      if (!res.ok) throw new Error(await readApiError(res, "保存失败"))
      setActiveTimezone(timezone)
      router.refresh()
      feedback.saved("设置已保存")
    } catch (error) {
      feedback.failed("保存失败", errorText(error, "请稍后重试"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="系统设置"
        description={`版本 ${version}`}
        actions={
          <Button size="sm" disabled={busy} onClick={save}>
            {busy ? "保存中…" : "保存"}
          </Button>
        }
      />
      <SettingsGrid>
        <SettingsSection title="通用" icon={<SlidersHorizontal />}>
          <SettingsRow
            label="时区"
            hint={
              <>
                <p>影响全站时间显示和每日、每周时刻，跨夏令时按 IANA 规则换算</p>
                <p>存储与任务运行保持 UTC，修改时区不影响已有数据</p>
              </>
            }
          >
            <Select value={timezone} onValueChange={setTimezone}>
              <SelectTrigger className="h-9 w-full max-w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {zoneOptions.map((zone) => (
                  <SelectItem key={zone.value} value={zone.value}>
                    {zone.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
        </SettingsSection>
        <SettingsSection title="数据保留" icon={<Archive />}>
          <SettingsRow
            label="推送历史保留天数"
            htmlFor="retention-days"
            hint={<p>过期记录由定时任务自动清理</p>}
          >
            <Input
              id="retention-days"
              type="number"
              min={1}
              className="h-9 w-28 max-w-full"
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
            <span className="text-sm text-muted-foreground">天</span>
          </SettingsRow>
        </SettingsSection>
        <SettingsSection
          title="AI 识别" icon={<Bot />}
          className="lg:flex lg:flex-col lg:self-stretch"
          contentClassName="lg:flex lg:flex-1 lg:flex-col"
        >
          <SettingsRow
            label="识别自然语言指令"
            htmlFor="ai-command"
            hint={
              <>
                <p>开启后渠道消息里的自然语言也能识别为指令，识别时带上监控、追踪、渠道与静默状态</p>
                <p>关闭后只有精确指令（帮助/状态/监控/追踪/最近/静默/恢复/测试）生效，无法识别的消息只回复提示与指令菜单</p>
              </>
            }
          >
            <Switch
              id="ai-command"
              checked={aiCommandEnabled}
              onCheckedChange={setAiCommandEnabled}
            />
          </SettingsRow>
          <SettingsRow
            label="识别模型"
            hint={
              <>
                <p>从预设里选，或选「自定义」手填 Workers AI 模型名，保存后生效</p>
                <p>所选模型调用失败会自动回落默认模型重试一次</p>
              </>
            }
          >
            <Select value={customModel ? CUSTOM_MODEL_VALUE : aiModel} onValueChange={changeModel}>
              <SelectTrigger className="h-9 w-full sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AI_MODEL_PRESETS.map((preset) => (
                  <SelectItem key={preset.value} value={preset.value}>
                    {preset.label}
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_MODEL_VALUE}>自定义模型名</SelectItem>
              </SelectContent>
            </Select>
            {customModel ? (
              <Input
                value={aiModel}
                onChange={(e) => setAiModel(e.target.value)}
                placeholder="@cf/meta/llama-3.3-70b-instruct-fp8-fast"
                maxLength={MAX_AI_MODEL_NAME}
                className="h-9 w-full min-w-0 font-mono sm:flex-1"
              />
            ) : null}
            <Button type="button" variant="outline" size="sm" disabled={testingModel} onClick={testModel}>
              {testingModel ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : null}
              测试
            </Button>
          </SettingsRow>
          <SettingsRow
            label="自定义提示词"
            htmlFor="ai-prompt"
            hint={
              <>
                <p>写习惯说法、别名与偏好，保存后附加到识别提示词之后，留空不附加</p>
                <p>只影响意图识别，不会放宽指令范围，最多 {MAX_AI_CUSTOM_PROMPT} 字</p>
              </>
            }
            className="items-start lg:flex-1"
            controlClassName="flex-col flex-nowrap items-stretch lg:self-stretch"
          >
            <Textarea
              id="ai-prompt"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              maxLength={MAX_AI_CUSTOM_PROMPT}
              placeholder="例：我说「蓝点网」指监控里的蓝点网可用性；「别吵我」按半小时静默"
              className="h-36 min-h-24 min-w-0 resize-none overflow-y-auto lg:h-0 lg:flex-1"
            />
            <span className="self-end text-xs text-muted-foreground">
              {aiPrompt.length}/{MAX_AI_CUSTOM_PROMPT}
            </span>
          </SettingsRow>
        </SettingsSection>
        <SettingsSection title="报告" icon={<FileText />} className="lg:self-stretch">
          <Tabs defaultValue="daily">
            <TabsList className="w-full">
              <TabsTrigger value="daily" className="flex-1">
                <CalendarDays aria-hidden />
                每日
              </TabsTrigger>
              <TabsTrigger value="weekly" className="flex-1">
                <CalendarRange aria-hidden />
                每周
              </TabsTrigger>
            </TabsList>
            <TabsContent value="daily" className="mt-3 space-y-3">
              <SettingsRow
                label="系统日报"
                htmlFor="daily-report"
                hint={
                  <>
                    <p>到点把前一个自然日的推送成败、监控故障恢复、心跳超时与追踪新条目汇总成一条</p>
                    <p>按设置时区判定，数据全空也发一条平安概览</p>
                  </>
                }
              >
                <Switch
                  id="daily-report"
                  checked={daily.enabled}
                  onCheckedChange={(v) => setDaily((prev) => ({ ...prev, enabled: v }))}
                />
              </SettingsRow>
              <SettingsRow label="推送时间">
                <Input
                  type="time"
                  className="h-9 w-28 max-w-full"
                  value={daily.time}
                  onChange={(e) => setDaily((prev) => ({ ...prev, time: e.target.value }))}
                />
              </SettingsRow>
              <SettingsRow label="目标通道">
                {channels.length === 0 ? (
                  <p className="text-xs text-muted-foreground">还没有通知通道，请先在「通道」页创建</p>
                ) : (
                  <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                    {channels.map((c) => (
                      <label
                        key={c.id}
                        className="flex cursor-pointer items-center gap-2 rounded-md border border-kumo-hairline px-3 py-2"
                      >
                        <Checkbox
                          checked={daily.channelIds.includes(c.id)}
                          onCheckedChange={(checked) => toggleDailyChannel(c.id, checked === true)}
                        />
                        <span className="min-w-0 truncate text-sm">{c.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </SettingsRow>
            </TabsContent>
            <TabsContent value="weekly" className="mt-3 space-y-3">
              <SettingsRow
                label="每周报告"
                htmlFor="weekly-report"
                hint={
                  <>
                    <p>到点把本周推送成败、追踪新条目、监控故障恢复与心跳超时汇总成一条</p>
                    <p>按设置时区判断，数据全空不推送</p>
                  </>
                }
              >
                <Switch
                  id="weekly-report"
                  checked={weekly.enabled}
                  onCheckedChange={(v) => setWeekly((prev) => ({ ...prev, enabled: v }))}
                />
              </SettingsRow>
              <SettingsRow label="发送星期与时间">
                <Select
                  value={String(weekly.weekday)}
                  onValueChange={(v) =>
                    setWeekly((prev) => ({ ...prev, weekday: Number.parseInt(v, 10) }))
                  }
                >
                  <SelectTrigger className="h-9 w-28 max-w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WEEKDAY_LABELS.map((label, i) => (
                      <SelectItem key={label} value={String(i)}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="time"
                  className="h-9 w-32"
                  value={weekly.time}
                  onChange={(e) => setWeekly((prev) => ({ ...prev, time: e.target.value }))}
                />
              </SettingsRow>
              <SettingsRow label="目标通道">
                {channels.length === 0 ? (
                  <p className="text-xs text-muted-foreground">还没有通知通道，请先在「通道」页创建</p>
                ) : (
                  <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                    {channels.map((c) => (
                      <label
                        key={c.id}
                        className="flex cursor-pointer items-center gap-2 rounded-md border border-kumo-hairline px-3 py-2"
                      >
                        <Checkbox
                          checked={weekly.channelIds.includes(c.id)}
                          onCheckedChange={(checked) => toggleWeeklyChannel(c.id, checked === true)}
                        />
                        <span className="min-w-0 truncate text-sm">{c.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </SettingsRow>
            </TabsContent>
          </Tabs>
        </SettingsSection>
        <SettingsSection
          title="执行频率" icon={<Clock />}
          className="lg:col-span-2"
          columns={2}
          hint={
            <>
              <p>系统每 {tickIntervalMinutes} 分钟触发一次，任务间隔至少为 {tickIntervalMinutes} 分钟</p>
              <p>修改触发频率需更新 CRON_INTERVAL_MINUTES 并重新部署</p>
            </>
          }
        >
          <SettingsGroup title="系统">
            {SYSTEM_TASK_KEYS.map((key) => renderTaskInterval(key))}
          </SettingsGroup>
          <SettingsGroup title="通道保活">
            {CHANNEL_KEEPALIVE_TASK_KEYS.map((key) => renderTaskInterval(key))}
          </SettingsGroup>
        </SettingsSection>
      </SettingsGrid>
    </div>
  )

  function renderTaskInterval(key: ScheduledTaskKey) {
    const id = `task-interval-${key}`
    return (
      <SettingsField key={key} label={TASK_LABELS[key]} htmlFor={id}>
        <Select
          value={String(intervals[key])}
          onValueChange={(v) =>
            setIntervals((prev) => ({ ...prev, [key]: Number.parseInt(v, 10) } as TaskIntervals))
          }
        >
          <SelectTrigger id={id} className="h-9 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((m) => (
              <SelectItem key={m} value={String(m)}>
                {formatIntervalMinutes(m)}
                {m === tickIntervalMinutes ? "（下限）" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsField>
    )
  }
}
