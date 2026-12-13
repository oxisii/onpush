import { describe, expect, it, vi } from "vitest"
import { Buffer } from "node:buffer"
import { hashPassword } from "@/lib/utils"
import {
  canPasswordLogin,
  canUnbindGithub,
  DISPLAY_NAME_MAX,
  updatePassword,
  updateProfile,
  validateDisplayName,
} from "@/lib/profile-service"
import {
  AVATAR_MAX_BYTES,
  AVATAR_MAX_CHARS,
  AVATAR_MIME_TYPES,
  AVATAR_SIZE,
  avatarCropRect,
  isAvatarMimeType,
  parseAvatarDataUrl,
} from "@/lib/avatar"

function pngDataUrl(bytes = 8): string {
  const header = new Uint8Array(bytes)
  header[0] = 0x89
  header[1] = 0x50
  header[2] = 0x4e
  header[3] = 0x47
  header[4] = 0x0d
  header[5] = 0x0a
  header[6] = 0x1a
  header[7] = 0x0a
  return `data:image/png;base64,${Buffer.from(header).toString("base64")}`
}

function jpegDataUrl(): string {
  const header = new Uint8Array([0xff, 0xd8, 0xff])
  return `data:image/jpeg;base64,${Buffer.from(header).toString("base64")}`
}

function baseUser(overrides: Record<string, unknown> = {}) {
  return {
    id: "u1",
    name: "旧名字",
    username: "owner",
    email: null,
    emailVerified: null,
    image: null,
    password: "hashed-current",
    ...overrides,
  }
}

function usersDbStub(rows: Record<string, unknown>[] = [], captured: { updates: { set: unknown; where: unknown }[] } = { updates: [] }) {
  return {
    db: {
      query: {
        users: {
          findFirst: async ({ where }: any) => {
            const param = (where?.queryChunks ?? []).find(
              (c: any) => c?.constructor?.name === "Param",
            )
            const value = param?.value
            return rows.find((r) => r.username === value || r.id === value)
          },
        },
      },
      update: (table: unknown) => ({
        set: (patch: unknown) => ({
          where: async (w: unknown) => {
            captured.updates.push({ set: patch, where: w })
            return { meta: { changes: 1 } }
          },
        }),
      }),
    } as any,
    captured,
  }
}

describe("validateDisplayName", () => {
  it("空显示名被拒绝", () => {
    const result = validateDisplayName("   ")
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe("显示名不能为空")
  })

  it("超过上限被拒绝", () => {
    const result = validateDisplayName("字".repeat(DISPLAY_NAME_MAX + 1))
    expect(result.ok).toBe(false)
  })

  it("正常输入去除首尾空白", () => {
    const result = validateDisplayName("  Roye  ")
    expect(result).toEqual({ ok: true, name: "Roye" })
  })
})

describe("updateProfile", () => {
  it("修改显示名写入新值", async () => {
    const { db, captured } = usersDbStub([baseUser()])
    const result = await updateProfile(db, baseUser(), { name: "新名字" })
    expect(result.ok).toBe(true)
    expect(captured.updates).toHaveLength(1)
    expect((captured.updates[0]!.set as any).name).toBe("新名字")
  })

  it("用户名格式非法被拒绝且不写库", async () => {
    const { db, captured } = usersDbStub([baseUser()])
    const result = await updateProfile(db, baseUser(), { username: "不合法@名字" })
    expect(result.ok).toBe(false)
    expect(captured.updates).toHaveLength(0)
  })

  it("用户名被其他账号占用被拒绝", async () => {
    const other = baseUser({ id: "u2", username: "taken" })
    const { db } = usersDbStub([other])
    const result = await updateProfile(db, baseUser(), { username: "taken" })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe("用户名已被占用")
  })

  it("保留自己的用户名不算占用", async () => {
    const { db } = usersDbStub([baseUser()])
    const result = await updateProfile(db, baseUser(), { username: "owner" })
    expect(result.ok).toBe(true)
  })

  it("无变化时不写库", async () => {
    const { db, captured } = usersDbStub([baseUser()])
    const result = await updateProfile(db, baseUser(), { name: "旧名字", username: "owner" })
    expect(result.ok).toBe(true)
    expect(captured.updates).toHaveLength(0)
  })
})

