/**
 * RSSHub 三类来源目录（应用更新 / 天气预警 / 新闻）：新建弹窗三级选择
 * （分类 → 来源 → 字段）用的元数据。路由拼接在 rsshub.ts，字段值以空格
 * 拼成单个 source 字符串存取，这里负责拼接与拆分。
 */

import type { RssHubTarget } from "@/lib/db/schema/followings"

export type RsshubSourceCategory = "app-update" | "weather" | "news"

interface RsshubSourceCategoryDef {
  key: RsshubSourceCategory
  label: string
}

export const RSSHUB_SOURCE_CATEGORIES: RsshubSourceCategoryDef[] = [
  { key: "app-update", label: "应用更新" },
  { key: "weather", label: "天气预警" },
  { key: "news", label: "新闻" },
]

interface RsshubFieldOption {
  value: string
  label: string
}

interface RsshubFieldDef {
  key: string
  label: string
  placeholder?: string
  required?: boolean
  options?: RsshubFieldOption[]
}

export interface RsshubSourceDef {
  target: RssHubTarget
  category: RsshubSourceCategory
  /** 类型列与设置面板显示的来源名 */
  label: string
  fields: RsshubFieldDef[]
  /** 实测持续连不上（上游反爬/下线/无数据）：不可新建，表单里置灰标注 */
  unavailable?: boolean
}

export const RSSHUB_SOURCES: RsshubSourceDef[] = [
  {
    target: "appstore",
    category: "app-update",
    label: "App Store",
    fields: [
      {
        key: "app",
        label: "App ID 或应用链接",
        required: true,
        placeholder: "id310633997 或 https://apps.apple.com/us/app/id310633997",
      },
      {
        key: "country",
        label: "国家/地区（可选）",
        placeholder: "cn、us、hk、jp…；留空时从链接解析，否则默认 us",
      },
    ],
  },
  {
    target: "apkpure",
    unavailable: true,
    category: "app-update",
    label: "APKPure",
    fields: [
      { key: "pkg", label: "应用包名", required: true, placeholder: "com.tencent.mm" },
      {
        key: "region",
        label: "地区",
        options: [
          { value: "en", label: "en（默认）" },
          { value: "jp", label: "jp" },
          { value: "kr", label: "kr" },
          { value: "tw", label: "tw" },
        ],
      },
    ],
  },
  {
    target: "firefox",
    category: "app-update",
    label: "Firefox",
    fields: [
      {
        key: "platform",
        label: "平台",
        options: [
          { value: "desktop", label: "desktop（桌面版，默认）" },
          { value: "android", label: "android" },
          { value: "beta", label: "beta" },
          { value: "nightly", label: "nightly" },
        ],
      },
    ],
  },
  {
    target: "ipsw",
    unavailable: true,
    category: "app-update",
    label: "IPSW.me",
    fields: [
      {
        key: "ptype",
        label: "固件类型",
        required: true,
        options: [
          { value: "ipsws", label: "ipsws（固件文件）" },
          { value: "otas", label: "otas（OTA 更新）" },
        ],
      },
      { key: "pname", label: "设备型号", required: true, placeholder: "iPhone11,8" },
    ],
  },
  {
    target: "miui",
    unavailable: true,
    category: "app-update",
    label: "MIUI",
    fields: [
      { key: "device", label: "设备代号", required: true, placeholder: "aries" },
      {
        key: "type",
        label: "版本类型",
        options: [
          { value: "release", label: "稳定版（默认）" },
          { value: "dev", label: "开发版" },
        ],
      },
      {
        key: "region",
        label: "地区",
        options: [
          { value: "cn", label: "中国版 cn（默认）" },
          { value: "global", label: "国际版 global" },
        ],
      },
    ],
  },
  {
    target: "androidsdk",
    category: "app-update",
    label: "Android SDK Platform Tools",
    fields: [],
  },
  {
    target: "hko",
    category: "weather",
    label: "香港天文台",
    fields: [],
  },
  {
    target: "jma",
    category: "weather",
    label: "日本气象厅",
    fields: [
      {
        key: "type",
        label: "天气图",
        options: [
          { value: "daily", label: "实时天气图（默认）" },
          { value: "monthly", label: "月报" },
        ],
      },
    ],
  },
  {
    target: "tqyb",
    category: "weather",
    label: "广东天气",
    fields: [],
  },
  {
    target: "typhoon121",
    unavailable: true,
    category: "weather",
    label: "深圳台风网",
    fields: [],
  },
  {
    target: "outagereport",
    unavailable: true,
    category: "weather",
    label: "Outage.Report",
    fields: [
      { key: "name", label: "服务名", required: true, placeholder: "verizon-wireless" },
      { key: "count", label: "阈值（可选）", placeholder: "如 5，留空默认" },
    ],
  },
  {
    target: "bbc",
    category: "news",
    label: "BBC",
    fields: [
      {
        key: "site",
        label: "栏目",
        options: [
          // Radix Select 不允许空字符串 value，头条用哨兵值 top，拼路由时再还原为空
          { value: "top", label: "头条 Top Stories（默认）" },
          { value: "world", label: "World" },
          { value: "world-asia", label: "World Asia" },
          { value: "world-china", label: "World China" },
          { value: "world-europe", label: "World Europe" },
          { value: "uk", label: "UK" },
          { value: "us-canada", label: "US & Canada" },
          { value: "business", label: "Business" },
          { value: "technology", label: "Technology" },
          { value: "science-environment", label: "Science & Environment" },
          { value: "health", label: "Health" },
          { value: "chinese", label: "中文网" },
        ],
      },
    ],
  },
  {
    target: "reuters",
    category: "news",
    label: "路透",
    fields: [
      {
        key: "category",
        label: "分类",
        required: true,
        options: [
          { value: "world", label: "World（默认）" },
          { value: "business", label: "Business" },
          { value: "markets", label: "Markets" },
          { value: "technology", label: "Technology" },
          { value: "legal", label: "Legal" },
          { value: "breakingviews", label: "Breakingviews" },
          { value: "graphics", label: "Graphics" },
        ],
      },
      { key: "topic", label: "子专题（可选）", placeholder: "如 aerospace-defense，留空为全部" },
    ],
  },
  {
    target: "engadget",
    category: "news",
    label: "Engadget",
    fields: [],
  },
  {
    target: "9to5",
    category: "news",
    label: "9To5",
    fields: [
      {
        key: "subsite",
        label: "子站",
        required: true,
        options: [
          { value: "mac", label: "Mac" },
          { value: "google", label: "Google" },
          { value: "toys", label: "Toys" },
        ],
      },
      { key: "tag", label: "标签（可选）", placeholder: "如 aapl，留空为全部" },
    ],
  },
  {
    target: "nhk",
    category: "news",
    label: "NHK",
    fields: [
      {
        key: "lang",
        label: "语言",
        options: [
          { value: "en", label: "English（默认）" },
          { value: "zh", label: "中文（简体）" },
          { value: "zt", label: "中文（繁體）" },
        ],
      },
    ],
  },
]

