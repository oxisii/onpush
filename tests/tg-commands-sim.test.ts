import { describe, expect, it } from "vitest"
import { handleTelegramUpdate, type TelegramUpdate } from "@/lib/telegram/inbound"
import { authorizeTelegramUpdate, TELEGRAM_SECRET_HEADER, generateWebhookSecret } from "@/lib/telegram/webhook"
import { classifyCommandWithAi, type AiLike } from "@/lib/commands/ai"
import { processInboundText } from "@/lib/commands/engine"
import { helpText } from "@/lib/commands/parser"
import { getChannelMutes, isChannelMuted, isGlobalMuted } from "@/lib/commands/store"
import type { PushDb } from "@/lib/push"

const NOW = new Date("2026-12-12T13:08:00.000Z")

function settingsDbStub(rows: Record<string, string>, data: Record<string, any[]> = {}) {
  const extractKey = (where: any): string => {
    const param = (where?.queryChunks ?? []).find((c: any) => c?.constructor?.name === "Param")
    return param?.value ?? ""
  }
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
      users: { findFirst: async () => ({ id: "u1" }) },
      monitors: { findMany: async () => data.monitors ?? [] },
      followings: { findMany: async () => data.followings ?? [] },
      channels: { findMany: async () => data.channels ?? [], findFirst: async () => undefined },
      channelKeyBindings: { findFirst: async () => undefined, findMany: async () => [] },
      mcpKeys: { findFirst: async () => undefined, findMany: async () => [] },
      incidents: { findMany: async () => data.incidents ?? [] },
    },
    insert: () => ({
      values: (v: any) => ({
        onConflictDoUpdate: async ({ set }: any) => {
          rows[v.key] = set.value
        },
      }),
    }),
    delete: () => ({
      where: async (where: any) => {
        delete rows[extractKey(where)]
      },
    }),
  } as unknown as PushDb
}

function telegramChannel(secret: string) {
  return {
    id: "tg-sim",
    name: "TG 模拟机器人",
    type: "telegram",
    status: "active",
    botToken: "424242:sim-token",
    chatId: "880011",
    secret,
    userId: "u1",
  } as any
}

function chatStub() {
  const sent: Array<{ chatId: string; text: string }> = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input)
    const body = JSON.parse(String(init?.body ?? "{}"))
    if (url.includes("/sendMessage")) {
      sent.push({ chatId: String(body.chat_id), text: String(body.text ?? "") })
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), {
      status: 200,
    })
  }) as typeof fetch
  return {
    sent,
    restore: () => {
      globalThis.fetch = original
    },
  }
}

function update(text: string, chatId = 880011): TelegramUpdate {
  return {
    update_id: 1,
    message: { message_id: 1, text, chat: { id: chatId, type: "private" }, from: { id: chatId } },
  }
}

