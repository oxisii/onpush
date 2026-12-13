export const COMMAND_NAMES = [
  "help",
  "status",
  "monitor",
  "track",
  "confirm",
  "mute",
  "resume",
  "test",
  "push",
  "history",
  "channels",
  "report_settings",
  "monitor_create",
  "monitor_update",
  "monitor_delete",
  "heartbeat_create",
  "heartbeat_update",
  "heartbeat_delete",
  "following_create",
  "following_update",
  "following_delete",
  "schedule_list",
  "schedule_create",
  "schedule_cancel",
  "schedule_delete",
  "channel_enable",
  "channel_disable",
] as const
export type CommandName = (typeof COMMAND_NAMES)[number]

export const COMMAND_SCOPES = ["global", "channel"] as const
type CommandScope = (typeof COMMAND_SCOPES)[number]

export interface ParsedCommand {
  name: CommandName
  minutes?: number
  scope?: CommandScope
  channelName?: string
  text?: string
  target?: string
  params?: Record<string, unknown>
}

export const MAX_MUTE_MINUTES = 7 * 24 * 60

export type CommandLang = "zh" | "en"

export const COMMAND_ALIASES: ReadonlyArray<{ name: CommandName; words: readonly string[] }> = [
  { name: "confirm", words: ["最近告警", "确认告警", "recent", "confirm", "ack", "最近", "确认"] },
  { name: "monitor", words: ["监控列表", "monitors", "monitor", "监控"] },
  { name: "track", words: ["追踪列表", "followings", "following", "track", "追踪"] },
  { name: "test", words: ["测试推送一下", "测试推送", "test push", "testpush", "test", "测试"] },
  { name: "resume", words: ["解除静默", "取消静默", "resume", "恢复"] },
  { name: "status", words: ["status", "状态"] },
  { name: "help", words: ["帮助一下", "help", "帮助", "h", "?", "？"] },
  { name: "history", words: ["推送历史", "历史记录", "history"] },
  { name: "channels", words: ["渠道列表", "channels"] },
  { name: "report_settings", words: ["报告设置", "摘要设置", "report settings"] },
  { name: "schedule_list", words: ["定时列表", "定时推送列表", "schedules"] },
]

const MUTE_WORDS = ["静默", "mute"]
const CHANNEL_SCOPE_WORDS = [
  "此通道",
  "本通道",
  "这个通道",
  "当前通道",
  "此渠道",
  "本渠道",
  "这个渠道",
  "当前渠道",
  "此机器人",
  "本机器人",
]

const CN_DIGITS: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100 }
const NUMBER_TOKEN = "(?:\\d+(?:\\.\\d+)?|[零一二两三四五六七八九十百]+)"

