import { describe, expect, it } from "vitest"
import { errorText, readApiError, trimTrailingPeriod } from "@/components/shell/save-toast"

function jsonResponse(body: unknown, init: { ok?: boolean } = {}) {
  return {
    ok: init.ok ?? true,
    json: async () => body,
  } as unknown as Response
}

function brokenResponse(init: { ok?: boolean } = {}) {
  return {
    ok: init.ok ?? false,
    json: async () => {
      throw new SyntaxError("Unexpected token <")
    },
  } as unknown as Response
}

describe("设置保存反馈文案", () => {
  it("末尾句号去掉，中间句号保留", () => {
    expect(trimTrailingPeriod("请稍后重试。")).toBe("请稍后重试")
    expect(trimTrailingPeriod("保存失败. ")).toBe("保存失败")
    expect(trimTrailingPeriod("字段 a.b 不合法")).toBe("字段 a.b 不合法")
    expect(trimTrailingPeriod("失败。。。")).toBe("失败")
  })

  it("错误取 message，空 message 回落兜底文案", () => {
    expect(errorText(new Error("模型名不合法。"), "保存失败")).toBe("模型名不合法")
    expect(errorText(new Error("   "), "保存失败")).toBe("保存失败")
    expect(errorText("boom", "保存失败")).toBe("保存失败")
    expect(errorText(undefined, "请稍后重试")).toBe("请稍后重试")
  })

  it("接口错误取 error 字段并去掉末尾句号", () => {
    return expect(readApiError(jsonResponse({ error: "保留天数至少 1 天。" }, { ok: false }), "保存失败")).resolves.toBe(
      "保留天数至少 1 天",
    )
  })

  it("接口错误缺 error 字段或响应不是 JSON 时回落兜底文案", async () => {
    await expect(readApiError(jsonResponse({}, { ok: false }), "保存失败")).resolves.toBe("保存失败")
    await expect(readApiError(brokenResponse(), "保存失败")).resolves.toBe("保存失败")
    await expect(readApiError(jsonResponse({ error: "   " }, { ok: false }), "保存失败")).resolves.toBe("保存失败")
  })
})
