import { describe, expect, it } from "vitest"
import * as fs from "fs"
import * as path from "path"
import { shouldRetryWithoutCrons } from "../scripts/deploy"

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

const SHA_PIN = /^[^@]+@[0-9a-f]{40}( #.*)?$/

function usesLines(content: string): string[] {
  return content
    .split("\n")
    .map((line) => line.trim().replace(/^- /, ""))
    .filter((line) => line.startsWith("uses:"))
}

describe("R16 发布链 Action 引用锁定", () => {
  it("deploy.yml 全部 uses 引用为 40 位 commit SHA", () => {
    const content = readRepoFile(".github/workflows/deploy.yml")
    const uses = usesLines(content)
    expect(uses.length).toBeGreaterThanOrEqual(3)
    for (const line of uses) {
      expect(SHA_PIN.test(line)).toBe(true)
    }
  })

  it("docker-publish.yml 全部 uses 引用为 40 位 commit SHA", () => {
    const content = readRepoFile(".github/workflows/docker-publish.yml")
    const uses = usesLines(content)
    expect(uses.length).toBeGreaterThanOrEqual(4)
    for (const line of uses) {
      expect(SHA_PIN.test(line)).toBe(true)
    }
  })
})

describe("R16 发布链凭据可见范围", () => {
  it("deploy.yml 无作业级 secrets 注入，凭据只进部署步骤", () => {
    const content = readRepoFile(".github/workflows/deploy.yml")
    const jobEnvIndex = content.indexOf("jobs:")
    const deployJobIndex = content.indexOf("deploy:", jobEnvIndex)
    const stepsIndex = content.indexOf("steps:", deployJobIndex)
    const jobHeader = content.slice(deployJobIndex, stepsIndex)
    expect(jobHeader).not.toContain("CLOUDFLARE_API_TOKEN")
    expect(jobHeader).not.toContain("AUTH_SECRET")

    const installIndex = content.indexOf("pnpm install --frozen-lockfile")
    const buildIndex = content.indexOf("pnpm exec next build")
    const deployIndex = content.indexOf("pnpm exec tsx scripts/deploy.ts")
    expect(installIndex).toBeGreaterThan(-1)
    expect(buildIndex).toBeGreaterThan(-1)
    expect(deployIndex).toBeGreaterThan(buildIndex)

    const installBlock = content.slice(content.lastIndexOf("      - name:", installIndex), installIndex)
    const buildBlock = content.slice(content.lastIndexOf("      - name:", buildIndex), buildIndex)
    expect(installBlock).not.toContain("secrets.")
    expect(buildBlock).not.toContain("secrets.")

    const deployBlock = content.slice(content.lastIndexOf("      - name:", deployIndex), deployIndex)
    expect(deployBlock).toContain("CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}")
  })

  it("deploy.yml 部署工具来自锁定依赖而非网络拉取", () => {
    const content = readRepoFile(".github/workflows/deploy.yml")
    expect(content).not.toContain("pnpm dlx")
    expect(content).toContain("pnpm exec tsx scripts/deploy.ts")
    const pkg = readRepoFile("package.json")
    expect(pkg).toMatch(/"tsx": "\d+\.\d+\.\d+"/)
  })
})

describe("R16 Dockerfile 加固", () => {
  it("不经外部脚本管道安装，pnpm 定版", () => {
    const content = readRepoFile("Dockerfile")
    expect(content).not.toMatch(/curl[^|]*\|\s*(ba)?sh/)
    expect(content).toContain("pnpm@9.15.9")
  })

  it("非 root 运行且卷权限收紧", () => {
    const content = readRepoFile("Dockerfile")
    expect(content).toContain("USER onpush")
    expect(content).not.toContain("777")
    expect(content).toMatch(/chmod -R 700 \.wrangler/)
  })

  it("存在 .dockerignore 且排除本地配置与依赖", () => {
    const ignore = readRepoFile(".dockerignore")
    expect(ignore).toContain(".env")
    expect(ignore).toContain("node_modules")
    expect(ignore).toContain(".git")
    expect(ignore).toContain(".wrangler")
  })
})

describe("R16 Cron 回退需显式授权", () => {
  it("SKIP_CRON_TRIGGERS 未设置时不回退", () => {
    expect(shouldRetryWithoutCrons({})).toBe(false)
    expect(shouldRetryWithoutCrons({ SKIP_CRON_TRIGGERS: "false" })).toBe(false)
    expect(shouldRetryWithoutCrons({ SKIP_CRON_TRIGGERS: "" })).toBe(false)
  })

  it("SKIP_CRON_TRIGGERS=true 才回退", () => {
    expect(shouldRetryWithoutCrons({ SKIP_CRON_TRIGGERS: "true" })).toBe(true)
  })

  it("部署脚本临时密钥文件限权并在用后删除", () => {
    const content = readRepoFile("scripts/deploy.ts")
    expect(content).toContain("mode: 0o600")
    expect(content).toContain("fs.rmSync(envFilePath, { force: true })")
  })
})
