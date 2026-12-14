import { describe, expect, it } from "vitest"
import { pauseToggleLabel } from "@/lib/pause-toggle"
import { followingPaused, followingToggleStatus } from "@/lib/following/status-toggle"
import { scheduleToggleStatus } from "@/lib/schedules/pause"

describe("pauseToggleLabel：菜单切换项文案按状态显示", () => {
  it("运行态显示「暂停」", () => {
    expect(pauseToggleLabel(false)).toBe("暂停")
  })

  it("暂停态显示「恢复」", () => {
    expect(pauseToggleLabel(true)).toBe("恢复")
  })
})

describe("followingToggleStatus：追踪暂停/恢复的目标状态", () => {
  it("追踪中暂停为已暂停", () => {
    expect(followingToggleStatus("active")).toBe("paused")
  })

  it("已暂停恢复为追踪中", () => {
    expect(followingToggleStatus("paused")).toBe("active")
  })

  it("源失效同样恢复为追踪中", () => {
    expect(followingToggleStatus("invalid")).toBe("active")
  })

  it("followingPaused：仅追踪中为运行态", () => {
    expect(followingPaused("active")).toBe(false)
    expect(followingPaused("paused")).toBe(true)
    expect(followingPaused("invalid")).toBe(true)
  })
})

describe("scheduleToggleStatus：定时推送暂停/恢复的合法迁移", () => {
  it("待发送可暂停为已暂停", () => {
    expect(scheduleToggleStatus("pending", "pause")).toBe("paused")
  })

  it("已暂停恢复为待发送", () => {
    expect(scheduleToggleStatus("paused", "resume")).toBe("pending")
  })

  it("待发送恢复、已暂停再暂停都是无效组合", () => {
    expect(scheduleToggleStatus("pending", "resume")).toBeNull()
    expect(scheduleToggleStatus("paused", "pause")).toBeNull()
  })

  it("已发送/已取消/失败/发送中没有暂停恢复入口", () => {
    expect(scheduleToggleStatus("sent", "pause")).toBeNull()
    expect(scheduleToggleStatus("cancelled", "pause")).toBeNull()
    expect(scheduleToggleStatus("failed", "resume")).toBeNull()
    expect(scheduleToggleStatus("sending", "pause")).toBeNull()
  })
})
