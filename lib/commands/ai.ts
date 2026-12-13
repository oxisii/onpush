import { z } from "zod"
import {
  COMMAND_NAMES,
  COMMAND_SCOPES,
  MAX_MUTE_MINUTES,
  type CommandName,
  type ParsedCommand,
} from "./parser"
import { buildSystemPrompt, emptyAiCommandContext, type AiCommandContext } from "./context"
import { AI_COMMAND_DEFAULT_MODEL } from "./model"

const AI_MIN_CONFIDENCE = 0.7

export interface AiLike {
  run(model: string, input: unknown): Promise<unknown>
}

const aiOutputSchema = z.object({
  command: z.enum(COMMAND_NAMES),
  minutes: z.number().int().positive().max(MAX_MUTE_MINUTES).optional(),
  scope: z.enum(COMMAND_SCOPES).optional(),
  confidence: z.number().min(0).max(1),
  channel: z.string().max(100).optional(),
  text: z.string().max(2000).optional(),
  target: z.string().max(100).optional(),
  params: z.record(z.any()).optional(),
})

type AiClassifyResult =
  | { kind: "command"; command: ParsedCommand }
  | { kind: "no_match" }
  | { kind: "error" }

interface AiClassifyOptions {
  now?: Date
  context?: AiCommandContext
  customPrompt?: string | null
  model?: string
}

export function extractJsonObject(raw: string): string | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1] : raw
  const start = candidate.indexOf("{")
  const end = candidate.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  return candidate.slice(start, end + 1)
}

export function validateAiCommand(payload: unknown): ParsedCommand | null {
  const parsed = aiOutputSchema.safeParse(payload)
  if (!parsed.success) return null
  const { command, minutes, scope, confidence, channel, text, target, params } = parsed.data
  if (confidence < AI_MIN_CONFIDENCE) return null
  const result: ParsedCommand = { name: command as CommandName }
  if (command === "mute") {
    if (typeof minutes !== "number" || minutes < 1) return null
    result.minutes = minutes
  }
  if ((command === "mute" || command === "resume") && scope) result.scope = scope
  const cleanChannel = typeof channel === "string" ? channel.trim() : ""
  if (cleanChannel) result.channelName = cleanChannel
  const cleanText = typeof text === "string" ? text.trim() : ""
  if (cleanText) result.text = cleanText
  const cleanTarget = typeof target === "string" ? target.trim() : ""
  if (cleanTarget) result.target = cleanTarget
  if (params && typeof params === "object" && Object.keys(params).length > 0) result.params = params
  return result
}

function readContent(raw: unknown): string {
  if (typeof raw === "string") return raw
  const response = (raw as { response?: unknown })?.response
  if (typeof response === "string") return response
  return JSON.stringify(raw)
}

async function runModel(ai: AiLike, model: string, systemPrompt: string, text: string): Promise<unknown> {
  return ai.run(model, {
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: text },
    ],
  })
}

export async function classifyCommandWithAi(
  ai: AiLike,
  text: string,
  options: AiClassifyOptions = {},
): Promise<AiClassifyResult> {
  const context = options.context ?? {
    ...emptyAiCommandContext(options.now),
    timeZone: "UTC",
  }
  const systemPrompt = buildSystemPrompt(context, options.customPrompt)
  const model = (options.model ?? AI_COMMAND_DEFAULT_MODEL).trim() || AI_COMMAND_DEFAULT_MODEL

  let raw: unknown
  try {
    raw = await runModel(ai, model, systemPrompt, text)
  } catch (error) {
    if (model !== AI_COMMAND_DEFAULT_MODEL) {
      console.warn(`[commands] ai model ${model} failed, retry default`, error)
      try {
        raw = await runModel(ai, AI_COMMAND_DEFAULT_MODEL, systemPrompt, text)
      } catch (retryError) {
        console.warn("[commands] ai classify failed", retryError)
        return { kind: "error" }
      }
    } else {
      console.warn("[commands] ai classify failed", error)
      return { kind: "error" }
    }
  }

  const json = extractJsonObject(readContent(raw))
  if (!json) return { kind: "no_match" }
  try {
    const command = validateAiCommand(JSON.parse(json))
    return command ? { kind: "command", command } : { kind: "no_match" }
  } catch {
    return { kind: "no_match" }
  }
}

export async function probeAiModel(ai: AiLike, model: string): Promise<boolean> {
  try {
    await ai.run(model, {
      messages: [{ role: "user", content: "只回复 ok" }],
      max_tokens: 8,
    })
    return true
  } catch (error) {
    console.warn(`[commands] ai model probe failed for ${model}`, error)
    return false
  }
}
