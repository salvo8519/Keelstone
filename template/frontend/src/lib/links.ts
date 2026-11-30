// Keelstone: links sent by e-mail. How a redemption ended when the API did not accept it, for
// the page of the link (components/Common/LinkRedemption.tsx), and the token of a link kept in
// this tab while its reader signs in. No imports from the interface, so that the unit tests run
// without a browser.
import { AxiosError } from "axios"

/** The name of the token in the fragment of a link (`#token=...`, frontend_link in the API). */
export const LINK_TOKEN = "token"

/** The fragment that carries `token`, for a link built by the frontend itself. */
export const linkFragment = (token: string): string =>
  new URLSearchParams({ [LINK_TOKEN]: token }).toString()

/** How a redemption ended when it did not succeed. */
export type LinkFailure =
  | "expired" // a genuine link past its lifetime
  | "used" // already redeemed, or voided by a later change of the account
  | "revoked" // withdrawn by whoever sent it
  | "invalid" // altered, incomplete, of another kind, or its subject is gone
  | "wrong_account" // sent to another address than the signed-in account's
  | "unverified" // the signed-in account has not confirmed its address yet
  | "signed_out" // the link needs a signed-in account and there is none
  | "refused" // the link is fine but the account may not use it: the API says why
  | "failed" // the server did not complete the request; it can be sent again
  | "network" // the server could not be reached; it can be sent again

// The reasons the API names in `details.reason` (LINK_* in app/core/security.py).
const LINK_REASONS = [
  "expired",
  "used",
  "revoked",
  "invalid",
  "wrong_account",
  "unverified",
] as const

// Answers that may succeed when the same request is sent again.
const RETRYABLE_STATUS = new Set([408, 429])

type Problem = { detail?: unknown; details?: { reason?: unknown } }

export interface LinkFailureOptions {
  /**
   * The link is redeemed within the session of the browser (an invitation): a 401 means the
   * session is over, not that the link was refused.
   */
  session?: boolean
}

/** The state a failed redemption leads to, with the API's message where it has one. */
export function linkFailure(
  error: unknown,
  options: LinkFailureOptions = {},
): {
  state: LinkFailure
  message?: string
} {
  if (!(error instanceof AxiosError) || !error.response) {
    return { state: error instanceof AxiosError ? "network" : "failed" }
  }
  const { status, data } = error.response
  const problem = (data ?? {}) as Problem
  const known = LINK_REASONS.find(
    (candidate) => candidate === problem.details?.reason,
  )
  if (known) return { state: known }
  if (options.session && status === 401) return { state: "signed_out" }
  // A link whose subject is gone (a deleted account, a withdrawn invitation) is of no use.
  if (status === 404) return { state: "invalid" }
  const message =
    typeof problem.detail === "string" && problem.detail
      ? problem.detail
      : undefined
  // Any other refusal (a seat limit, an existing membership, a disabled account) stays one
  // when the request is sent again: the API's message says why.
  const retryable = status >= 500 || RETRYABLE_STATUS.has(status)
  return { state: retryable ? "failed" : "refused", message }
}

/**
 * The pages a reader may be sent back to after signing in, the only values a kept link may
 * name: a closed list, so a stored value never leads anywhere else (another site included).
 */
export const LINK_PAGES = {
  invitation: "/invitations",
} as const

export type LinkPage = (typeof LINK_PAGES)[keyof typeof LINK_PAGES]

const RETURN_PAGES: ReadonlySet<string> = new Set(Object.values(LINK_PAGES))

/** How long a token is kept for the round trip through the sign-in. */
export const PENDING_LINK_LIFETIME_MS = 30 * 60 * 1000

/** The page and token of a link whose reader went to sign in. */
export interface PendingLink {
  path: LinkPage
  token: string
}

const PENDING_LINK = "pending_link"

/**
 * The token of a link kept for the round trip through the sign-in (or the registration) that
 * the link needs, so that the reader comes back to it. It stays in `sessionStorage`: this tab
 * only, gone when the tab closes, and never in an address, where the access log of the server,
 * the Referer and the history would keep it. It is forgotten after
 * `PENDING_LINK_LIFETIME_MS`, when the session of the browser ends (useAuth.ts) and once the
 * page of the link settles it.
 */
export function pendingLinks(
  storage: () => Storage | undefined,
  now: () => number = Date.now,
) {
  const clear = (): void => storage()?.removeItem(PENDING_LINK)
  const read = (): (PendingLink & { expires: number }) | null => {
    let value: { path?: unknown; token?: unknown; expires?: unknown } | null
    try {
      value = JSON.parse(storage()?.getItem(PENDING_LINK) ?? "null")
    } catch {
      value = null
    }
    if (
      typeof value?.path !== "string" ||
      !RETURN_PAGES.has(value.path) ||
      typeof value.token !== "string" ||
      typeof value.expires !== "number" ||
      value.expires <= now()
    ) {
      if (value !== null) clear()
      return null
    }
    return {
      path: value.path as LinkPage,
      token: value.token,
      expires: value.expires,
    }
  }
  return {
    /** The link waiting for a sign-in, if any. */
    get: (): PendingLink | null => {
      const link = read()
      return link && { path: link.path, token: link.token }
    },
    /** The token kept for the page `path`, or "" when the waiting link is of another page. */
    token: (path: LinkPage): string => {
      const link = read()
      return link?.path === path ? link.token : ""
    },
    keep: (link: PendingLink): void => {
      if (!RETURN_PAGES.has(link.path)) return
      // The same link kept again (each visit without a session) keeps its first expiry: the
      // lifetime is counted from the first time, not renewed.
      const kept = read()
      const expires =
        kept?.path === link.path && kept.token === link.token
          ? kept.expires
          : now() + PENDING_LINK_LIFETIME_MS
      storage()?.setItem(PENDING_LINK, JSON.stringify({ ...link, expires }))
    },
    clear,
  }
}

export const pendingLink = pendingLinks(() => globalThis.sessionStorage)
