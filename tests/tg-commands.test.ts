import { describe, expect, it } from "vitest"
import {
  commandDisplayName,
  helpText,
  parseCommand,
  parseMuteMinutes,
  parseNumberToken,
} from "@/lib/commands/parser"
import {
  buildSystemPrompt,
  collectAiCommandContext,
  emptyAiCommandContext,
} from "@/lib/commands/context"
import { classifyCommandWithAi, probeAiModel, type AiLike } from "@/lib/commands/ai"
import {
  AI_COMMAND_DEFAULT_MODEL,
  getAiCommandModel,
  isValidAiModelName,
  MAX_AI_MODEL_NAME,
  setAiCommandModel,
} from "@/lib/commands/model"
import {
  channelMuteActiveAt,
  clearChannelMute,
  getAiCommandPrompt,
  getChannelMutes,
  isChannelMuted,
  isGlobalMuted,
  MAX_AI_CUSTOM_PROMPT,
  setAiCommandPrompt,
  setChannelMuteUntil,
  takeExpiredChannelMutes,
  validateAiCustomPrompt,
} from "@/lib/commands/store"
import { processInboundText } from "@/lib/commands/engine"
import { executeCommand, unknownCommandText } from "@/lib/commands/execute"
import { mcpBindCodes as mcpBindCodesTable } from "@/lib/db/schema/mcp-bind-codes"
import { hashMcpKey } from "@/lib/mcp/keys"
import {
  authorizeTelegramUpdate,
  enableTelegramWebhook,
  generateWebhookSecret,
  isValidSecretFormat,
  requestOrigin,
  telegramWebhookUrl,
  verifyWebhookSecret,
} from "@/lib/telegram/webhook"
import { extractTelegramText, handleTelegramUpdate, type TelegramUpdate } from "@/lib/telegram/inbound"
import {
  MAX_MENU_ACCESS_CHATS,
  MENU_ACCESS_KEY,
  TELEGRAM_COMMAND_MENU,
  UNBOUND_TELEGRAM_MENU,
  syncTelegramChatMenu,
  telegramMenuFor,
} from "@/lib/telegram/menu"

interface StubData {
  monitors?: any[]
  followings?: any[]
  channels?: any[]
  incidents?: any[]
  binding?: any
  key?: any
  bindCodes?: any[]
}

function settingsDbStub(rows: Record<string, string>, data: StubData = {}) {
  const extractKey = (where: any): string => {
    const param = (where?.queryChunks ?? []).find((c: any) => c?.constructor?.name === "Param")
    return param?.value ?? ""
  }
  const collectParams = (node: any, out: any[] = []): any[] => {
    if (node == null) return out
    if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
      out.push(node)
      return out
    }
    if (Array.isArray(node)) {
      for (const item of node) collectParams(item, out)
      return out
    }
    if (node.constructor?.name === "Param") {
      out.push(node.value)
      return out
    }
    if (Array.isArray(node.value)) return out
    const chunks = node.queryChunks
    if (Array.isArray(chunks)) {
      for (const chunk of chunks) collectParams(chunk, out)
    }
    return out
  }
  const collectSqlText = (node: any): string => {
    if (node == null) return ""
    if (typeof node === "string") return node
    if (typeof node !== "object") return "?"
    if (node.constructor?.name === "Param") return "?"
    if (Array.isArray(node.value)) return node.value.join("")
    if (node.queryChunks) return node.queryChunks.map(collectSqlText).join("")
    return ""
  }
  const bindCodes: any[] = data.bindCodes ?? []
  return {
    query: {
      appSettings: {
        findFirst: async ({ where }: any) => {
          const key = extractKey(where)
          if (key === "owner_user_id" && rows[key] === undefined) {
            return { key, value: "u1" }
          }
          return rows[key] !== undefined ? { key, value: rows[key] } : undefined
        },
      },
      monitors: { findMany: async () => data.monitors ?? [] },
      followings: { findMany: async () => data.followings ?? [] },
      channels: {
        findMany: async () => data.channels ?? [],
        findFirst: async () => (data.channels ?? [])[0],
      },
      channelKeyBindings: { findFirst: async () => data.binding, findMany: async () => [] },
      mcpKeys: { findFirst: async () => data.key, findMany: async () => [] },
      incidents: { findMany: async () => data.incidents ?? [] },
    },
    all: async (query: any) => {
      const sqlText = collectSqlText(query)
      const params = collectParams(query)
      const key = String(params[0])
      if (sqlText.includes("'$.d'")) {
        const now = Number(params[1])
        const windowStart = Number(params[3])
        const max = Number(params[4])
        let cur: any = null
        try {
          cur = rows[key] !== undefined ? JSON.parse(rows[key]) : null
        } catch {
          cur = null
        }
        if (!cur || typeof cur.s !== "number" || cur.s <= windowStart) {
          rows[key] = JSON.stringify({ s: now, c: 1 })
          return [{ d: 0 }]
        }
        if (cur.c < max) {
          rows[key] = JSON.stringify({ s: cur.s, c: cur.c + 1 })
          return [{ d: 0 }]
        }
        rows[key] = JSON.stringify({ ...cur, d: 1 })
        return [{ d: 1 }]
      }
      const bucket = Number(params[1])
      const now = Number(params[3])
      const max = Number(params[5])
      const lockUntil = Number(params[6])
      let cur: any = null
      try {
        cur = rows[key] !== undefined ? JSON.parse(rows[key]) : null
      } catch {
        cur = null
      }
      let next: { s: number; c: number; l: number }
      if (!cur || typeof cur.s !== "number") next = { s: bucket, c: 1, l: 0 }
      else if (cur.l > now) next = { s: cur.s, c: cur.c, l: cur.l }
      else if (cur.s === bucket) {
        const c = cur.c + 1
        next = { s: cur.s, c, l: c >= max ? lockUntil : cur.l }
      } else next = { s: bucket, c: 1, l: 0 }
      rows[key] = JSON.stringify(next)
      return [{ c: next.c, l: next.l }]
    },
    insert: (table: any) => ({
      values: (v: any) => {
        const builder: any = {
          then: (resolve: any, reject: any) => {
            try {
              if (table === mcpBindCodesTable) bindCodes.push(v)
              resolve()
            } catch (error) {
              reject(error)
            }
          },
          onConflictDoNothing: () => builder,
          onConflictDoUpdate: async ({ set }: any) => {
            rows[v.key] = set.value
          },
        }
        return builder
      },
    }),
    update: () => ({
      set: (v: any) => ({
        where: (where: any) => {
          const run = async () => {
            const [codeHash, expiresAt] = collectParams(where)
            const matched = bindCodes.filter(
              (c) => c.codeHash === codeHash && !c.usedAt && c.expiresAt > expiresAt,
            )
            for (const row of matched) Object.assign(row, v)
            return matched.map((row) => ({ ...row }))
          }
          return {
            returning: async () => run(),
            then: (resolve: any, reject: any) =>
              run().then((list) => resolve(list.length > 0 ? list : undefined), reject),
          }
        },
      }),
    }),
    delete: (table: any) => ({
      where: async (where: any) => {
        if (table === mcpBindCodesTable) {
          const threshold = collectParams(where)[0]
          for (let i = bindCodes.length - 1; i >= 0; i--) {
            if (bindCodes[i].expiresAt <= threshold) bindCodes.splice(i, 1)
          }
          return
        }
        delete rows[extractKey(where)]
      },
    }),
  } as any
}

