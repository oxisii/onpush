import { APP_COMMIT, APP_VERSION, DEPLOYED_AT } from "@/lib/version"

export const dynamic = "force-dynamic"

export function GET() {
  return Response.json({ ok: true, version: APP_VERSION, commit: APP_COMMIT, deployedAt: DEPLOYED_AT })
}
