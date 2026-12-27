import { readFileSync } from "node:fs"
import ts from "typescript"
import { describe, expect, it } from "vitest"

function readSource(file: string) {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)
}

describe("Worker deployment", () => {
  it("uses the default OpenNext config so direct Wrangler deploy can skip cache population", () => {
    const config = readSource("open-next.config.ts")
    const exportedConfig = config.statements.find(ts.isExportAssignment)?.expression
    const call = exportedConfig && ts.isCallExpression(exportedConfig) ? exportedConfig : undefined
    expect(call?.expression.getText(config)).toBe("defineCloudflareConfig")
    expect(call?.arguments).toHaveLength(0)
  })

  it("exports exactly the Durable Objects declared in Wrangler bindings and exports", () => {
    const worker = readSource("workers/index.ts")
    const exportedNames = worker.statements.filter(ts.isExportDeclaration).flatMap((declaration) => {
      const { moduleSpecifier, exportClause } = declaration
      if (!moduleSpecifier || !ts.isStringLiteral(moduleSpecifier)
        || !moduleSpecifier.text.startsWith("./do/")
        || !exportClause || !ts.isNamedExports(exportClause) || declaration.isTypeOnly) {
        return []
      }
      return exportClause.elements.filter((element) => !element.isTypeOnly).map((element) => element.name.text)
    })

    const config = JSON.parse(readFileSync("wrangler.example.jsonc", "utf8")) as {
      durable_objects: { bindings: { class_name: string }[] }
      exports: Record<string, unknown>
    }
    const bindingClasses = new Set(config.durable_objects.bindings.map((binding) => binding.class_name))
    expect(bindingClasses.size).toBeGreaterThan(0)
    expect(new Set(exportedNames)).toEqual(bindingClasses)
    expect(new Set(Object.keys(config.exports))).toEqual(bindingClasses)
  })
})
