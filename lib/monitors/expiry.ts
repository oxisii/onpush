import { eq } from "drizzle-orm"
import { monitors, type Monitor } from "@/lib/db/schema/monitors"
import type { PushDb } from "@/lib/push"
import { readBodyLimited } from "@/lib/http-body"
import { iso, notify } from "./notify"
import { withResponseTimeout } from "./checks"

const EXPIRY_CHECK_INTERVAL_MS = 24 * 60 * 60_000
const EXPIRY_WARN_DAYS = 30
const EXPIRY_UPSTREAM_TIMEOUT_MS = 10_000
const EXPIRY_BODY_LIMIT_BYTES = 256 * 1024

/** deadline 内未读完的响应体主动取消并报错 */
async function readBodyWithinSignal(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string> {
  return Promise.race([
    readBodyLimited(response, maxBytes),
    new Promise<never>((_, reject) => {
      if (signal.aborted) {
        response.body?.cancel().catch(() => undefined)
        reject(new Error("expiry_response_timeout"))
        return
      }
      signal.addEventListener(
        "abort",
        () => {
          response.body?.cancel().catch(() => undefined)
          reject(new Error("expiry_response_timeout"))
        },
        { once: true },
      )
    }),
  ])
}

export async function checkMonitorExpiry(db: PushDb, monitor: Monitor, now: Date) {
  const lastExpiryCheck = monitor.expiryCheckedAt ? new Date(monitor.expiryCheckedAt).getTime() : 0
  if (
    monitor.type === "http" &&
    now.getTime() - lastExpiryCheck >= EXPIRY_CHECK_INTERVAL_MS
  ) {
    let hostname = ""
    try {
      hostname = new URL(JSON.parse(monitor.config || "{}").url || "").hostname
    } catch {
      hostname = ""
    }
    if (hostname) {
      const certDays = await fetchCertExpiryDays(hostname)
      const domainDays = await fetchDomainExpiryDays(hostname)
      const updates: Partial<typeof monitors.$inferInsert> = {
        expiryCheckedAt: iso(now),
        updatedAt: iso(now),
      }
      if (certDays !== null) {
        updates.certExpiry = iso(new Date(now.getTime() + certDays * 86400000))
        if (certDays < EXPIRY_WARN_DAYS && !monitor.certWarnedAt) {
          updates.certWarnedAt = iso(now)
          await notify(db, monitor, {
            event: "cert.expiry",
            monitorId: monitor.id,
            monitorName: monitor.name,
            title: `【证书到期】${hostname}`,
            body: `${hostname} 的 TLS 证书将于 ${certDays} 天后到期，请及时续期。\n时间：${iso(now)}`,
            daysLeft: certDays,
            time: iso(now),
          })
        }
      }
      if (domainDays !== null) {
        updates.domainExpiry = iso(new Date(now.getTime() + domainDays * 86400000))
        if (domainDays < EXPIRY_WARN_DAYS && !monitor.domainWarnedAt) {
          updates.domainWarnedAt = iso(now)
          await notify(db, monitor, {
            event: "domain.expiry",
            monitorId: monitor.id,
            monitorName: monitor.name,
            title: `【域名到期】${hostname}`,
            body: `域名 ${hostname} 将于 ${domainDays} 天后到期，请及时续费。\n时间：${iso(now)}`,
            daysLeft: domainDays,
            time: iso(now),
          })
        }
      }
      await db.update(monitors).set(updates).where(eq(monitors.id, monitor.id))
    }
  }
}

/** 证书到期（天），失败返回 null。优先 crt.sh JSON。deadline 覆盖整包读取 */
async function fetchCertExpiryDays(hostname: string): Promise<number | null> {
  try {
    const certs = await withResponseTimeout(EXPIRY_UPSTREAM_TIMEOUT_MS, async (signal) => {
      const response = await fetch(
        `https://crt.sh/?q=${encodeURIComponent(hostname)}&output=json`,
        { headers: { accept: "application/json" }, signal },
      )
      if (!response.ok) return null
      const text = await readBodyWithinSignal(response, EXPIRY_BODY_LIMIT_BYTES, signal)
      return JSON.parse(text) as any[]
    })
    if (certs === null) return null
    if (!Array.isArray(certs) || certs.length === 0) return null
    const now = Date.now()
    const valid = certs.filter((c) => c?.not_before && new Date(c.not_before).getTime() <= now)
    const pool = valid.length > 0 ? valid : certs
    let latest: number | null = null
    for (const cert of pool) {
      if (!cert?.not_after) continue
      const t = new Date(cert.not_after).getTime()
      if (Number.isFinite(t) && (latest === null || t > latest)) latest = t
    }
    if (latest === null) return null
    return Math.floor((latest - now) / 86400000)
  } catch {
    return null
  }
}

/** 域名到期（天），失败返回 null。走 RDAP（rdap.org）。deadline 覆盖整包读取 */
async function fetchDomainExpiryDays(hostname: string): Promise<number | null> {
  try {
    const data = await withResponseTimeout(EXPIRY_UPSTREAM_TIMEOUT_MS, async (signal) => {
      const domain = hostname.replace(/^\*\./, "").split(".").slice(-2).join(".")
      if (!domain.includes(".")) return null
      const response = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
        headers: { accept: "application/rdap+json, application/json" },
        signal,
      })
      if (!response.ok) return null
      const text = await readBodyWithinSignal(response, EXPIRY_BODY_LIMIT_BYTES, signal)
      return JSON.parse(text) as any
    })
    if (data === null) return null
    const expiration = Array.isArray(data?.events)
      ? data.events.find((e: any) => e?.eventAction === "expiration")
      : null
    if (!expiration?.eventDate) return null
    const t = new Date(expiration.eventDate).getTime()
    if (!Number.isFinite(t)) return null
    return Math.floor((t - Date.now()) / 86400000)
  } catch {
    return null
  }
}