describe("parseAvatarDataUrl", () => {
  it("合法 PNG 通过", () => {
    const url = pngDataUrl()
    expect(parseAvatarDataUrl(url)).toEqual({ ok: true, dataUrl: url })
  })

  it("合法 JPEG 通过", () => {
    const url = jpegDataUrl()
    expect(parseAvatarDataUrl(url)).toEqual({ ok: true, dataUrl: url })
  })

  it("SVG 数据被拒绝", () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`
    const result = parseAvatarDataUrl(svg)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe("仅支持 PNG、JPEG 或 WebP 图片")
  })

  it("魔数不符被拒绝", () => {
    const fake = `data:image/png;base64,${Buffer.from("not-a-png").toString("base64")}`
    const result = parseAvatarDataUrl(fake)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe("图片数据无效")
  })

  it("超过大小上限被拒绝", () => {
    const url = pngDataUrl() + "x".repeat(AVATAR_MAX_CHARS)
    const result = parseAvatarDataUrl(url)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe("图片过大，请换一张")
  })

  it("非法 base64 载荷被拒绝", () => {
    const result = parseAvatarDataUrl("data:image/png;base64,%%%")
    expect(result.ok).toBe(false)
  })
})

describe("avatarCropRect", () => {
  it("横图按高度居中裁剪", () => {
    expect(avatarCropRect(1200, 800)).toEqual({ sx: 200, sy: 0, size: 800 })
  })

  it("竖图按宽度居中裁剪", () => {
    expect(avatarCropRect(600, 1500)).toEqual({ sx: 0, sy: 450, size: 600 })
  })

  it("正方形原样返回", () => {
    expect(avatarCropRect(256, 256)).toEqual({ sx: 0, sy: 0, size: 256 })
  })
})

describe("头像参数", () => {
  it("上传上限为 2MB", () => {
    expect(AVATAR_MAX_BYTES).toBe(2 * 1024 * 1024)
    expect(AVATAR_MAX_BYTES).toBeGreaterThan(AVATAR_MAX_CHARS)
  })

  it("缩放边长为 256", () => {
    expect(AVATAR_SIZE).toBe(256)
  })

  it("只接受 PNG、JPEG 或 WebP", () => {
    expect(AVATAR_MIME_TYPES).toEqual(["image/png", "image/jpeg", "image/webp"])
    expect(isAvatarMimeType("image/webp")).toBe(true)
    expect(isAvatarMimeType("image/gif")).toBe(false)
  })
})

describe("updatePassword", () => {
  it("已有密码时缺少当前密码被拒绝", async () => {
    const { db } = usersDbStub([baseUser()])
    const result = await updatePassword(db, baseUser(), { newPassword: "12345678" })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe("请填写当前密码")
  })

  it("当前密码错误被拒绝", async () => {
    const { db } = usersDbStub([baseUser()])
    const result = await updatePassword(db, baseUser(), {
      currentPassword: "错误密码",
      newPassword: "12345678",
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe("当前密码不正确")
  })

  it("新密码与当前密码相同被拒绝", async () => {
    const { db } = usersDbStub([baseUser()])
    const hashed = await hashPassword("12345678")
    const result = await updatePassword(db, baseUser({ password: hashed }), {
      currentPassword: "12345678",
      newPassword: "12345678",
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe("新密码不能与当前密码相同")
  })

  it("新密码过短被拒绝", async () => {
    const { db } = usersDbStub([baseUser()])
    const result = await updatePassword(db, baseUser(), { newPassword: "123" })
    expect(result.ok).toBe(false)
  })

  it("首次设置密码无需当前密码并撤销其他会话", async () => {
    const { db, captured } = usersDbStub([baseUser({ password: null })])
    const revokeOthers = vi.fn().mockResolvedValue(1)
    const result = await updatePassword(db, baseUser({ password: null }), { newPassword: "12345678" }, "sid", revokeOthers as any)
    expect(result.ok).toBe(true)
    expect(captured.updates).toHaveLength(1)
    expect(revokeOthers).toHaveBeenCalledWith(db, "u1", "sid")
  })

  it("改密成功撤销其他会话", async () => {
    const hashed = await hashPassword("12345678")
    const { db, captured } = usersDbStub([baseUser({ password: hashed })])
    const revokeOthers = vi.fn().mockResolvedValue(1)
    const result = await updatePassword(db, baseUser({ password: hashed }), {
      currentPassword: "12345678",
      newPassword: "87654321",
    }, "sid", revokeOthers as any)
    expect(result.ok).toBe(true)
    expect(captured.updates).toHaveLength(1)
    expect((captured.updates[0]!.set as any).password).not.toBe(hashed)
    expect(revokeOthers).toHaveBeenCalledWith(db, "u1", "sid")
  })
})

describe("登录方式可用性", () => {
  it("无密码或无用户名时不可解绑 GitHub", () => {
    expect(canUnbindGithub({ password: null, username: "owner" })).toBe(false)
    expect(canUnbindGithub({ password: "hashed", username: null })).toBe(false)
    expect(canUnbindGithub({ password: "hashed", username: "owner" })).toBe(true)
  })

  it("密码登录需要用户名与密码同时存在", () => {
    expect(canPasswordLogin({ password: null, username: "owner" })).toBe(false)
    expect(canPasswordLogin({ password: "hashed", username: null })).toBe(false)
    expect(canPasswordLogin({ password: "hashed", username: "owner" })).toBe(true)
  })
})
