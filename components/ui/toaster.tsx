"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { useToast } from "@/components/ui/use-toast"
import { Toast, ToastClose, ToastDescription, ToastTitle, ToastViewport } from "@/components/ui/toast"
import { cn } from "@/lib/utils"

export function Toaster() {
  const { toasts } = useToast()
  const [mounted, setMounted] = useState(false)

  useEffect(() => setMounted(true), [])

  if (!mounted) return null

  return createPortal(
    <>
      {toasts.map(({ id, title, description, action, variant, ...props }) => (
        <div
          key={id}
          role={variant === "destructive" ? "alert" : "status"}
          aria-live={variant === "destructive" ? "assertive" : "polite"}
          className={cn(
            "pointer-events-none fixed inset-x-0 bottom-0 z-[100] mx-auto flex w-full max-w-[calc(100vw-2rem)] justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:inset-x-auto sm:left-auto sm:right-4 sm:mx-0 sm:max-w-[min(380px,calc(100vw-2rem))] sm:px-0",
          )}
        >
          <Toast variant={variant} {...props} data-toast-id={id}>
            <div className="grid min-w-0 gap-0.5">
              {title ? <ToastTitle>{title}</ToastTitle> : null}
              {description ? <ToastDescription className="break-words">{description}</ToastDescription> : null}
            </div>
            {action}
            <ToastClose />
          </Toast>
        </div>
      ))}
      <ToastViewport className="sr-only" />
    </>,
    document.body,
  )
}