const NOW = new Date("2026-12-12T13:08:00.000Z")

function telegramChannel(overrides: Record<string, unknown> = {}) {
  return {
    id: "tg1",
    name: "TG 机器人",
    type: "telegram",
    status: "active",
    botToken: "123:abc",
    chatId: "555",
    userId: "u1",
    ...overrides,
  } as any
}

function stubFetch(calls: Array<{ url: string; body: any }>) {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input)
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
    const result = url.includes("getWebhookInfo")
      ? { url: "https://onpush.example.com/api/telegram/webhook/ch1", pending_update_count: 2 }
      : url.includes("setWebhook") ||
          url.includes("setMyCommands") ||
          url.includes("deleteMyCommands") ||
          url.includes("sendMessage")
        ? true
        : {}
    return new Response(JSON.stringify({ ok: true, result }), { status: 200 })
  }) as typeof fetch
  return () => {
    globalThis.fetch = original
  }
}

describe("中文数字时长与渠道级静默解析", () => {
  it("中文数字换算", () => {
    expect(parseNumberToken("十")).toBe(10)
    expect(parseNumberToken("十五")).toBe(15)
    expect(parseNumberToken("二十三")).toBe(23)
    expect(parseNumberToken("两")).toBe(2)
    expect(parseNumberToken("一百二十")).toBe(120)
    expect(parseNumberToken("半")).toBe(0.5)
    expect(parseNumberToken("abc")).toBeNull()
  })

  it("十分钟、半小时、两小时等口语时长", () => {
    expect(parseMuteMinutes("静默十分钟")).toBe(10)
    expect(parseMuteMinutes("静默 十分钟")).toBe(10)
    expect(parseMuteMinutes("静默十五分钟")).toBe(15)
    expect(parseMuteMinutes("静默三十分钟")).toBe(30)
    expect(parseMuteMinutes("静默半小时")).toBe(30)
    expect(parseMuteMinutes("静默半个小时")).toBe(30)
    expect(parseMuteMinutes("静默两小时")).toBe(120)
    expect(parseMuteMinutes("静默一个半小时")).toBe(90)
    expect(parseMuteMinutes("静默半天")).toBe(720)
    expect(parseMuteMinutes("静默 1.5 小时")).toBe(90)
  })

  it("静默此通道只静默当前渠道并带时长", () => {
    expect(parseCommand("静默此通道十分钟")).toEqual({
      name: "mute",
      minutes: 10,
      scope: "channel",
    })
    expect(parseCommand("静默本渠道半小时")).toEqual({
      name: "mute",
      minutes: 30,
      scope: "channel",
    })
    expect(parseCommand("静默 30 分钟")).toEqual({ name: "mute", minutes: 30 })
    expect(parseCommand("静默此通道")?.scope).toBe("channel")
    expect(parseCommand("静默此通道")?.minutes).toBeUndefined()
    expect(parseCommand("恢复此通道")).toEqual({ name: "resume", scope: "channel" })
    expect(parseCommand("恢复")?.scope).toBeUndefined()
  })

  it("精确指令附带斜杠与 @机器人 也能识别", () => {
    expect(parseCommand("/status")?.name).toBe("status")
    expect(parseCommand("/mute@onpush_bot 20")?.name).toBe("mute")
    expect(parseCommand("/mute@onpush_bot 20")?.minutes).toBe(20)
    expect(parseCommand("/ack")?.name).toBe("confirm")
    expect(parseCommand("/monitors")?.name).toBe("monitor")
    expect(parseCommand("/following")?.name).toBe("track")
    expect(parseCommand("/resume")?.name).toBe("resume")
  })
})

