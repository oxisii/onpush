import NextAuth from "next-auth";
import { headers } from "next/headers";
import CredentialsProvider from "next-auth/providers/credentials";
import GithubProvider from "next-auth/providers/github";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { getDb } from "@/lib/db";
import { eq } from "drizzle-orm";
import { users, accounts } from "@/lib/db/schema";
import { authSchema } from "./validation";
import { generateAvatarUrl } from "./avatar";
import {
    claimGithubInit,
    findGithubBinding,
    githubInitAllowed,
    hasAnyUser,
    resolveGithubSigninDecision,
    setGithubLogin,
    verifyCredentialsAndUpgrade,
} from "./profile-service";
import { consumeRateLimit, LOGIN_RATE_LIMIT, LOGIN_IP_RATE_LIMIT } from "./rate-limit";
import { ensureSessionRecord, sessionRecordId } from "./session-store";
import { AUTH_SESSION_MAX_AGE, authCookies } from "./auth-cookies";

export const {
    handlers: { GET, POST },
    auth
} = NextAuth(() => ({
    secret: process.env.AUTH_SECRET!,
    adapter: DrizzleAdapter(getDb(), {
        usersTable: users,
            accountsTable: accounts,
        }),
        session: {
            strategy: "jwt",
            maxAge: AUTH_SESSION_MAX_AGE,
        },
        cookies: authCookies(),
        pages: {
            error: "/login",
        },
        providers: [
            GithubProvider({
                clientId: process.env.AUTH_GITHUB_ID!,
                clientSecret: process.env.AUTH_GITHUB_SECRET!,
            }),
            CredentialsProvider({
                name: "credentials",
                credentials: {
                    username: { label: "用户名", type: "text", placeholder: "请输入用户名" },
                    password: { label: "密码", type: "password", placeholder: "请输入密码" },
                },
                async authorize(credentials) {
                    if (!credentials) {
                        throw new Error("请输入用户名和密码")
                    }

                    const { username, password } = credentials

                    try {
                        authSchema.parse({ username, password })
                        // eslint-disable-next-line @typescript-eslint/no-unused-vars
                    } catch (error) {
                        throw new Error("输入格式不正确")
                    }

                    const db = getDb()
                    const ip = (await headers()).get("cf-connecting-ip") ?? "unknown"
                    if (!(await consumeRateLimit(db, `rl:auth:ip:${ip}`, LOGIN_IP_RATE_LIMIT))) {
                        throw new Error("尝试过于频繁，请稍后再试")
                    }
                    if (!(await consumeRateLimit(db, `rl:auth:user:${username as string}`, LOGIN_RATE_LIMIT))) {
                        throw new Error("尝试过于频繁，请稍后再试")
                    }

                    const user = await db.query.users.findFirst({
                        where: eq(users.username, username as string),
                    })

                    if (!user) {
                        throw new Error("用户名或密码错误")
                    }

                    const isValid = await verifyCredentialsAndUpgrade(db, user, password as string)
                    if (!isValid) {
                        throw new Error("用户名或密码错误")
                    }

                    return {
                        ...user,
                        password: undefined,
                    }
                },
            })
        ],
        callbacks: {
            async signIn({ account, profile }) {
                if (account?.provider === "github") {
                    const db = getDb()
                    const binding = await findGithubBinding(db)
                    const anyUser = await hasAnyUser(db)
                    const githubId = String(account.providerAccountId)
                    if (!anyUser) {
                        if (!githubInitAllowed(githubId, {
                            DISABLE_REGISTER: process.env.DISABLE_REGISTER,
                            GITHUB_INIT_ALLOWED_ID: process.env.GITHUB_INIT_ALLOWED_ID,
                        })) return false
                        if (!(await claimGithubInit(db, githubId))) return false
                    }
                    const decision = resolveGithubSigninDecision(
                        {
                            anyUser,
                            boundId: binding?.providerAccountId ?? null,
                        },
                        githubId,
                    )
                    if (decision === "deny") return false
                    if (typeof profile?.login === "string" && profile.login) {
                        await setGithubLogin(db, profile.login)
                    }
                    return true
                }
                return true
            },
            async session({ token, session }) {
                if (token && session.user) {
                    session.user.id = token.id as string
                    session.user.name = token.name as string
                    session.user.username = token.username as string
                    session.user.image = token.image as string
                    session.sid = token.sid as string | undefined
                }
                return session;
            },
            async jwt({ token, user }) {
                if (user) {
                    token.id = user.id
                    token.name = user.name || user.username
                    token.username = user.username
                    token.image = user.image || generateAvatarUrl(token.name as string)
                    token.sid = token.sid ?? crypto.randomUUID()
                    try {
                        const recordId = await sessionRecordId(token.sid as string)
                        await ensureSessionRecord(getDb(), {
                            id: recordId,
                            userId: String(token.id),
                            expiresAt: new Date(Date.now() + AUTH_SESSION_MAX_AGE * 1000),
                        })
                    } catch (error) {
                        console.warn("[auth] session persist failed", error)
                    }
                }
                return token
            },
    }
}));