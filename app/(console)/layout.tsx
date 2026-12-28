import { redirect } from "next/navigation"
import { eq } from "drizzle-orm"
import { getValidSession } from "@/lib/auth-guard"
import { getDb } from "@/lib/db"
import { users } from "@/lib/db/schema"
import { getTimezone } from "@/lib/timezone"
import { TimezoneProvider } from "@/components/providers/timezone-provider"
import { AppShell } from "@/components/shell/app-shell"

export const dynamic = "force-dynamic"

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getValidSession()
  if (!session?.user?.id) redirect("/login")
  const db = getDb()
  const timezone = await getTimezone(db)
  const user = await db.query.users.findFirst({
    where: eq(users.id, session.user.id),
    columns: { name: true, image: true, username: true },
  })

  return (
    <AppShell
      user={{
        name: user?.name ?? user?.username ?? null,
        image: user?.image ?? null,
        username: user?.username ?? null,
      }}
    >
      <TimezoneProvider timezone={timezone}>
        {children}
      </TimezoneProvider>
    </AppShell>
  );
}
