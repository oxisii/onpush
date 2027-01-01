import { describe, expect, it } from "vitest"
import { formatReleaseDate, nextReleaseVersion } from "../scripts/release-version.mjs"

describe("nextReleaseVersion", () => {
  const date = "27.01.01"

  it("starts at 1 without release tags", () => {
    expect(nextReleaseVersion(date, [])).toBe("27.01.01.1")
  })

  it("advances past the largest sequence even when there are gaps", () => {
    expect(nextReleaseVersion(date, ["v27.01.01.1", "v27.01.01.3"])).toBe("27.01.01.4")
  })

  it("ignores other dates and malformed tags", () => {
    expect(nextReleaseVersion(date, [
      "v26.12.31.9",
      "v27.01.02.9",
      "v27.01.1.9",
      "v27.01.01.09",
      "v27.01.01.0",
      "v27.01.01.9-beta",
      "v27.01.01.9.0",
      "27.01.01.9",
      "v27.01.01.2",
    ])).toBe("27.01.01.3")
  })

  it("uses numeric order for sequences with multiple digits", () => {
    expect(nextReleaseVersion(date, ["v27.01.01.9"])).toBe("27.01.01.10")
    expect(nextReleaseVersion(date, ["v27.01.01.10", "v27.01.01.9"])).toBe("27.01.01.11")
  })
})

describe("formatReleaseDate", () => {
  it("pads month and day and rolls over at Singapore midnight", () => {
    expect(formatReleaseDate(new Date("2026-12-31T15:59:59Z"))).toBe("26.12.31")
    expect(formatReleaseDate(new Date("2026-12-31T16:00:00Z"))).toBe("27.01.01")
  })
})
