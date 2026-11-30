// Keelstone: the page of a link sent by e-mail that redeems a single-use token (a sign-in link,
// an invitation). The token is redeemed on a deliberate click, never when the page loads: a mail
// scanner that opens links, scripts included, must not spend the link or receive the session
// meant for its reader. Each refusal the API names in `details.reason` (app/core/security.py,
// LINK_*) has its own text (lib/links.ts); other refusals (a disabled account, a scheduled deletion) show the
// API's own message, already in the user's language. Screens give the texts of their link.
// A link that needs a signed-in account (`signIn`) offers to sign in first instead.
import { type LinkProps, Link as RouterLink } from "@tanstack/react-router"
import { type ReactNode, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { LoadingButton } from "@/components/ui/loading-button"
import { N_, t } from "@/i18n"
import { type LinkFailure, linkFailure } from "@/lib/links"

export type LinkState = "ready" | "redeeming" | "success" | LinkFailure

const FAILURE_TEXT: Record<
  Exclude<LinkFailure, "refused" | "failed" | "signed_out">,
  string
> = {
  expired: N_(
    "This link has expired. Links sent by e-mail work for a limited time.",
  ),
  used: N_("This link has already been used. Each link works once."),
  revoked: N_("This link has been withdrawn by whoever sent it."),
  wrong_account: N_(
    "This link was sent to another address. Sign in with the address that received it, then open the link again from the e-mail.",
  ),
  unverified: N_(
    "Confirm your e-mail address first: follow a sign-in link sent to it, then open this link again from its e-mail.",
  ),
  invalid: N_(
    "This link is not valid. Open it again from the e-mail, without changing it.",
  ),
  network: N_(
    "The server could not be reached. Check your connection and try again.",
  ),
}

const RETRYABLE: ReadonlySet<LinkState> = new Set(["failed", "network"])
const SETTLED_WELL: ReadonlySet<LinkState> = new Set([
  "ready",
  "redeeming",
  "success",
  "signed_out",
])

/** A page the user can go on to. */
export interface LinkAction {
  to: LinkProps["to"]
  label: string
}

export interface LinkRedemptionProps {
  /** The token of the link (useLinkToken); "" shows the link as invalid. */
  token: string
  title: string
  /** Shown before the click: what following the link will do. */
  prompt: string
  /** Label of the button that redeems the link. */
  action: string
  /** Shown once the link has been redeemed. */
  success: string
  /** Sends the token to the API; rejects when the API refuses it. */
  redeem: () => Promise<unknown>
  /** Runs after a successful redemption (store the session, open the next page). */
  onRedeemed?: () => Promise<void> | void
  /** Runs each time an attempt ends, with the state it led to. */
  onOutcome?: (state: LinkState) => void
  /** Where the user goes on from a link that cannot be used. */
  restart: LinkAction
  /**
   * The link needs a signed-in account. Without one the page shows `prompt` and `actions`
   * (sign in, register) instead of redeeming; so does a refusal for want of a session.
   */
  signIn?: { signedIn: boolean; prompt: string; actions: LinkAction[] }
  /** Shown under the text in the given states: what the reader can do about it. */
  followUp?: Partial<Record<LinkState, ReactNode>>
}

export function LinkRedemption({
  token,
  title,
  prompt,
  action,
  success,
  redeem,
  onRedeemed,
  onOutcome,
  restart,
  signIn,
  followUp,
}: LinkRedemptionProps) {
  const [state, setState] = useState<LinkState>(() => {
    if (!token) return "invalid"
    return signIn && !signIn.signedIn ? "signed_out" : "ready"
  })
  const [message, setMessage] = useState<string>()
  // A second click before the state is rendered again must not send the token twice.
  const busy = useRef(false)

  const submit = async () => {
    if (busy.current || state === "success") return
    busy.current = true
    setState("redeeming")
    try {
      await redeem()
    } catch (error) {
      const failure = linkFailure(error, { session: Boolean(signIn) })
      setMessage(failure.message)
      setState(failure.state)
      busy.current = false
      onOutcome?.(failure.state)
      return
    }
    setState("success")
    onOutcome?.("success")
    try {
      await onRedeemed?.()
    } catch (error) {
      // The link is spent: the user goes on from the restart page.
      setMessage(linkFailure(error).message)
      setState("refused")
    }
  }

  const text = (): string => {
    switch (state) {
      case "ready":
      case "redeeming":
        return prompt
      case "success":
        return success
      case "signed_out":
        return signIn?.prompt ?? t(FAILURE_TEXT.invalid)
      case "refused":
      case "failed":
        return message ?? t("Something went wrong.")
      default:
        return t(FAILURE_TEXT[state])
    }
  }
  const failed = !SETTLED_WELL.has(state)
  const canSubmit =
    state === "ready" || state === "redeeming" || RETRYABLE.has(state)

  return (
    <div className="flex flex-col gap-6" data-link-state={state}>
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-2xl font-bold">{title}</h1>
        <p
          role={failed ? "alert" : "status"}
          className={
            failed
              ? "text-sm text-destructive"
              : "text-sm text-muted-foreground"
          }
        >
          {text()}
        </p>
      </div>
      {canSubmit && (
        <LoadingButton
          type="button"
          className="w-full"
          loading={state === "redeeming"}
          onClick={submit}
        >
          {RETRYABLE.has(state) ? t("Try again") : action}
        </LoadingButton>
      )}
      {followUp?.[state]}
      {state === "signed_out" && (
        <div className="flex flex-col gap-2">
          {signIn?.actions.map((item, index) => (
            <Button
              key={String(item.to)}
              asChild
              className="w-full"
              variant={index === 0 ? "default" : "outline"}
            >
              <RouterLink to={item.to}>{item.label}</RouterLink>
            </Button>
          ))}
        </div>
      )}
      {failed && (
        <div className="text-center text-sm">
          <RouterLink to={restart.to} className="underline underline-offset-4">
            {restart.label}
          </RouterLink>
        </div>
      )}
    </div>
  )
}
