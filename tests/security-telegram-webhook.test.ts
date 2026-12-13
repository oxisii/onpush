import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  db: null as any,
  inserted: [] as any[],
  settings: new Map<string, string>(),
  updatedSecrets: [] as any[],
  channelSecret: null as string | null,
}))

vi.mock("@/lib/db", () => ({
  getDb: () => state.db,
}))

vi.mock("@/lib/channels", () => ({
  CHANNEL_TYPES: { TELEGRAM: "telegram" },
}))

vi.mock("@/lib/api-auth", () => ({
  requireUser: async () => "u1",
}))

vi.mock("@/lib/db/queries", () => ({
  loadRequestChannel: async () => ({
    id: "ch1",
    name: "TG",
    type: "telegram",
    status: "active",
    botToken: "123:abc",
    chatId: "1",
    userId: "u1",
    secret: state.channelSecret,
  }),
}))

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => ({ env: {} }),
}))

vi.mock("@/lib/telegram/webhook", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/telegram/webhook")>()
  return {
    ...actual,
    enableTelegramWebhook: vi.fn(async (params: any) => ({
      url: `https://onpush.example.com/api/telegram/webhook/${params.channelId}`,
      secret: params.secret,
      commands: [],
      commandsOk: true,
      commandsError: null,
      info: null,
    })),
  }
})

vi.mock("@/lib/telegram/inbound", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/telegram/inbound")>()
  return {
    ...actual,
    handleTelegramUpdate: vi.fn(async () => ({ handled: true, command: "help" })),
  }
})

const { authorizeTelegramUpdate, isValidSecretFormat, generateWebhookSecret } = await import(
  "@/lib/telegram/webhook"
)
const { enableTelegramWebhook } = await import("@/lib/telegram/webhook") as any
const { handleTelegramUpdate } = await import("@/lib/telegram/inbound") as any
const telegramRoute = await import("@/app/api/telegram/webhook/[channelId]/route")
const telegramPost = telegramRoute.POST
const setupRoute = await import("@/app/api/telegram/webhook/setup/route")
const setupPost = setupRoute.POST

const STRONG = generateWebhookSecret()

function telegramChannelDb(secret = STRONG) {
  const settings = new Map<string, string>()
  const db = {
    query: {
      channels: {
        findFirst: async () => ({
          id: "ch1",
          name: "TG",
          type: "telegram",
          status: "active",
          secret,
          botToken: "123:abc",
          chatId: "1",
          userId: "u1",
        }),
      },
      appSettings: {
        findFirst: async (opts: any) => {
          const key = (opts?.where?.queryChunks ?? []).find(
            (c: any) => c?.constructor?.name === "Param",
          )?.value
          return settings.has(key) ? { key, value: settings.get(key) } : undefined
        },
      },
    },
    insert: () => ({
      values: (v: any) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            if (settings.has(v.key)) return []
            settings.set(v.key, v.value)
            return [{ key: v.key }]
          },
        }),
      }),
    }),
    update: () => ({
      set: (patch: any) => ({
        where: () => ({
          then: async (resolve: any) => {
            state.updatedSecrets.push(patch.secret)
            resolve(undefined)
          },
        }),
      }),
    }),
  }
  return { db, settings }
}

function webhookRequest(body: unknown, secret = STRONG) {
  return new Request("http://localhost/api/telegram/webhook/ch1", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": secret,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

beforeEach(() => {
  handleTelegramUpdate.mockClear()
  enableTelegramWebhook.mockClear()
  state.updatedSecrets = []
  state.channelSecret = null
})

describe("R11 回调凭据强度", () => {
  it("弱长度 secret 不再是合法格式", () => {
    expect(isValidSecretFormat("short")).toBe(false)
    expect(isValidSecretFormat("a".repeat(31))).toBe(false)
    expect(isValidSecretFormat(STRONG)).toBe(true)
    expect(isValidSecretFormat("a".repeat(256))).toBe(true)
    expect(isValidSecretFormat("a".repeat(257))).toBe(false)
  })

  it("配置了弱 secret 的渠道无法通过回调准入", () => {
    expect(authorizeTelegramUpdate({ secret: "weak" }, "weak")).toBe(false)
    expect(authorizeTelegramUpdate({ secret: STRONG }, STRONG)).toBe(true)
  })
})

describe("R11 回调路由 update 幂等与体积预算", () => {
  it("同一 update_id 重复投递只处理一次", async () => {
    const { db } = telegramChannelDb()
    state.db = db
    const update = { update_id: 4242, message: { text: "/help", chat: { id: 1 }, from: { id: 1 } } }
    const first = await telegramPost(webhookRequest(update), {
      params: Promise.resolve({ channelId: "ch1" }),
    })
    expect(first.status).toBe(200)
    const firstBody = (await first.json()) as any
    expect(firstBody.handled).toBe(true)
    expect(handleTelegramUpdate).toHaveBeenCalledTimes(1)

    const second = await telegramPost(webhookRequest(update), {
      params: Promise.resolve({ channelId: "ch1" }),
    })
    const secondBody = (await second.json()) as any
    expect(secondBody.duplicate).toBe(true)
    expect(handleTelegramUpdate).toHaveBeenCalledTimes(1)
  })

  it("不同 update_id 正常处理", async () => {
    const { db } = telegramChannelDb()
    state.db = db
    await telegramPost(
      webhookRequest({ update_id: 1, message: { text: "/help", chat: { id: 1 }, from: { id: 1 } } }),
      { params: Promise.resolve({ channelId: "ch1" }) },
    )
    await telegramPost(
      webhookRequest({ update_id: 2, message: { text: "/help", chat: { id: 1 }, from: { id: 1 } } }),
      { params: Promise.resolve({ channelId: "ch1" }) },
    )
    expect(handleTelegramUpdate).toHaveBeenCalledTimes(2)
  })

  it("超限请求体返回 413", async () => {
    const { db } = telegramChannelDb()
    state.db = db
    const huge = JSON.stringify({
      update_id: 3,
      message: { text: "x".repeat(300 * 1024), chat: { id: 1 }, from: { id: 1 } },
    })
    const res = await telegramPost(webhookRequest(huge), {
      params: Promise.resolve({ channelId: "ch1" }),
    })
    expect(res.status).toBe(413)
    expect(handleTelegramUpdate).not.toHaveBeenCalled()
  })
})

describe("R11 面板设置轮换弱 secret", () => {
  it("保存的弱 secret 被替换为新生成的强密钥", async () => {
    const { db } = telegramChannelDb("weak")
    state.db = db
    state.channelSecret = "weak"
    const res = await setupPost(
      new Request("http://localhost/api/telegram/webhook/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channelId: "ch1" }),
      }),
    )
    expect(res.status).toBe(200)
    expect(enableTelegramWebhook).toHaveBeenCalledTimes(1)
    const newSecret = enableTelegramWebhook.mock.calls[0][0].secret
    expect(newSecret).toHaveLength(32)
    expect(newSecret).not.toBe("weak")
    expect(state.updatedSecrets).toEqual([newSecret])
  })

  it("强 secret 原样复用不轮换", async () => {
    const { db } = telegramChannelDb(STRONG)
    state.db = db
    state.channelSecret = STRONG
    const res = await setupPost(
      new Request("http://localhost/api/telegram/webhook/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channelId: "ch1" }),
      }),
    )
    expect(res.status).toBe(200)
    expect(enableTelegramWebhook.mock.calls[0][0].secret).toBe(STRONG)
    expect(state.updatedSecrets).toHaveLength(0)
  })
})
