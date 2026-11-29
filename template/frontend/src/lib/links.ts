// Keelstone: how a link sent by e-mail ended when the API did not accept it, for the page of
// the link (components/Common/LinkRedemption.tsx). No imports from the interface, so that the
// unit tests run without a browser.
import { AxiosError } from "axios"

/** How a redemption ended when it did not succeed. */
export type LinkFailure =
  | "expired" // a genuine link past its lifetime
  | "used" // already redeemed, or voided by a later change of the account
  | "invalid" // altered, incomplete, of another kind, or its subject is gone
  | "refused" // the link is fine but the account may not use it: the API says why
  | "failed" // the server did not complete the request; it can be sent again
  | "network" // the server could not be reached; it can be sent again

// The reasons the API names in `details.reason` (LINK_* in app/core/security.py).
const LINK_REASONS = ["expired", "used", "invalid"] as const

type Problem = { detail?: unknown; details?: { reason?: unknown } }

/** The state a failed redemption leads to, with the API's message where it has one. */
export function linkFailure(error: unknown): {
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
  // A link whose subject is gone (a deleted account, a withdrawn invitation) is of no use.
  if (status === 404) return { state: "invalid" }
  const message =
    typeof problem.detail === "string" && problem.detail
      ? problem.detail
      : undefined
  return {
    state: status === 401 || status === 403 ? "refused" : "failed",
    message,
  }
}
