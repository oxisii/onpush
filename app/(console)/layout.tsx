import { redirect } from "next/navigation"
import { count, eq, sql } from "drizzle-orm"
import { getValidSession } from "@/lib/auth-guard"
import { getDb } from "@/lib/db"
import { channels, followings, users } from "@/lib/db/schema"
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
  const userId = session.user.id
  const [timezone, user, [channelNav], [followingNav]] = await Promise.all([
    getTimezone(db),
    db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: { name: true, image: true, username: true },
    }),
    db.select({
      count: count(),
      attention: count(sql`case when ${channels.status} = 'inactive' then 1 end`),
    }).from(channels).where(eq(channels.userId, userId)),
    db.select({
      count: count(),
      attention: count(sql`case when ${followings.status} = 'invalid' then 1 end`),
    }).from(followings).where(eq(followings.userId, userId)),
  ])

  return (
    <AppShell
      navMetrics={{ channels: channelNav, following: followingNav }}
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