describe("最近指令改名", () => {
  it("最近与确认是同一指令，展示名为最近", () => {
    expect(parseCommand("最近")).toEqual({ name: "confirm" })
    expect(parseCommand("最近告警")).toEqual({ name: "confirm" })
    expect(parseCommand("确认")).toEqual({ name: "confirm" })
    expect(commandDisplayName("confirm")).toBe("最近")
    expect(helpText()).toContain("/recent - latest alerts, acknowledge the newest")
    expect(helpText().endsWith("。")).toBe(false)
  })

  it("最近列出最近告警并确认最近未确认一条", async () => {
    const rows: Record<string, string> = {}
    const db = settingsDbStub(rows, {
      monitors: [
        { id: "m1", name: "蓝点网", isActive: true },
        { id: "m2", name: "博客", isActive: true },
      ],
      incidents: [
        { id: "i1", monitorId: "m1", startedAt: "2026-12-12T12:00:00.000Z", status: "open" },
        { id: "i2", monitorId: "m2", startedAt: "2026-12-11T12:00:00.000Z", status: "resolved" },
      ],
    })
    const result = await executeCommand(db, { name: "confirm" }, { userId: "u1", now: NOW })
    expect(result.text).toContain("最近告警：")
    expect(result.text).toContain("蓝点网")
    expect(result.text).toContain("故障中未确认")
    expect(result.text).toContain("已确认最近一条：蓝点网")
    const confirmed = JSON.parse(rows.command_confirmed_incidents || "{}")
    expect(confirmed.i1).toBeTruthy()
    expect(confirmed.i2).toBeUndefined()
  })

  it("最近告警都确认过时不再重复确认", async () => {
    const rows: Record<string, string> = {
      command_confirmed_incidents: JSON.stringify({ i1: "2026-12-12T12:30:00.000Z" }),
    }
    const db = settingsDbStub(rows, {
      monitors: [{ id: "m1", name: "蓝点网", isActive: true }],
      incidents: [
        { id: "i1", monitorId: "m1", startedAt: "2026-12-12T12:00:00.000Z", status: "open" },
      ],
    })
    const result = await executeCommand(db, { name: "confirm" }, { userId: "u1", now: NOW })
    expect(result.text).toContain("最近告警都已确认")
  })
})

describe("AI 系统上下文与自定义提示词", () => {
  it("上下文拼装带上监控、追踪、渠道、时间与静默状态", async () => {
    const rows: Record<string, string> = {
      command_mute_until: new Date(NOW.getTime() + 3600_000).toISOString(),
    }
    const db = settingsDbStub(rows, {
      monitors: [
        { id: "m1", name: "蓝点网", status: "up", isActive: true },
        { id: "m2", name: "博客", status: "down", isActive: true },
      ],
      followings: [{ id: "f1", name: "阮一峰周刊", userId: "u1", status: "active" }],
      channels: [{ id: "tg1", name: "TG 机器人", userId: "u1", type: "telegram" }],
    })
    const context = await collectAiCommandContext(db, {
      channel: { name: "TG 机器人" },
      userId: "u1",
      now: NOW,
      includeMonitors: true,
    })
    expect(context.timeZone).toBe("Asia/Singapore")
    expect(context.monitors).toEqual([
      { name: "蓝点网", status: "正常" },
      { name: "博客", status: "故障" },
    ])

    const prompt = buildSystemPrompt(context)
    expect(prompt).toContain("蓝点网：正常")
    expect(prompt).toContain("博客：故障")
    expect(prompt).toContain("阮一峰周刊")
    expect(prompt).toContain("TG 机器人")
    expect(prompt).toContain("Asia/Singapore")
    expect(prompt).toContain("全局静默中")
    expect(prompt).toContain("别吵我十分钟")
    expect(prompt).toContain("这个通道先静一会儿")
    expect(prompt).not.toContain("用户自定义说法与偏好")
  })

  it("未静默时上下文写明未静默", () => {
    const prompt = buildSystemPrompt({
      ...emptyAiCommandContext(NOW),
      timeZone: "Asia/Singapore",
    })
    expect(prompt).toContain("全局静默：未静默")
  })

  it("自定义提示词附加在系统提示词之后，留空不附加", () => {
    const context = emptyAiCommandContext(NOW)
    const custom = "我说蓝点网指监控里的蓝点网可用性和微信推送"
    const withCustom = buildSystemPrompt(context, custom)
    expect(withCustom).toContain("用户自定义说法与偏好")
    expect(withCustom).toContain(custom)
    expect(withCustom.indexOf(custom)).toBeGreaterThan(withCustom.indexOf("指令集"))

    expect(buildSystemPrompt(context, "   ")).not.toContain("用户自定义说法与偏好")
    expect(buildSystemPrompt(context)).not.toContain("用户自定义说法与偏好")
  })

  it("超长提示词与非法模型名被拒绝", async () => {
    expect(validateAiCustomPrompt("短一点的说法")).toBeNull()
    const tooLong = "啊".repeat(MAX_AI_CUSTOM_PROMPT + 1)
    expect(validateAiCustomPrompt(tooLong)).toContain("不能超过")
    expect(validateAiCustomPrompt("啊".repeat(MAX_AI_CUSTOM_PROMPT))).toBeNull()

    expect(isValidAiModelName(AI_COMMAND_DEFAULT_MODEL)).toBe(true)
    expect(isValidAiModelName("@cf/meta/llama-3.1-8b-instruct")).toBe(true)
    expect(isValidAiModelName("有中文")).toBe(false)
    expect(isValidAiModelName("x".repeat(MAX_AI_MODEL_NAME + 1))).toBe(false)
    expect(isValidAiModelName("")).toBe(false)

    const db = settingsDbStub({})
    await expect(setAiCommandModel(db, "有中文")).rejects.toThrow()
  })

  it("提示词写入后读出，留空则清空", async () => {
    const db = settingsDbStub({})
    await setAiCommandPrompt(db, "  我的习惯说法  ")
    expect(await getAiCommandPrompt(db)).toBe("我的习惯说法")
    await setAiCommandPrompt(db, "   ")
    expect(await getAiCommandPrompt(db)).toBe("")
  })

  it("自定义模型名存下来后生效，非默认值可读回", async () => {
    const rows: Record<string, string> = {}
    const db = settingsDbStub(rows)
    expect(await getAiCommandModel(db)).toBe(AI_COMMAND_DEFAULT_MODEL)
    await setAiCommandModel(db, "@cf/meta/llama-3.1-8b-instruct")
    expect(await getAiCommandModel(db)).toBe("@cf/meta/llama-3.1-8b-instruct")
    await setAiCommandModel(db, AI_COMMAND_DEFAULT_MODEL)
    expect(await getAiCommandModel(db)).toBe(AI_COMMAND_DEFAULT_MODEL)
    expect(rows.ai_command_model).toBeUndefined()
  })
})

