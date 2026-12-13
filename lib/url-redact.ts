export function redactUrlCredentials(url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  if (parsed.username === "" && parsed.password === "" && parsed.search === "" && parsed.hash === "") {
    return url
  }
  parsed.username = ""
  parsed.password = ""
  parsed.search = ""
  parsed.hash = ""
  return parsed.toString()
}

const DISPLAY_URL_PROTOCOLS = new Set(["http:", "https:"])

export function redactUrlForDisplay(url: string): string {
  const redacted = redactUrlCredentials(url)
  try {
    const parsed = new URL(redacted)
    if (!DISPLAY_URL_PROTOCOLS.has(parsed.protocol)) return ""
  } catch {
    return redacted
  }
  return redacted
}