describe("本地模拟：Telegram webhook 入站", () => {
  it("secret 头不匹配的请求被拒绝，匹配的放行", async () => {
    const secret = generateWebhookSecret()
    const channel = telegramChannel(secret)
    const headers = new Headers({ [TELEGRAM_SECRET_HEADER]: "forged" })
    expect(authorizeTelegramUpdate(channel, headers.get(TELEGRAM_SECRET_HEADER))).toBe(false)
    expect(authorizeTelegramUpdate(channel, secret)).toBe(true)

    const chat = chatStub()
    try {
      const db = settingsDbStub({})
      const rejected = await handleTelegramUpdate(db, {} as CloudflareEnv, channel, update("帮助"), NOW)
      expect(rejected?.handled).toBe(true)
      expect(chat.sent.length).toBeGreaterThan(0)
    } finally {
      chat.restore()
    }
  })

  it("一段对话：状态、最近、静默此通道、恢复此通道、未识别", async () => {
    const chat = chatStub()
    try {
      const rows: Record<string, string> = { ai_command_enabled: "0" }
      const db = settingsDbStub(rows, {
        monitors: [{ id: "m1", name: "蓝点网", status: "up", isActive: true, lastCheckAt: NOW.toISOString() }],
        incidents: [
          { id: "i1", monitorId: "m1", startedAt: "2026-12-12T12:00:00.000Z", status: "open" },
        ],
      })
      const channel = telegramChannel(generateWebhookSecret())

      const status = await handleTelegramUpdate(db, {} as CloudflareEnv, channel, update("/status"), NOW)
      expect(status?.handled && status.command).toBe("status")
      expect(chat.sent[0].text).toContain("监控 1 正常")

      chat.sent.length = 0
      const recent = await handleTelegramUpdate(db, {} as CloudflareEnv, channel, update("最近"), NOW)
      expect(recent?.handled && recent.command).toBe("confirm")
      expect(chat.sent[0].text).toContain("已确认最近一条：蓝点网")

      chat.sent.length = 0
      const muted = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        channel,
        update("静默此通道十分钟"),
        NOW,
      )
      expect(muted?.handled && muted.command).toBe("mute")
      expect(chat.sent[0].text).toContain("已静默本通道 10 分钟")
      expect(await isChannelMuted(db, channel.id, NOW.getTime())).toBe(true)
      expect(await isGlobalMuted(db, NOW.getTime())).toBe(false)

      chat.sent.length = 0
      const resumed = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        channel,
        update("恢复此通道"),
        NOW,
      )
      expect(resumed?.handled && resumed.command).toBe("resume")
      expect(chat.sent[0].text).toContain("已恢复本通道推送")
      expect(await getChannelMutes(db)).toEqual({})

      chat.sent.length = 0
      const unknown = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        channel,
        update("今天有点热"),
        NOW,
      )
      expect(unknown && unknown.handled && unknown.command).toBeNull()
      expect(chat.sent).toHaveLength(2)
      expect(chat.sent[1].text).toBe(helpText())
    } finally {
      chat.restore()
    }
  })

  it("AI 把口语指代映射到具体监控，静默这个通道", async () => {
    const chat = chatStub()
    try {
      const db = settingsDbStub({}, {
        monitors: [{ id: "m1", name: "蓝点网", status: "down", isActive: true }],
        followings: [{ id: "f1", name: "阮一峰周刊", userId: "u1", status: "active" }],
        channels: [{ id: "tg-sim", name: "TG 模拟机器人", userId: "u1", type: "telegram" }],
      })
      const channel = telegramChannel(generateWebhookSecret())
      const prompts: string[] = []
      const ai: AiLike = {
        run: async (_model: string, input: any) => {
          prompts.push(String(input.messages[0].content))
          return { response: '{"command":"mute","minutes":30,"scope":"channel","confidence":0.91}' }
        },
      }
      const outcome = await handleTelegramUpdate(
        db,
        { AI: ai } as unknown as CloudflareEnv,
        channel,
        update("把蓝点网那个先别推了，这个通道静一会儿"),
        NOW,
      )
      expect(outcome?.handled && outcome.command).toBe("mute(ai)")
      expect(prompts[0]).toContain("蓝点网：故障")
      expect(prompts[0]).toContain("阮一峰周刊")
      expect(prompts[0]).toContain("TG 模拟机器人")
      expect(chat.sent[0].text).toContain("已静默本通道 30 分钟")
    } finally {
      chat.restore()
    }
  })

  it("群聊成员不共享所有者，只有绑定的私聊有所有者指令", async () => {
    const chat = chatStub()
    try {
      const db = settingsDbStub({ ai_command_enabled: "0" })
      const channel = telegramChannel(generateWebhookSecret())
      const groupMember = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        channel,
        { message: { text: "/mute@onpush_bot 20", chat: { id: 880011, type: "group" }, from: { id: 424242 } } },
        NOW,
      )
      expect(groupMember).toEqual({ handled: false, reason: "not_bound" })
      expect(chat.sent).toHaveLength(0)

      const owner = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        channel,
        { message: { text: "/mute@onpush_bot 20", chat: { id: 880011, type: "private" }, from: { id: 880011 } } },
        NOW,
      )
      expect(owner?.handled && owner.command).toBe("mute")
      expect(chat.sent[0].text).toContain("已全局静默 20 分钟")

      chat.sent.length = 0
      const stranger = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        channel,
        { message: { text: "帮助", chat: { id: 111222, type: "group" }, from: { id: 424243 } } },
        NOW,
      )
      expect(stranger?.handled).toBe(false)
      expect(chat.sent).toHaveLength(0)
    } finally {
      chat.restore()
    }
  })

  it("自定义提示词与模型名进入识别调用", async () => {
    const rows: Record<string, string> = {
      ai_command_prompt: "我说蓝点网指的是监控里的蓝点网可用性",
      ai_command_model: "@cf/meta/llama-3.1-8b-instruct",
    }
    const db = settingsDbStub(rows)
    const seen: Array<{ model: string; system: string }> = []
    const ai: AiLike = {
      run: async (model: string, input: any) => {
        seen.push({ model, system: String(input.messages[0].content) })
        return { response: '{"command":"status","confidence":0.9}' }
      },
    }
    const result = await classifyCommandWithAi(ai, "蓝点网还行吗", {
      now: NOW,
      context: {
        channelName: "TG 模拟机器人",
        monitors: [{ name: "蓝点网", status: "正常" }],
        followings: [],
        channels: [],
        heartbeats: [],
        endpoints: [],
        schedules: [],
        now: NOW,
        timeZone: "Asia/Singapore",
        muteUntil: null,
      },
      customPrompt: rows.ai_command_prompt,
      model: rows.ai_command_model,
    })
    expect(result.kind).toBe("command")
    expect(seen[0].model).toBe("@cf/meta/llama-3.1-8b-instruct")
    expect(seen[0].system).toContain("蓝点网：正常")
    expect(seen[0].system).toContain("我说蓝点网指的是监控里的蓝点网可用性")
  })

  it("全局静默与渠道静默互不影响", async () => {
    const db = settingsDbStub({})
    const channel = telegramChannel(generateWebhookSecret())
    const chat = chatStub()
    try {
      await processInboundText({
        db,
        env: {} as CloudflareEnv,
        channel: { id: channel.id, name: channel.name, type: channel.type },
        userId: "u1",
        senderId: "880011",
        boundRecipientId: "880011",
        text: "静默 60 分钟",
        reply: async () => {},
        now: NOW,
      })
      expect(await isGlobalMuted(db, NOW.getTime())).toBe(true)
      expect(await isChannelMuted(db, channel.id, NOW.getTime())).toBe(false)

      await processInboundText({
        db,
        env: {} as CloudflareEnv,
        channel: { id: channel.id, name: channel.name, type: channel.type },
        userId: "u1",
        senderId: "880011",
        boundRecipientId: "880011",
        text: "恢复此通道",
        reply: async () => {},
        now: NOW,
      })
      expect(await isGlobalMuted(db, NOW.getTime())).toBe(true)
    } finally {
      chat.restore()
    }
  })
})