describe("模型回落与试连", () => {
  it("所选模型调用失败回落默认模型重试一次", async () => {
    const calls: string[] = []
    const ai: AiLike = {
      run: async (model: string) => {
        calls.push(model)
        if (model !== AI_COMMAND_DEFAULT_MODEL) throw new Error("no such model")
        return { response: '{"command":"status","confidence":0.92}' }
      },
    }
    const result = await classifyCommandWithAi(ai, "最近咋样", { model: "custom/unknown-model" })
    expect(result).toEqual({ kind: "command", command: { name: "status" } })
    expect(calls).toEqual(["custom/unknown-model", AI_COMMAND_DEFAULT_MODEL])
  })

  it("默认模型也失败才算识别失败", async () => {
    const ai: AiLike = {
      run: async () => {
        throw new Error("ai down")
      },
    }
    const result = await classifyCommandWithAi(ai, "最近咋样")
    expect(result.kind).toBe("error")
  })

  it("试连可用与不可用", async () => {
    const ok: AiLike = { run: async () => ({ response: "ok" }) }
    expect(await probeAiModel(ok, "@cf/meta/llama-3.1-8b-instruct")).toBe(true)
    const broken: AiLike = {
      run: async () => {
        throw new Error("no such model")
      },
    }
    expect(await probeAiModel(broken, "@cf/meta/does-not-exist")).toBe(false)
  })

  it("模型输出的渠道级静默映射进指令", async () => {
    const ai: AiLike = {
      run: async () => ({
        response: '{"command":"mute","minutes":30,"scope":"channel","confidence":0.9}',
      }),
    }
    const result = await classifyCommandWithAi(ai, "这个通道先静一会儿")
    expect(result).toEqual({ kind: "command", command: { name: "mute", minutes: 30, scope: "channel" } })
  })
})

describe("渠道级静默存储与到期恢复", () => {
  it("只影响当前渠道，到期自动失效", async () => {
    const rows: Record<string, string> = {}
    const db = settingsDbStub(rows)
    const now = NOW.getTime()
    await setChannelMuteUntil(db, "tg1", now + 10 * 60_000)
    expect(await isChannelMuted(db, "tg1", now)).toBe(true)
    expect(await isChannelMuted(db, "qq1", now)).toBe(false)
    expect(await isGlobalMuted(db, now)).toBe(false)

    const map = await getChannelMutes(db)
    expect(channelMuteActiveAt(map, "tg1", now + 9 * 60_000)).toBe(true)
    expect(channelMuteActiveAt(map, "tg1", now + 11 * 60_000)).toBe(false)

    const expired = await takeExpiredChannelMutes(db, now + 11 * 60_000)
    expect(expired).toEqual(["tg1"])
    expect(await getChannelMutes(db)).toEqual({})
  })

  it("恢复只清当前渠道，不影响其他渠道与全局静默", async () => {
    const db = settingsDbStub({})
    const now = NOW.getTime()
    await setChannelMuteUntil(db, "tg1", now + 60_000)
    await setChannelMuteUntil(db, "qq1", now + 60_000)
    await clearChannelMute(db, "tg1")
    expect(await isChannelMuted(db, "tg1", now)).toBe(false)
    expect(await isChannelMuted(db, "qq1", now)).toBe(true)
  })

  it("静默此通道指令写入渠道静默，恢复指令解除", async () => {
    const db = settingsDbStub({})
    const muted = await executeCommand(
      db,
      { name: "mute", minutes: 10, scope: "channel" },
      { userId: "u1", channelId: "tg1", now: NOW },
    )
    expect(muted.text).toContain("已静默本通道 10 分钟")
    expect(await isChannelMuted(db, "tg1", NOW.getTime())).toBe(true)
    expect(await isGlobalMuted(db, NOW.getTime())).toBe(false)

    const back = await executeCommand(
      db,
      { name: "resume", scope: "channel" },
      { userId: "u1", channelId: "tg1" },
    )
    expect(back.text).toContain("已恢复本通道推送")
    expect(back.flushStash).toBe(false)
    expect(await isChannelMuted(db, "tg1", NOW.getTime())).toBe(false)
  })
})

