import { and, eq } from "drizzle-orm"
import { accounts, users } from "@/lib/db/schema"
import { appSettings } from "@/lib/db/schema/push-history"
import type { PushDb } from "@/lib/push"
import { authSchema } from "@/lib/validation"
import { comparePassword, hashPassword, isLegacyPasswordHash } from "@/lib/utils"
import { revokeOtherSessions } from "@/lib/session-store"

export const GITHUB_PROVIDER = "github"
export const GITHUB_LOGIN_KEY = "github_login"
export const DISPLAY_NAME_MAX = 30

export type ProfileUser = typeof users.$inferSelect

type ProfileResult = { ok: true } | { ok: false; error: string }

export async function findGithubBinding(db: PushDb) {
  return db.query.accounts.findFirst({
    where: eq(accounts.provider, GITHUB_PROVIDER),
  })
}

export async function getGithubLogin(db: PushDb): Promise<string | null> {
  const row = await db.query.appSettings.findFirst({
    where: eq(appSettings.key, GITHUB_LOGIN_KEY),
  })
  return row?.value ?? null
}

export async function setGithubLogin(db: PushDb, login: string): Promise<void> {
  const now = new Date().toISOString()
  await db
    .insert(appSettings)
    .values({ key: GITHUB_LOGIN_KEY, value: login, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: login, updatedAt: now } })
}

export async function clearGithubLogin(db: PushDb): Promise<void> {
  await db.delete(appSettings).where(eq(appSettings.key, GITHUB_LOGIN_KEY))
}

export async function hasAnyUser(db: PushDb): Promise<boolean> {
  const user = await db.query.users.findFirst()
  return user != null
}

export const OWNER_PLACEHOLDER_KEY = "owner_user_id"
export const GITHUB_INIT_CLAIM_KEY = "github_init_claim"

/** 空库初始化原子占位：插入成功者独得初始化权，失败说明已被他人占位 */
export async function claimInstanceInit(
  db: PushDb,
  ownerId: string,
  now = new Date(),
): Promise<boolean> {
  const inserted = await db
    .insert(appSettings)
    .values({ key: OWNER_PLACEHOLDER_KEY, value: ownerId, updatedAt: now.toISOString() })
    .onConflictDoNothing()
    .returning()
  return inserted.length > 0
}

export async function releaseInstanceInit(db: PushDb, ownerId: string): Promise<void> {
  await db
    .delete(appSettings)
    .where(and(eq(appSettings.key, OWNER_PLACEHOLDER_KEY), eq(appSettings.value, ownerId)))
}

/** GitHub 空库初始化占位：同一 GitHub 身份重试放行，其他身份拒绝 */
export async function claimGithubInit(
  db: PushDb,
  githubId: string,
  now = new Date(),
): Promise<boolean> {
  const inserted = await db
    .insert(appSettings)
    .values({ key: GITHUB_INIT_CLAIM_KEY, value: githubId, updatedAt: now.toISOString() })
    .onConflictDoNothing()
    .returning()
  if (inserted.length > 0) return true
  const existing = await db.query.appSettings.findFirst({
    where: eq(appSettings.key, GITHUB_INIT_CLAIM_KEY),
  })
  return existing?.value === githubId
}

/** GitHub 空库初始化的门禁：部署者可用 DISABLE_REGISTER 关闭或用 GITHUB_INIT_ALLOWED_ID 预指定账号 */
export function githubInitAllowed(
  githubId: string,
  env: { DISABLE_REGISTER?: string; GITHUB_INIT_ALLOWED_ID?: string },
): boolean {
  if (env.DISABLE_REGISTER === "true") return false
  const allowedId = env.GITHUB_INIT_ALLOWED_ID?.trim()
  if (allowedId && allowedId !== githubId) return false
  return true
}

export function resolveGithubSigninDecision(
  state: { anyUser: boolean; boundId: string | null },
  githubId: string,
): "allow" | "deny" {
  if (!state.anyUser) return "allow"
  if (state.boundId != null && state.boundId === githubId) return "allow"
  return "deny"
}

export function canUnbindGithub(user: { password: string | null; username: string | null }): boolean {
  return user.password != null && user.username != null
}

export function canPasswordLogin(user: { password: string | null; username: string | null }): boolean {
  return user.password != null && user.username != null
}

