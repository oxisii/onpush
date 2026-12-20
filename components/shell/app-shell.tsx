"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Menu, PanelLeft } from "@/components/keyline-icons"
import { Logo } from "@/components/brand/logo"
import { visibleAdminNav } from "@/components/shell/nav"
import { ShellSlotsProvider, type ShellSlots } from "@/components/shell/shell-slots"
import { UserNav } from "@/components/user-nav"
import { cn } from "@/lib/utils"

const STORAGE_KEY = "onpush-sidebar"

interface AppShellProps {
  user?: {
    name?: string | null
    image?: string | null
    username?: string | null
  } | null
  children: React.ReactNode
}

function readCollapsed() {
  if (typeof window === "undefined") return false
  try {
    return localStorage.getItem(STORAGE_KEY) === "collapsed"
  } catch {
    return false
  }
}

function writeSidebarMode(collapsed: boolean) {
  document.documentElement.setAttribute("data-sidebar", collapsed ? "collapsed" : "expanded")
  try {
    localStorage.setItem(STORAGE_KEY, collapsed ? "collapsed" : "expanded")
  } catch {
    // Private mode still keeps the rail for this view.
  }
}

export function AppShell({ user, children }: AppShellProps) {
  const pathname = usePathname()
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null)
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null)
  const [navOpen, setNavOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const slots: ShellSlots = { title: titleSlot, actions: actionsSlot }
  const groups = visibleAdminNav()
  const activeHref = groups.flatMap((group) => group.items)
    .filter(({ href }) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href

  useEffect(() => {
    const sync = () => {
      const wide = window.matchMedia("(min-width: 1024px)").matches
      const next = readCollapsed()
      setCollapsed(next)
      if (wide) writeSidebarMode(next)
    }
    sync()
    const query = window.matchMedia("(min-width: 1024px)")
    query.addEventListener("change", sync)
    return () => query.removeEventListener("change", sync)
  }, [])

  useEffect(() => {
    setNavOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!navOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNavOpen(false)
    }
    document.addEventListener("keydown", onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.removeEventListener("keydown", onKey)
      document.body.style.overflow = previous
    }
  }, [navOpen])

  function toggleCollapsed() {
    const next = !readCollapsed()
    setCollapsed(next)
    writeSidebarMode(next)
  }

  function onBrandClick(event: React.MouseEvent<HTMLAnchorElement>) {
    const wide = window.matchMedia("(min-width: 1024px)").matches
    if (wide && readCollapsed()) {
      event.preventDefault()
      toggleCollapsed()
    }
  }

  return (
    <ShellSlotsProvider value={slots}>
      <div className="shell" data-nav={navOpen ? "open" : "closed"}>
        {navOpen ? (
          <button
            type="button"
            className="shell-backdrop"
            aria-label="关闭导航"
            onClick={() => setNavOpen(false)}
          />
        ) : null}
        <aside id="admin-sidebar" className="shell-sidebar">
          <div className="shell-brand-row">
            <Logo
              href="/endpoints"
              className="shell-brand"
              title={collapsed ? "展开侧栏" : undefined}
              expandIcon={<PanelLeft className="h-4 w-4" aria-hidden />}
              onClick={onBrandClick}
            />
            <button
              type="button"
              className="shell-collapse"
              aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
              title={collapsed ? "展开侧栏" : "收起侧栏"}
              aria-expanded={collapsed ? "false" : "true"}
              onClick={toggleCollapsed}
            >
              <PanelLeft className="h-4 w-4" />
            </button>
          </div>
          <nav className="shell-nav" aria-label="主导航">
            {groups.map((group) => (
              <div key={group.key} className="shell-section">
                <div className="shell-section-label">{group.label}</div>
                {group.items.map((item) => {
                  const active = item.href === activeHref
                  const Icon = item.icon
                  return (
                    <Link
                      key={item.key}
                      href={item.href}
                      data-nav-key={item.key}
                      aria-current={active ? "page" : undefined}
                      title={item.label}
                      className={cn("shell-nav-link", active && "is-active")}
                      onClick={() => setNavOpen(false)}
                    >
                      <Icon className="shell-nav-icon" aria-hidden />
                      <span className="nav-label">{item.label}</span>
                    </Link>
                  )
                })}
              </div>
            ))}
          </nav>
          {user ? (
            <div className="shell-user">
              <UserNav user={user} variant="sidebar" />
            </div>
          ) : null}
        </aside>
        <div className="shell-main">
          <header className="shell-topbar">
            <button
              type="button"
              className="shell-menu"
              aria-label={navOpen ? "关闭导航" : "打开导航"}
              aria-expanded={navOpen}
              aria-controls="admin-sidebar"
              onClick={() => setNavOpen((open) => !open)}
            >
              <Menu className="h-4 w-4" />
            </button>
            <div ref={setTitleSlot} className="shell-title" />
            <div ref={setActionsSlot} className="shell-topbar-actions" />
          </header>
          <main className="shell-page">{children}</main>
        </div>
      </div>
    </ShellSlotsProvider>
  )
}