describe("未识别回复与指令菜单", () => {
  it("自然语言无法识别时回复提示再补一条指令菜单", async () => {
    const db = settingsDbStub({ ai_command_enabled: "0" })
    const replies: string[] = []
    const outcome = await processInboundText({
      db,
      env: {} as CloudflareEnv,
      channel: { id: "tg1", name: "TG 机器人", type: "telegram" },
      userId: "u1",
      senderId: "555",
      boundRecipientId: "555",
      text: "今天天气不错",
      reply: async (text: string) => void replies.push(text),
      now: NOW,
    })
    expect(outcome.handled).toBe(true)
    expect(outcome.handled && outcome.command).toBeNull()
    expect(replies).toHaveLength(2)
    expect(replies[0]).toBe(unknownCommandText())
    expect(replies[1]).toBe(helpText())
    expect(helpText("zh")).toContain("静默此通道十分钟")
  })

  it("精确指令解析不出时长时先问 AI，AI 也识别不了才让补时长", async () => {
    const db = settingsDbStub({})
    const replies: string[] = []
    const ai: AiLike = {
      run: async () => ({ response: "听不懂" }),
    }
    const outcome = await processInboundText({
      db,
      env: { AI: ai } as unknown as CloudflareEnv,
      channel: { id: "tg1", name: "TG 机器人", type: "telegram" },
      userId: "u1",
      senderId: "555",
      boundRecipientId: "555",
      text: "静默一会儿",
      reply: async (text: string) => void replies.push(text),
      now: NOW,
    })
    expect(outcome.handled).toBe(true)
    expect(replies[0]).toContain("请带上时长")
    expect(replies[1]).toBe(helpText())
  })

  it("AI 识别静默此通道时只静默当前渠道", async () => {
    const db = settingsDbStub({})
    const replies: string[] = []
    const ai: AiLike = {
      run: async () => ({
        response: '{"command":"mute","minutes":10,"scope":"channel","confidence":0.93}',
      }),
    }
    const outcome = await processInboundText({
      db,
      env: { AI: ai } as unknown as CloudflareEnv,
      channel: { id: "tg1", name: "TG 机器人", type: "telegram" },
      userId: "u1",
      senderId: "555",
      boundRecipientId: "555",
      text: "这个通道先安静十分钟",
      reply: async (text: string) => void replies.push(text),
      now: NOW,
    })
    expect(outcome.handled && outcome.command).toBe("mute(ai)")
    expect(replies[0]).toContain("已静默本通道 10 分钟")
    expect(await isChannelMuted(db, "tg1", NOW.getTime())).toBe(true)
    expect(await isGlobalMuted(db, NOW.getTime())).toBe(false)
  })
})

describe("Telegram webhook 密钥校验", () => {
  it("生成的密钥格式合法且足够长", () => {
    const secret = generateWebhookSecret()
    expect(secret).toHaveLength(32)
    expect(isValidSecretFormat(secret)).toBe(true)
    expect(generateWebhookSecret()).not.toBe(secret)
  })

  it("伪造密钥被拒绝，正确密钥通过", () => {
    const secret = generateWebhookSecret()
    expect(verifyWebhookSecret(secret, secret)).toBe(true)
    const tampered = (secret[0] === "A" ? "B" : "A") + secret.slice(1)
    expect(verifyWebhookSecret(secret, tampered)).toBe(false)
    expect(verifyWebhookSecret(secret, "")).toBe(false)
    expect(verifyWebhookSecret("", secret)).toBe(false)

    expect(authorizeTelegramUpdate({ secret }, secret)).toBe(true)
    expect(authorizeTelegramUpdate({ secret }, "forged-secret")).toBe(false)
    expect(authorizeTelegramUpdate({ secret }, null)).toBe(false)
    expect(authorizeTelegramUpdate({ secret: "" }, "")).toBe(false)
    expect(authorizeTelegramUpdate({ secret: null }, secret)).toBe(false)
  })

  it("端点地址按渠道区分，域名取自请求头", () => {
    expect(telegramWebhookUrl("https://example.com", "ch1")).toBe(
      "https://example.com/api/telegram/webhook/ch1",
    )
    expect(telegramWebhookUrl("https://example.com/", "ch2")).toBe(
      "https://example.com/api/telegram/webhook/ch2",
    )
    const request = new Request("http://internal.local/api/telegram/webhook/setup", {
      headers: { "x-forwarded-proto": "https", "x-forwarded-host": "onpush.example.com" },
    })
    expect(requestOrigin(request)).toBe("https://onpush.example.com")
  })
})

describe("面板设置 webhook 与指令菜单", () => {
  it("setWebhook 带密钥指向本渠道端点，同一操作注册中文指令菜单", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const result = await enableTelegramWebhook({
        botToken: "123:abc",
        origin: "https://onpush.example.com",
        channelId: "ch1",
        secret: "s3cret-token",
      })
      const setWebhook = calls.find((c) => c.url.endsWith("/setWebhook"))
      const setCommands = calls.find((c) => c.url.endsWith("/setMyCommands"))
      expect(setWebhook).toBeTruthy()
      expect(setCommands).toBeTruthy()
      expect(setWebhook!.body.url).toBe("https://onpush.example.com/api/telegram/webhook/ch1")
      expect(setWebhook!.body.secret_token).toBe("s3cret-token")
      expect(setCommands!.body.commands.map((c: any) => c.command)).toEqual(["bind", "help"])
      expect(setCommands!.body.commands).toEqual(UNBOUND_TELEGRAM_MENU)
      expect(setCommands!.body.scope).toBeUndefined()
      expect(result.url).toBe("https://onpush.example.com/api/telegram/webhook/ch1")
      expect(result.commandsOk).toBe(true)
      expect(result.info?.pending_update_count).toBe(2)
    } finally {
      restore()
    }
  })

  it("指令菜单注册失败不影响 webhook 已设置的结果", async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async (input: any) => {
      const url = String(input)
      if (url.endsWith("/setMyCommands")) {
        return new Response(JSON.stringify({ ok: false, description: "Bad Request: menu too long" }), {
          status: 400,
        })
      }
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 })
    }) as typeof fetch
    try {
      const result = await enableTelegramWebhook({
        botToken: "123:abc",
        origin: "https://onpush.example.com",
        channelId: "ch1",
        secret: "s3cret-token",
      })
      expect(result.commandsOk).toBe(false)
      expect(result.commandsError).toContain("menu too long")
      expect(result.url).toContain("/api/telegram/webhook/ch1")
    } finally {
      globalThis.fetch = original
    }
  })

  it("setWebhook 失败直接报错", async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, description: "Unauthorized" }), {
        status: 401,
      })) as typeof fetch
    try {
      await expect(
        enableTelegramWebhook({
          botToken: "bad:token",
          origin: "https://onpush.example.com",
          channelId: "ch1",
          secret: "s3cret-token",
        }),
      ).rejects.toThrow("Unauthorized")
    } finally {
      globalThis.fetch = original
    }
  })
})