function normalize(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^[!/／]+/, "")
    .replace(/@[a-z0-9_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export function parseNumberToken(raw: string): number | null {
  const token = raw.trim()
  if (!token) return null
  if (/^\d+(?:\.\d+)?$/.test(token)) return Number(token)
  if (token === "半") return 0.5
  let total = 0
  let digit: number | null = null
  for (const ch of token) {
    if (CN_DIGITS[ch] !== undefined) {
      digit = CN_DIGITS[ch]
      continue
    }
    const unit = CN_UNITS[ch]
    if (unit === undefined) return null
    total += (digit ?? 1) * unit
    digit = null
  }
  if (digit === null) return total > 0 ? total : null
  return total + digit
}

function parseScope(text: string): CommandScope {
  return CHANNEL_SCOPE_WORDS.some((word) => text.includes(word)) ? "channel" : "global"
}

function capMinutes(minutes: number): number | null {
  if (!Number.isFinite(minutes)) return null
  const rounded = Math.round(minutes)
  return rounded >= 1 ? Math.min(rounded, MAX_MUTE_MINUTES) : null
}

function stripScopeWords(text: string): string {
  let rest = text
  for (const word of CHANNEL_SCOPE_WORDS) rest = rest.split(word).join(" ")
  return rest.replace(/\s+/g, " ").trim()
}

export function parseMuteMinutes(text: string): number | null {
  const lower = normalize(text)
  if (!MUTE_WORDS.some((w) => aliasMatches(lower, w))) return null
  const duration = stripScopeWords(lower)

  const hourAndHalf = duration.match(
    new RegExp(`(${NUMBER_TOKEN})\\s*(?:个)?\\s*半\\s*(?:小时|钟头|hour|hours)`),
  )
  if (hourAndHalf) {
    const base = parseNumberToken(hourAndHalf[1])
    return base === null ? null : capMinutes((base + 0.5) * 60)
  }

  const halfHour = duration.match(/半\s*(?:个)?\s*(?:小时|钟头|hour|hours)/)
  if (halfHour) return 30

  const halfDay = duration.match(/半\s*(?:个)?\s*(?:天|日|day|days)/)
  if (halfDay) return capMinutes(720)

  const dayMatch = duration.match(new RegExp(`(${NUMBER_TOKEN})\\s*(天|日|day|days)`))
  if (dayMatch) {
    const value = parseNumberToken(dayMatch[1])
    return value === null ? null : capMinutes(value * 1440)
  }

  const hourMatch = duration.match(
    new RegExp(`(${NUMBER_TOKEN})\\s*(小时|钟头|点钟|hour|hours|hr|hrs|h)`),
  )
  if (hourMatch) {
    const value = parseNumberToken(hourMatch[1])
    return value === null ? null : capMinutes(value * 60)
  }

  const minuteMatch = duration.match(
    new RegExp(`(${NUMBER_TOKEN})\\s*(分钟|分|min|mins|minute|minutes|m)`),
  )
  if (minuteMatch) {
    const value = parseNumberToken(minuteMatch[1])
    return value === null ? null : capMinutes(value)
  }

  const bareMatch = duration.match(new RegExp(`(${NUMBER_TOKEN})\\s*$`))
  if (bareMatch) {
    const value = parseNumberToken(bareMatch[1])
    return value === null ? null : capMinutes(value)
  }
  return null
}

function aliasMatches(text: string, word: string): boolean {
  if (text === word) return true
  if (!text.startsWith(word)) return false
  const rest = text.charAt(word.length)
  if (!rest) return true
  if (/\s/.test(rest)) return true
  const tail = word.charAt(word.length - 1)
  return /[\u4e00-\u9fff]/.test(tail) && !/[A-Za-z]/.test(rest)
}

export function matchCommandName(text: string): CommandName | null {
  for (const entry of COMMAND_ALIASES) {
    for (const word of entry.words) {
      if (aliasMatches(text, word)) return entry.name
    }
  }
  return null
}

const TEST_ARG_BLOCK_WORDS = new Set(["推送", "一下", "push", "消息", "通知", "一下子"])

function extractTestChannelArg(text: string): string | undefined {
  for (const word of COMMAND_ALIASES.find((entry) => entry.name === "test")?.words ?? []) {
    if (!aliasMatches(text, word)) continue
    if (word !== "test" && word !== "测试") return undefined
    const rest = text.slice(word.length).replace(/^[\s:：，,]+/, "").trim()
    if (!rest || TEST_ARG_BLOCK_WORDS.has(rest)) return undefined
    return rest
  }
  return undefined
}

export function parseCommand(raw: string): ParsedCommand | null {
  const text = normalize(raw)
  if (!text) return null

  if (MUTE_WORDS.some((w) => aliasMatches(text, w))) {
    const command: ParsedCommand = { name: "mute", minutes: parseMuteMinutes(text) ?? undefined }
    if (parseScope(text) === "channel") command.scope = "channel"
    return command
  }

  const name = matchCommandName(text)
  if (!name) return null
  const command: ParsedCommand = { name }
  if (name === "resume" && parseScope(text) === "channel") command.scope = "channel"
  if (name === "test") {
    const channelName = extractTestChannelArg(text)
    if (channelName) command.channelName = channelName
  }
  return command
}

export function commandDisplayName(name: CommandName): string {
  const map: Record<CommandName, string> = {
    help: "帮助",
    status: "状态",
    monitor: "监控",
    track: "追踪",
    confirm: "最近",
    mute: "静默",
    resume: "恢复",
    test: "测试",
    push: "推送",
    history: "推送历史",
    channels: "渠道列表",
    report_settings: "报告设置",
    monitor_create: "新建监控",
    monitor_update: "修改监控",
    monitor_delete: "删除监控",
    heartbeat_create: "新建心跳",
    heartbeat_update: "修改心跳",
    heartbeat_delete: "删除心跳",
    following_create: "新建追踪",
    following_update: "修改追踪",
    following_delete: "删除追踪",
    schedule_list: "定时列表",
    schedule_create: "新建定时推送",
    schedule_cancel: "取消定时推送",
    schedule_delete: "删除定时推送",
    channel_enable: "启用渠道",
    channel_disable: "停用渠道",
  }
  return map[name]
}

export function commandLang(languageCode?: string | null): CommandLang {
  return String(languageCode ?? "").trim().toLowerCase().startsWith("zh") ? "zh" : "en"
}

const PENDING_CONFIRM_WORDS = new Set(["确认", "确定", "确认执行", "执行", "yes", "y", "ok", "好", "行"])
const PENDING_CANCEL_WORDS = new Set(["取消", "算了", "不用", "cancel", "no", "n"])

export function isPendingConfirmText(raw: string): boolean {
  const text = normalize(raw)
  if (!text) return false
  if (PENDING_CONFIRM_WORDS.has(text)) return true
  return /^(确认|确定)(删除|停用|取消|执行)?$/.test(text)
}

export function isPendingCancelText(raw: string): boolean {
  return PENDING_CANCEL_WORDS.has(normalize(raw))
}

const HELP_LINES: Record<CommandLang, string[]> = {
  en: [
    "OnPush commands",
    "/status - monitors and trackers overview",
    "/monitors - monitor list and status",
    "/following - trackers and latest updates",
    "/recent - latest alerts, acknowledge the newest",
    "/ack - same as /recent",
    "/test - send a test push to this channel",
    "/mute 30 - mute 30 minutes, /mute 2h also works",
    "/resume - end mute early",
    "/bind <code> - bind with a one-time code",
    "/help - this list",
  ],
  zh: [
    "OnPush 指令",
    "/status - 监控与追踪概览",
    "/monitors - 监控列表与状态",
    "/following - 追踪列表与最新更新",
    "/recent - 最近告警，确认最新一条",
    "/ack - 同 /recent",
    "/test - 向本通道发送测试推送",
    "/mute 30 - 静默 30 分钟，/mute 2h 也可以",
    "/resume - 提前解除静默",
    "/bind <绑定码> - 使用一次性绑定码绑定",
    "/help - 本列表",
    "中文别名同样可用：状态 监控 追踪 最近 确认 测试 静默 恢复 绑定 帮助 推送历史 渠道列表 报告设置 定时列表",
    "静默示例：静默 30 分钟、静默此通道十分钟",
  ],
}

export function helpText(lang: CommandLang = "en"): string {
  return HELP_LINES[lang].join("\n")
}
