import { describe, expect, it, vi } from "vitest"

const dbStub = vi.hoisted(() => ({}))

vi.mock("@/lib/db", () => ({
  getDb: () => dbStub,
}))

vi.mock("@/lib/mcp/keys", () => ({
  verifyMcpKey: vi.fn(async () => ({ id: "k1", tier: "full", name: "测试密钥" })),
}))

vi.mock("@/lib/rate-limit", () => ({
  consumeRateLimit: vi.fn(async () => true),
  MCP_RATE_LIMIT: { max: 120, windowMs: 60_000 },
}))

const connect = vi.hoisted(() => vi.fn())

vi.mock("@/lib/mcp/server", () => ({
  createMcpServer: vi.fn(async () => ({ connect })),
}))

const mcpRoute = await import("@/app/mcp/route")
const mcpPost = mcpRoute.POST

describe("R08 MCP 入口请求体预算", () => {
  it("超过上限的请求体返回 413", async () => {
    const huge = JSON.stringify({ method: "tools/call", params: { huge: "x".repeat(2 * 1024 * 1024) } })
    const res = await mcpPost(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer opm_test" },
        body: huge,
      }),
    )
    expect(res.status).toBe(413)
  })
})