describe("Telegram 入站分发", () => {
  it("解析出 chat 与文本，非文本消息忽略", () => {
    expect(
      extractTelegramText({ message: { text: " 帮助 ", chat: { id: 555 }, from: { id: 555 } } }),
    ).toEqual({ chatId: "555", fromId: "555", chatType: null, languageCode: null, text: "帮助" })
    expect(
      extractTelegramText({
        edited_message: { text: "状态", chat: { id: "-100", type: "group" }, from: { id: 42 } },
      }),
    ).toEqual({
      chatId: "-100",
      fromId: "42",
      chatType: "group",
      languageCode: null,
      text: "状态",
    })
    expect(extractTelegramText({ message: { chat: { id: 555 }, from: { id: 555 } } })).toBeNull()
    expect(extractTelegramText({ message: { text: "帮助", chat: { id: 555 } } })).toBeNull()
    expect(extractTelegramText({ message: { text: "帮助" } })).toBeNull()
    expect(extractTelegramText(null)).toBeNull()
  })

  it("已绑定 chat 的指令回复走 sendMessage", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const db = settingsDbStub({ ai_command_enabled: "0" }, {
        monitors: [{ id: "m1", name: "蓝点网", status: "up", isActive: true, lastCheckAt: NOW.toISOString() }],
        followings: [],
        incidents: [],
      })
      const update: TelegramUpdate = {
        update_id: 1,
        message: { message_id: 9, text: "/status", chat: { id: 555, type: "private" }, from: { id: 555 } },
      }
      const outcome = await handleTelegramUpdate(db, {} as CloudflareEnv, telegramChannel(), update, NOW)
      expect(outcome?.handled).toBe(true)
      expect(outcome && outcome.handled && outcome.command).toBe("status")
      const sent = calls.filter((c) => c.url.includes("/sendMessage"))
      expect(sent).toHaveLength(1)
      expect(sent[0].body.chat_id).toBe("555")
      expect(sent[0].body.text).toContain("监控 1 正常")
    } finally {
      restore()
    }
  })

  it("未绑定 chat 静默忽略，不发任何消息", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const db = settingsDbStub({})
      const update: TelegramUpdate = {
        update_id: 2,
        message: { message_id: 10, text: "帮助", chat: { id: 999 }, from: { id: 999 } },
      }
      const outcome = await handleTelegramUpdate(db, {} as CloudflareEnv, telegramChannel(), update, NOW)
      expect(outcome?.handled).toBe(false)
      expect(calls.filter((c) => c.url.includes("/sendMessage"))).toHaveLength(0)
    } finally {
      restore()
    }
  })

  it("渠道未配置 Chat ID 时同样静默忽略", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const db = settingsDbStub({})
      const update: TelegramUpdate = { message: { text: "帮助", chat: { id: 555 }, from: { id: 555 } } }
      const outcome = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        telegramChannel({ chatId: "" }),
        update,
        NOW,
      )
      expect(outcome?.handled).toBe(false)
      expect(calls).toHaveLength(0)
    } finally {
      restore()
    }
  })

  it("中文指令与未识别菜单都走原 chat 回复两条", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const db = settingsDbStub({ ai_command_enabled: "0" })
      const outcome = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        telegramChannel(),
        { message: { text: "随便聊聊", chat: { id: 555 }, from: { id: 555 } } },
        NOW,
      )
      expect(outcome?.handled).toBe(true)
      const sent = calls.filter((c) => c.url.includes("/sendMessage"))
      expect(sent).toHaveLength(2)
      expect(sent[0].body.text).toBe(unknownCommandText())
      expect(sent[1].body.text).toBe(helpText())
      expect(sent[0].body.chat_id).toBe("555")
    } finally {
      restore()
    }
  })

  it("限频与 Claw 口径一致：同一渠道一分钟内超过 6 条只回提示", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const rows: Record<string, string> = {}
      const db = settingsDbStub(rows)
      const channel = telegramChannel()
      const replies: string[] = []
      for (let i = 0; i < 6; i++) {
        await processInboundText({
          db,
          env: {} as CloudflareEnv,
          channel: { id: channel.id, name: channel.name, type: channel.type },
          userId: "u1",
          senderId: "555",
          boundRecipientId: "555",
          text: "帮助",
          reply: async (text: string) => void replies.push(text),
          now: NOW,
        })
      }
      replies.length = 0
      const limited = await processInboundText({
        db,
        env: {} as CloudflareEnv,
        channel: { id: channel.id, name: channel.name, type: channel.type },
        userId: "u1",
        senderId: "555",
        boundRecipientId: "555",
        text: "帮助",
        reply: async (text: string) => void replies.push(text),
        now: NOW,
      })
      expect(limited.handled).toBe(true)
      expect(replies).toEqual(["指令过于频繁，请稍后再试"])
    } finally {
      restore()
    }
  })
})

