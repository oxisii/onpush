"use client"

import { useToast } from "@/components/ui/use-toast"

export function trimTrailingPeriod(text: string): string {
  return text.trim().replace(/[。．.]+$/u, "")
}

export function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return trimTrailingPeriod(error.message)
  return fallback
}

export async function readApiError(res: Response, fallback: string): Promise<string> {
  const data: unknown = await res.json().catch(() => null)
  const raw =
    data && typeof data === "object" && "error" in data && typeof data.error === "string"
      ? data.error
      : fallback
  return trimTrailingPeriod(raw) || fallback
}

export function useSaveFeedback() {
  const { toast } = useToast()

  const saved = (title: string, description?: string) =>
    toast({ title, description: description ? trimTrailingPeriod(description) : undefined })

  const failed = (title: string, description?: string) =>
    toast({
      title,
      description: description ? trimTrailingPeriod(description) : undefined,
      variant: "destructive",
    })

  return { saved, failed }
}
