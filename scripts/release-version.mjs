import { execFileSync } from "node:child_process"
import { pathToFileURL } from "node:url"

const singaporeDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Singapore",
  year: "2-digit",
  month: "2-digit",
  day: "2-digit",
})

export function formatReleaseDate(instant) {
  return singaporeDate.format(instant).split("/").reverse().join(".")
}

export function nextReleaseVersion(date, tags) {
  const prefix = `v${date}.`
  let maxSequence = 0n

  for (const tag of tags) {
    if (!tag.startsWith(prefix)) continue
    const suffix = tag.slice(prefix.length)
    if (!/^[1-9]\d*$/.test(suffix)) continue
    const sequence = BigInt(suffix)
    if (sequence > maxSequence) maxSequence = sequence
  }

  return `${date}.${maxSequence + 1n}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const instant = process.env.DEPLOYED_AT ? new Date(process.env.DEPLOYED_AT) : new Date()
  const date = process.env.RELEASE_DATE ?? formatReleaseDate(instant)
  if (!/^\d{2}\.\d{2}\.\d{2}$/.test(date)) {
    throw new Error("RELEASE_DATE must use YY.MM.DD")
  }

  const tags = execFileSync("git", ["tag", "-l", `v${date}.*`], { encoding: "utf8" })
  console.log(nextReleaseVersion(date, tags.split("\n")))
}