describe("测试指令", () => {
  it("测试与 /test 都解析为 test，展示名与帮助文案同步", () => {
    expect(parseCommand("测试")).toEqual({ name: "test" })
    expect(parseCommand(" 测试推送 ")).toEqual({ name: "test" })
    expect(parseCommand("/test")).toEqual({ name: "test" })
    expect(parseCommand("/test@onpush_bot")).toEqual({ name: "test" })
    expect(commandDisplayName("test")).toBe("测试")
    expect(helpText()).toContain("/test - send a test push to this channel")
    expect(helpText().endsWith("。")).toBe(false)
  })

  it("测试指令往当前通道发一条测试推送", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const db = settingsDbStub({}, { channels: [telegramChannel()] })
      const replies: string[] = []
      const outcome = await processInboundText({
        db,
        env: {} as CloudflareEnv,
        channel: { id: "tg1", name: "TG 机器人", type: "telegram" },
        userId: "u1",
        senderId: "555",
        boundRecipientId: "555",
        text: "测试",
        reply: async (text: string) => void replies.push(text),
        now: NOW,
      })
      expect(outcome.handled && outcome.command).toBe("test")
      const sent = calls.filter((c) => c.url.includes("/sendMessage"))
      expect(sent).toHaveLength(1)
      expect(sent[0].body.chat_id).toBe("555")
      expect(sent[0].body.parse_mode).toBe("HTML")
      expect(sent[0].body.text).toContain("OnPush 测试：通知渠道连通性")
      expect(sent[0].body.text).toContain("TG 机器人")
      expect(replies).toEqual(["测试推送已发出"])
    } finally {
      restore()
    }
  })

  it("发不出去时回失败原因，句尾不带句号", async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ ok: false, description: "Forbidden: bot was blocked by the user" }),
        { status: 403 },
      )) as typeof fetch
    try {
      const db = settingsDbStub({}, { channels: [telegramChannel()] })
      const result = await executeCommand(
        db,
        { name: "test" },
        { userId: "u1", channelId: "tg1", now: NOW },
      )
      expect(result.text).toContain("测试推送发送失败")
      expect(result.text).toContain("Telegram 消息推送失败: HTTP 403")
      expect(result.text.endsWith("。")).toBe(false)
      expect(result.flushStash).toBe(false)
    } finally {
      globalThis.fetch = original
    }
  })

  it("拿不到通道时不发，也不往别的通道发", async () => {
    const db = settingsDbStub({})
    const outside = await executeCommand(db, { name: "test" }, { userId: "u1", now: NOW })
    expect(outside.text).toBe("本通道测试需要在渠道里使用")
    const missing = await executeCommand(
      db,
      { name: "test" },
      { userId: "u1", channelId: "tg1", now: NOW },
    )
    expect(missing.text).toBe("没找到本通道，测试推送未发送")
  })
})

