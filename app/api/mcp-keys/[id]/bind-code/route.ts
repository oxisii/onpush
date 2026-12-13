import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { requireOwner } from "@/lib/api-auth"
import { NO_STORE_HEADERS } from "@/lib/no-store"
import { mcpKeys } from "@/lib/db/schema/mcp-keys"
import { createBindCode } from "@/lib/commands/binding"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await requireOwner()
  if (userId instanceof NextResponse) return userId
  const { id } = await params
  const db = getDb()
  const key = await db.query.mcpKeys.findFirst({ where: eq(mcpKeys.id, id) })
  if (!key) return NextResponse.json({ error: "密钥不存在" }, { status: 404 })
  if (!key.enabled) {
    return NextResponse.json({ error: "密钥已停用，无法生成绑定码" }, { status: 400 })
  }
  const { rawCode, expiresAt } = await createBindCode(db, id)
  return NextResponse.json({ code: rawCode, expiresAt }, { headers: { ...NO_STORE_HEADERS } })
}
