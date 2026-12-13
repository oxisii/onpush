/// <reference types="@cloudflare/workers-types" />

declare global {
  interface CloudflareEnv {
    DB: D1Database;
    ASSETS: Fetcher;
    AUTH_SECRET: string;
    AUTH_GITHUB_ID: string;
    AUTH_GITHUB_SECRET: string;
    DISABLE_REGISTER: string;
    GITHUB_INIT_ALLOWED_ID?: string;
    AUTH_TRUST_HOST: string;
    WEIXIN_CHANNEL_VERSION?: string;
    WEIXIN_APP_ID?: string;
    RSSHUB_BASE_URL?: string;
    RSSHUB_ACCESS_KEY?: string;
    CRON_INTERVAL_MINUTES?: string;
    CMCC_GATEWAY: DurableObjectNamespace;
    CMCC_API_KEY?: string;
    CMCC_SERVER_URL?: string;
    CMCC_UPLOAD_URL?: string;
    CMCC_VERSION?: string;
    CMCC_DEFAULT_RECIPIENT?: string;
    QQ_GATEWAY: DurableObjectNamespace;
    QQ_API_BASE?: string;
    QQ_TOKEN_URL?: string;
    QQ_DEFAULT_RECIPIENT?: string;
    AI: Ai;
  }

  type Env = CloudflareEnv
}

declare module "next-auth" {
  interface User {
    username?: string | null
  }
  interface Session {
    user: User
  }
}

export type { Env }