describe("指令菜单按密钥档位展示", () => {
  function bindingOf(senderId: string, tier: "push" | "full", keyEnabled = true) {
    return {
      binding: { id: "b1", channelId: "tg1", senderId, mcpKeyId: "k1", createdAt: NOW.toISOString() },
      key: { id: "k1", name: `${tier} 密钥`, tier, enabled: keyEnabled, keyValue: "opm_x", keyHash: null },
    }
  }

  function menusOf(calls: Array<{ url: string; body: any }>, method: string) {
    return calls.filter((c) => c.url.endsWith(`/${method}`))
  }

  it("菜单按使用频率排英文指令，未绑定只有绑定与帮助，推送档少几项", () => {
    expect(TELEGRAM_COMMAND_MENU.map((e) => e.command)).toEqual([
      "status",
      "monitors",
      "following",
      "recent",
      "test",
      "mute",
      "resume",
      "help",
    ])
    expect(TELEGRAM_COMMAND_MENU.every((e) => /^[a-z][a-z0-9_]*$/.test(e.command))).toBe(true)
    expect(TELEGRAM_COMMAND_MENU.every((e) => /^[A-Za-z0-9 ,./]+$/.test(e.description))).toBe(true)
    expect(telegramMenuFor("unbound").map((e) => e.command)).toEqual(["bind", "help"])
    expect(telegramMenuFor("push").map((e) => e.command)).toEqual([
      "test",
      "help",
    ])
    expect(telegramMenuFor("full")).toEqual(TELEGRAM_COMMAND_MENU)
    expect(telegramMenuFor("owner")).toEqual(TELEGRAM_COMMAND_MENU)
    expect(UNBOUND_TELEGRAM_MENU.some((e) => e.command === "mute")).toBe(false)
  })

  it("绑定推送档的会话按 chat scope 换成推送档菜单，同档位不重复注册", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const db = settingsDbStub({}, bindingOf("777", "push"))
      const channel = telegramChannel()
      const update = { message: { text: "状态", chat: { id: 777 }, from: { id: 777 } } }
      const first = await handleTelegramUpdate(db, {} as CloudflareEnv, channel, update, NOW)
      expect(first?.handled).toBe(true)
      const setCommands = menusOf(calls, "setMyCommands")
      expect(setCommands).toHaveLength(1)
      expect(setCommands[0].body.scope).toEqual({ type: "chat", chat_id: "777" })
      expect(setCommands[0].body.commands).toEqual(telegramMenuFor("push"))

      await handleTelegramUpdate(db, {} as CloudflareEnv, channel, update, NOW)
      expect(menusOf(calls, "setMyCommands")).toHaveLength(1)
    } finally {
      restore()
    }
  })

  it("菜单访问状态记在单个设置项里，最多留 100 个会话", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const rows: Record<string, string> = {}
      const db = settingsDbStub(rows)
      const total = MAX_MENU_ACCESS_CHATS + 5
      for (let i = 0; i < total; i++) {
        await syncTelegramChatMenu(db, {
          botToken: "123:abc",
          channelId: "tg1",
          chatId: String(i),
          access: "push",
        })
      }
      const saved = JSON.parse(rows[MENU_ACCESS_KEY])
      expect(Object.keys(saved)).toHaveLength(MAX_MENU_ACCESS_CHATS)
      expect(saved["tg1:0"]).toBeUndefined()
      expect(saved[`tg1:${total - 1}`].access).toBe("push")
      expect(Object.keys(rows)).toEqual([MENU_ACCESS_KEY])
    } finally {
      restore()
    }
  })

  it("绑定全部档的会话给全部菜单", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const db = settingsDbStub({}, bindingOf("777", "full"))
      await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        telegramChannel(),
        { message: { text: "状态", chat: { id: 777 }, from: { id: 777 } } },
        NOW,
      )
      const setCommands = menusOf(calls, "setMyCommands")
      expect(setCommands).toHaveLength(1)
      expect(setCommands[0].body.scope).toEqual({ type: "chat", chat_id: "777" })
      expect(setCommands[0].body.commands).toEqual(TELEGRAM_COMMAND_MENU)
    } finally {
      restore()
    }
  })

  it("渠道接收人本人按所有者给全部菜单", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const db = settingsDbStub({}, { channels: [telegramChannel()] })
      await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        telegramChannel(),
        { message: { text: "帮助", chat: { id: 555 }, from: { id: 555 } } },
        NOW,
      )
      const setCommands = menusOf(calls, "setMyCommands")
      expect(setCommands).toHaveLength(1)
      expect(setCommands[0].body.scope).toEqual({ type: "chat", chat_id: "555" })
      expect(setCommands[0].body.commands).toEqual(TELEGRAM_COMMAND_MENU)
    } finally {
      restore()
    }
  })

  it("未绑定的会话与密钥失效的会话都恢复默认菜单", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const stranger = await handleTelegramUpdate(
        settingsDbStub({}),
        {} as CloudflareEnv,
        telegramChannel(),
        { message: { text: "帮助", chat: { id: 888 }, from: { id: 888 } } },
        NOW,
      )
      expect(stranger).toEqual({ handled: false, reason: "not_bound" })
      const strangerMenu = menusOf(calls, "setMyCommands")
      expect(strangerMenu).toHaveLength(1)
      expect(strangerMenu[0].body.scope).toEqual({ type: "chat", chat_id: "888" })
      expect(strangerMenu[0].body.commands).toEqual(UNBOUND_TELEGRAM_MENU)

      calls.length = 0
      const revoked = await handleTelegramUpdate(
        settingsDbStub({}, bindingOf("777", "full", false)),
        {} as CloudflareEnv,
        telegramChannel(),
        { message: { text: "状态", chat: { id: 777 }, from: { id: 777 } } },
        NOW,
      )
      expect(revoked).toEqual({ handled: false, reason: "not_bound" })
      const revokedMenu = menusOf(calls, "setMyCommands")
      expect(revokedMenu).toHaveLength(1)
      expect(revokedMenu[0].body.scope).toEqual({ type: "chat", chat_id: "777" })
      expect(revokedMenu[0].body.commands).toEqual(UNBOUND_TELEGRAM_MENU)
    } finally {
      restore()
    }
  })

  it("菜单注册失败不影响指令回复", async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async (input: any) => {
      const url = String(input)
      if (url.endsWith("/setMyCommands")) {
        return new Response(JSON.stringify({ ok: false, description: "Bad Request: menu too long" }), {
          status: 400,
        })
      }
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 })
    }) as typeof fetch
    try {
      const db = settingsDbStub({}, { channels: [telegramChannel()] })
      const outcome = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        telegramChannel(),
        { message: { text: "帮助", chat: { id: 555 }, from: { id: 555 } } },
        NOW,
      )
      expect(outcome?.handled).toBe(true)
      expect(outcome?.handled && outcome.reply).toContain("OnPush commands")
    } finally {
      globalThis.fetch = original
    }
  })

  it("绑定成功后立即把该会话换成对应档位菜单", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const fullKey = "opm_fullkey0000000000000000000000000000bb"
      const bindCode = "opb_fullcode0000000000000000000000000bb"
      const rows: Record<string, string> = {}
      const db = settingsDbStub(rows, {
        channels: [telegramChannel()],
        key: { id: "k2", name: "全部密钥", tier: "full", enabled: true, keyValue: fullKey, keyHash: null },
        bindCodes: [
          {
            id: "c1",
            codeHash: await hashMcpKey(bindCode),
            mcpKeyId: "k2",
            expiresAt: "2999-01-01T00:00:00.000Z",
            usedAt: null,
            createdAt: "2026-12-12T00:00:00.000Z",
          },
        ],
      })
      const outcome = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        telegramChannel(),
        { message: { text: `/bind ${bindCode}`, chat: { id: 777 }, from: { id: 777 } } },
        NOW,
      )
      expect(outcome?.handled && outcome.access).toBe("full")
      const setCommands = menusOf(calls, "setMyCommands")
      expect(setCommands).toHaveLength(1)
      expect(setCommands[0].body.scope).toEqual({ type: "chat", chat_id: "777" })
      expect(setCommands[0].body.commands).toEqual(TELEGRAM_COMMAND_MENU)
    } finally {
      restore()
    }
  })
})
