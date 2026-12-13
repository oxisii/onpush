/**
 * 追踪源解析（创建与改源共用）：把「类型 + 用户输入 + RSSHub 目标」
 * 算成存储字段（sourceUrl / sourceLabel / rsshubTarget / rsshubIdentifier）。
 * 校验规则与新建完全一致；改源与新建走同一套函数。
 */

import {
  FeedError,
  fetchAndParseFeed,
  githubReleasesAtomUrl,
  parseGithubInput,
  resolveRssSourceUrl,
  type FeedItem,
} from "./feeds"
import { buildRsshubUrl, rsshubRoute } from "./rsshub"
import { RSSHUB_NOT_CONFIGURED_MESSAGE, type RsshubConfig } from "./rsshub-config"
import type { FollowingType, RssHubTarget } from "@/lib/db/schema/followings"

interface FollowingSourceInput {
  type: FollowingType
  source: string
  /** type=rsshub 时必填：telegram / youtube */
  rsshubTarget?: RssHubTarget | null
  /** 注入的 RSSHub 实例配置；type=rsshub 时必须有 */
  rsshub: RsshubConfig | null
}

export interface FollowingSourceAddress {
  /** 存库的源地址：github 为 releases.atom，rss 为解析后的订阅地址，rsshub 为路由路径（不存完整地址） */
  sourceUrl: string
  /** 展示用源：github 为 owner/repo，其余为用户输入 */
  sourceLabel: string
  rsshubTarget: RssHubTarget | null
  rsshubIdentifier: string | null
  /** 实际拉取地址（含密钥，仅出站用，绝不落库/打印）；与 sourceUrl 相同时为 null */
  fetchUrl: string | null
}

/**
 * 校验输入并算出存储字段。rss 类型会解析地址（本身是 feed 直接用，
 * 是页面则自动发现订阅地址），因此可能发起网络请求。
 */
export async function computeFollowingSource(input: FollowingSourceInput): Promise<FollowingSourceAddress> {
  const source = input.source

  if (input.type === "github") {
    const repo = parseGithubInput(source)
    if (!repo) {
      throw new FeedError("invalid-feed", "请输入有效的 GitHub 仓库（owner/repo 或仓库链接）")
    }
    return {
      sourceUrl: githubReleasesAtomUrl(repo.owner, repo.repo),
      sourceLabel: `${repo.owner}/${repo.repo}`,
      rsshubTarget: null,
      rsshubIdentifier: null,
      fetchUrl: null,
    }
  }

  if (input.type === "rsshub") {
    if (!input.rsshubTarget) {
      throw new FeedError("invalid-feed", "请选择 RSSHub 追踪目标")
    }
    if (!input.rsshub) {
      throw new FeedError("fetch-failed", RSSHUB_NOT_CONFIGURED_MESSAGE)
    }
    let route: string
    try {
      route = rsshubRoute(input.rsshubTarget, source)
    } catch (error) {
      throw new FeedError("invalid-feed", error instanceof Error ? error.message : "标识无效")
    }
    const identifier = source.trim()
    return {
      sourceUrl: route,
      sourceLabel: identifier,
      rsshubTarget: input.rsshubTarget,
      rsshubIdentifier: identifier,
      fetchUrl: buildRsshubUrl(input.rsshub.baseUrl, route, input.rsshub.accessKey),
    }
  }

  const sourceUrl = await resolveRssSourceUrl(source)
  return {
    sourceUrl,
    sourceLabel: source.trim(),
    rsshubTarget: null,
    rsshubIdentifier: null,
    fetchUrl: null,
  }
}

interface InitialFetchResult {
  feedTitle: string
  items: FeedItem[]
}

/**
 * 创建/改源时先拉一次：校验源可用，并取当前条目（记已见、不推送）。
 * 错误信息按类型给明示，与创建时一致。
 */
export async function fetchInitialItems(
  address: FollowingSourceAddress,
  type: FollowingType,
): Promise<InitialFetchResult> {
  try {
    const { feed } = await fetchAndParseFeed(address.fetchUrl ?? address.sourceUrl)
    return { feedTitle: feed.title, items: feed.items }
  } catch (error) {
    if (error instanceof FeedError && (error.code === "not-found" || error.code === "gone")) {
      if (type === "github") {
        throw new FeedError(
          error.code,
          "仓库不存在、是私有仓库，或从未发布过 Release（只支持公开仓库的 Releases）",
          error.httpStatus,
        )
      }
      if (type === "rsshub") {
        throw new FeedError(
          error.code,
          `RSSHub 实例返回 ${error.httpStatus ?? 404}：路由不存在或该内容不可订阅`,
          error.httpStatus,
        )
      }
      throw error
    }
    if (error instanceof FeedError && type === "rsshub") {
      if (error.httpStatus === 403) {
        throw new FeedError("fetch-failed", "RSSHub 实例返回 403：密钥无效或无权访问该路由", 403)
      }
      if (error.code === "invalid-feed") {
        throw new FeedError(
          "invalid-feed",
          "RSSHub 返回的内容不是有效订阅：实例可能缺该路由配置，或上游已下线",
          error.httpStatus,
        )
      }
      if (error.code === "fetch-failed") {
        throw new FeedError(
          "fetch-failed",
          `RSSHub 路由 ${address.sourceUrl} 拉取失败：${error.message}`,
          error.httpStatus,
        )
      }
    }
    if (error instanceof FeedError && error.httpStatus === 403 && type !== "rsshub") {
      throw new FeedError("fetch-failed", "订阅源返回 403：无权访问或被拒绝", 403)
    }
    throw error
  }
}