const SOURCE_BY_TARGET = new Map<RssHubTarget, RsshubSourceDef>(
  RSSHUB_SOURCES.map((s) => [s.target, s]),
)

export function rsshubSourceDef(target: RssHubTarget): RsshubSourceDef | undefined {
  return SOURCE_BY_TARGET.get(target)
}

export function rsshubCategoryOf(target: RssHubTarget): RsshubSourceCategory | null {
  return SOURCE_BY_TARGET.get(target)?.category ?? null
}

export function rsshubSourcesOfCategory(category: RsshubSourceCategory): RsshubSourceDef[] {
  return RSSHUB_SOURCES.filter((s) => s.category === category)
}

/** 可新建的来源（实测连不上的上游不可用来源不在其中） */
export function selectableRsshubSources(category: RsshubSourceCategory): RsshubSourceDef[] {
  return RSSHUB_SOURCES.filter((s) => s.category === category && !s.unavailable)
}

export function isRsshubTargetUnavailable(target: RssHubTarget): boolean {
  return SOURCE_BY_TARGET.get(target)?.unavailable ?? false
}

/** 表单字段值拼成存取的单个 source 字符串（空格分隔，空值跳过） */
export function joinSourceFields(def: RsshubSourceDef, values: string[]): string {
  return def.fields
    .map((f, i) => (values[i] ?? "").trim())
    .filter((v) => v !== "")
    .join(" ")
}

/** 编辑回填：把存的 source 字符串拆回各字段值 */
export function splitSourceFields(def: RsshubSourceDef, source: string): string[] {
  const parts = source.trim().split(/\s+/).filter((v) => v !== "")
  return def.fields.map((f, i) => parts[i] ?? "")
}
