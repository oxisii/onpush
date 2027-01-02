export class InvalidCursorError extends Error {
  constructor(message = "分页游标无效") {
    super(message)
    this.name = "InvalidCursorError"
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/")
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4))
  const binary = atob(normalized + pad)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

export function encodeCursor<T extends Record<string, string>>(payload: T): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  return bytesToBase64Url(bytes)
}

export function decodeCursor<T extends Record<string, string>>(
  cursor: string,
  requiredKeys: readonly (keyof T)[],
): T {
  const trimmed = cursor.trim()
  if (!trimmed) throw new InvalidCursorError()
  try {
    const raw = new TextDecoder().decode(base64UrlToBytes(trimmed))
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new InvalidCursorError()
    }
    const obj = parsed as Record<string, unknown>
    for (const key of requiredKeys) {
      if (typeof obj[key as string] !== "string" || obj[key as string] === "") {
        throw new InvalidCursorError()
      }
    }
    return obj as T
  } catch (error) {
    if (error instanceof InvalidCursorError) throw error
    throw new InvalidCursorError()
  }
}
