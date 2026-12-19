import type { Session } from "@opencode-ai/sdk/v2/client"

export type SessionUsage = {
  cost: number
  tokens: {
    input: number
    output: number
    reasoning: number
    cache: {
      read: number
      write: number
    }
  }
}

type SessionUsageSource = Pick<Session, "cost" | "tokens"> | null | undefined

export function emptySessionUsage(): SessionUsage {
  return {
    cost: 0,
    tokens: {
      input: 0,
      output: 0,
      reasoning: 0,
      cache: { read: 0, write: 0 },
    },
  }
}

export function addSessionUsage(total: SessionUsage, session: Pick<Session, "cost" | "tokens">): void {
  if (typeof session.cost === "number") total.cost += session.cost
  const tokens = session.tokens
  if (!tokens) return
  total.tokens.input += tokens.input ?? 0
  total.tokens.output += tokens.output ?? 0
  total.tokens.reasoning += tokens.reasoning ?? 0
  total.tokens.cache.read += tokens.cache?.read ?? 0
  total.tokens.cache.write += tokens.cache?.write ?? 0
}

export function hasSessionUsage(usage: SessionUsage): boolean {
  return usage.cost > 0
    || usage.tokens.input > 0
    || usage.tokens.output > 0
    || usage.tokens.reasoning > 0
    || usage.tokens.cache.read > 0
    || usage.tokens.cache.write > 0
}

export function mergeSessionUsage(
  session: SessionUsageSource,
  subagentUsage: SessionUsage | null | undefined,
): Pick<Session, "cost" | "tokens"> | null {
  if (!session && !subagentUsage) return null
  if (!subagentUsage) return session ?? null

  const tokens = session?.tokens
  return {
    cost: (typeof session?.cost === "number" ? session.cost : 0) + subagentUsage.cost,
    tokens: {
      input: (tokens?.input ?? 0) + subagentUsage.tokens.input,
      output: (tokens?.output ?? 0) + subagentUsage.tokens.output,
      reasoning: (tokens?.reasoning ?? 0) + subagentUsage.tokens.reasoning,
      cache: {
        read: (tokens?.cache?.read ?? 0) + subagentUsage.tokens.cache.read,
        write: (tokens?.cache?.write ?? 0) + subagentUsage.tokens.cache.write,
      },
    },
  }
}
