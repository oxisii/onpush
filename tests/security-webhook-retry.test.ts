import { beforeEach, describe, expect, it, vi } from "vitest"
import { handleIntegrationWebhook } from "@/lib/integrations/dispatch"
import type { PushDb } from "@/lib/push"

vi.mock("@/lib/push", () => ({
  pushToTarget: vi.fn(async () => ({ ok: true, status: 200, message: "推送成功" })),
}))

const { pushToTarget } = vi.mocked(await import("@/lib/push")) as any as { pushToTarget: any }

async function hmacHex(key: string, data: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(data))
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("")
}

function integrationDbStub(secret: string) {
  const settings = new Map<string, string>()
  const db = {
    query: {
      integrations: {
        findFirst: async () => ({
          id: "it1",
          userId: "u1",
          name: "回调",
          provider: "github",
          secret,
          targetType: "endpoint",
          targetId: "ep1",
          rule: null,
          isActive: true,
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
    delete: () => ({
      where: async (w: any) => {
        const key = (w?.queryChunks ?? []).find(
          (c: any) => c?.constructor?.name === "Param",
        )?.value
        settings.delete(key)
        return undefined
      },
    }),
  } as unknown as PushDb
  return { db, settings }
}

const RELEASE_BODY = JSON.stringify({
  action: "published",
  repository: { full_name: "a/b" },
  release: { tag_name: "v1.0.0", name: "v1.0.0", html_url: "https://github.com/a/b" },
})

async function githubRequest(secret: string, raw: string, delivery: string) {
  const sig = await hmacHex(secret, raw)
  return new Request("http://localhost/hook", {
    method: "POST",
    headers: {
      "x-hub-signature-256": `sha256=${sig}`,
      "x-github-event": "release",
      "x-github-delivery": delivery,
    },
    body: raw,
  })
}

beforeEach(() => {
  pushToTarget.mockClear()
  pushToTarget.mockImplementation(async () => ({ ok: true, status: 200, message: "推送成功" }))
})

describe("R07 GitHub 去重绑定验签正文", () => {
  it("同一正文的重复投递即使更换未签名投递头也被拒", async () => {
    const secret = "gh_secret"
    const { db } = integrationDbStub(secret)
    const first = await handleIntegrationWebhook(db, "github", "it1", await githubRequest(secret, RELEASE_BODY, "d-123"))
    expect(first.status).toBe(200)
    expect(pushToTarget).toHaveBeenCalledTimes(1)
    const second = await handleIntegrationWebhook(db, "github", "it1", await githubRequest(secret, RELEASE_BODY, "d-forged"))
    expect(second.body).toEqual({ duplicate: true })
    expect(pushToTarget).toHaveBeenCalledTimes(1)
  })

  it("不同正文但相同投递头按新事件处理", async () => {
    const secret = "gh_secret"
    const { db } = integrationDbStub(secret)
    const otherBody = JSON.stringify({
      action: "published",
      repository: { full_name: "a/b" },
      release: { tag_name: "v2.0.0", name: "v2.0.0", html_url: "https://github.com/a/b" },
    })
    await handleIntegrationWebhook(db, "github", "it1", await githubRequest(secret, RELEASE_BODY, "d-1"))
    const second = await handleIntegrationWebhook(db, "github", "it1", await githubRequest(secret, otherBody, "d-1"))
    expect(second.body).toEqual({ ok: true, event: expect.any(String) })
    expect(pushToTarget).toHaveBeenCalledTimes(2)
  })
})

describe("R07 推送失败释放认领以允许重投", () => {
  it("下游失败后同一事件重投会再次推送", async () => {
    const secret = "gh_secret"
    const { db } = integrationDbStub(secret)
    pushToTarget.mockImplementation(async () => ({ ok: false, status: 500, message: "下游失败" }))
    const failed = await handleIntegrationWebhook(db, "github", "it1", await githubRequest(secret, RELEASE_BODY, "d-1"))
    expect(failed.status).toBe(502)

    pushToTarget.mockImplementation(async () => ({ ok: true, status: 200, message: "推送成功" }))
    const retried = await handleIntegrationWebhook(db, "github", "it1", await githubRequest(secret, RELEASE_BODY, "d-1"))
    expect(retried.body).toEqual({ ok: true, event: expect.any(String) })
    expect(pushToTarget).toHaveBeenCalledTimes(2)
  })

  it("推送抛异常同样释放认领", async () => {
    const secret = "gh_secret"
    const { db } = integrationDbStub(secret)
    pushToTarget.mockImplementation(async () => {
      throw new Error("boom")
    })
    const failed = await handleIntegrationWebhook(db, "github", "it1", await githubRequest(secret, RELEASE_BODY, "d-1"))
    expect(failed.status).toBe(500)

    pushToTarget.mockImplementation(async () => ({ ok: true, status: 200, message: "推送成功" }))
    const retried = await handleIntegrationWebhook(db, "github", "it1", await githubRequest(secret, RELEASE_BODY, "d-1"))
    expect(retried.body).toEqual({ ok: true, event: expect.any(String) })
  })

  it("成功事件保持去重不重复推送", async () => {
    const secret = "gh_secret"
    const { db } = integrationDbStub(secret)
    await handleIntegrationWebhook(db, "github", "it1", await githubRequest(secret, RELEASE_BODY, "d-1"))
    const second = await handleIntegrationWebhook(db, "github", "it1", await githubRequest(secret, RELEASE_BODY, "d-1"))
    expect(second.body).toEqual({ duplicate: true })
    expect(pushToTarget).toHaveBeenCalledTimes(1)
  })
})