export function validateDisplayName(name: string): { ok: true; name: string } | { ok: false; error: string } {
  const trimmed = name.trim()
  if (trimmed.length === 0) return { ok: false, error: "显示名不能为空" }
  if (trimmed.length > DISPLAY_NAME_MAX) return { ok: false, error: `显示名不能超过${DISPLAY_NAME_MAX}个字符` }
  return { ok: true, name: trimmed }
}

export async function updateProfile(
  db: PushDb,
  user: ProfileUser,
  input: { name?: string; username?: string },
): Promise<ProfileResult> {
  const patch: { name?: string; username?: string } = {}

  if (input.name != null) {
    const parsed = validateDisplayName(input.name)
    if (!parsed.ok) return parsed
    if (parsed.name !== (user.name ?? "")) patch.name = parsed.name
  }

  if (input.username != null && input.username !== user.username) {
    const parsed = authSchema.shape.username.safeParse(input.username)
    if (!parsed.success) {
      return { ok: false, error: parsed.error.errors[0]?.message ?? "用户名格式不正确" }
    }
    const taken = await db.query.users.findFirst({
      where: eq(users.username, input.username),
    })
    if (taken && taken.id !== user.id) return { ok: false, error: "用户名已被占用" }
    patch.username = input.username
  }

  if (Object.keys(patch).length === 0) return { ok: true }
  await db.update(users).set(patch).where(eq(users.id, user.id))
  return { ok: true }
}

export async function verifyCredentialsAndUpgrade(
  db: PushDb,
  user: ProfileUser,
  password: string,
): Promise<boolean> {
  const stored = user.password
  if (!stored) return false
  const valid = await comparePassword(password, stored)
  if (!valid) return false
  if (isLegacyPasswordHash(stored)) {
    const hashed = await hashPassword(password)
    await db.update(users).set({ password: hashed }).where(eq(users.id, user.id))
  }
  return true
}

export async function updatePassword(
  db: PushDb,
  user: ProfileUser,
  input: { currentPassword?: string; newPassword: string },
  currentSessionId?: string,
  revokeOthers: (db: PushDb, userId: string, keepId: string) => Promise<number> = revokeOtherSessions,
): Promise<ProfileResult> {
  if (user.password != null) {
    if (!input.currentPassword) return { ok: false, error: "请填写当前密码" }
    const valid = await comparePassword(input.currentPassword, user.password)
    if (!valid) return { ok: false, error: "当前密码不正确" }
    if (input.newPassword === input.currentPassword) return { ok: false, error: "新密码不能与当前密码相同" }
  }
  const parsed = authSchema.shape.password.safeParse(input.newPassword)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.errors[0]?.message ?? "密码格式不正确" }
  }
  const hashed = await hashPassword(input.newPassword)
  await db.update(users).set({ password: hashed }).where(eq(users.id, user.id))
  if (currentSessionId) {
    await revokeOthers(db, user.id, currentSessionId)
  }
  return { ok: true }
}

export async function unbindGithub(db: PushDb, userId: string): Promise<void> {
  await db
    .delete(accounts)
    .where(and(eq(accounts.provider, GITHUB_PROVIDER), eq(accounts.userId, userId)))
  await clearGithubLogin(db)
}

export type GithubIdentity = {
  id: string
  login: string
  avatarUrl: string | null
  name: string | null
  email: string | null
}

export async function saveGithubBinding(
  db: PushDb,
  user: ProfileUser,
  identity: GithubIdentity,
): Promise<void> {
  await db
    .delete(accounts)
    .where(and(eq(accounts.provider, GITHUB_PROVIDER), eq(accounts.userId, user.id)))
  await db.insert(accounts).values({
    userId: user.id,
    type: "oauth",
    provider: GITHUB_PROVIDER,
    providerAccountId: identity.id,
  })
  await setGithubLogin(db, identity.login)
  const patch: { image?: string; email?: string; name?: string } = {}
  if (identity.avatarUrl && !(user.image ?? "").startsWith("data:")) {
    patch.image = identity.avatarUrl
  }
  if (identity.email && !user.email) {
    patch.email = identity.email
  }
  if (!user.name && identity.name) {
    patch.name = identity.name
  }
  if (Object.keys(patch).length > 0) {
    await db.update(users).set(patch).where(eq(users.id, user.id))
  }
}
