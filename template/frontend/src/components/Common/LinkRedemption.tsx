// Keelstone: the page of a link sent by e-mail that redeems a single-use token (a sign-in link,
// an invitation). The token is redeemed on a deliberate click, never when the page loads: a mail
// scanner that opens links, scripts included, must not spend the link or receive the session
// meant for its reader. Each refusal the API names in `details.reason` (app/core/security.py,
// LINK_*) has its own text (lib/links.ts); other refusals (a disabled account, a scheduled deletion) show the
// API's own message, already in the user's language. Screens give the texts of their link.
import { type LinkProps, Link as RouterLink } from "@tanstack/react-router"
import { useRef, useState } from "react"

import { LoadingButton } from "@/components/ui/loading-button"
import { N_, t } from "@/i18n"
import { type LinkFailure, linkFailure } from "@/lib/links"

export type LinkState = "ready" | "redeeming" | "success" | LinkFailure

const FAILURE_TEXT: Record<
  Exclude<LinkFailure, "refused" | "failed">,
  string
> = {
  expired: N_(
    "This link has expired. Links sent by e-mail work for a limited time.",
  ),
  used: N_("This link has already been used. Each link works once."),
  invalid: N_(
    "This link is not valid. Open it again from the e-mail, without changing it.",
  ),
  network: N_(
    "The server could not be reached. Check your connection and try again.",
  ),
}

const RETRYABLE: ReadonlySet<LinkState> = new Set(["failed", "network"])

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
  /** Where the user goes on from a link that cannot be used. */
  restart: { to: LinkProps["to"]; label: string }
}

export function LinkRedemption({
  token,
  title,
  prompt,
  action,
  success,
  redeem,
  onRedeemed,
  restart,
}: LinkRedemptionProps) {
  const [state, setState] = useState<LinkState>(token ? "ready" : "invalid")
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
      const failure = linkFailure(error)
      setMessage(failure.message)
      setState(failure.state)
      busy.current = false
      return
    }
    setState("success")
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
      case "refused":
      case "failed":
        return message ?? t("Something went wrong.")
      default:
        return t(FAILURE_TEXT[state])
    }
  }
  const failed = !["ready", "redeeming", "success"].includes(state)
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
