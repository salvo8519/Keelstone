// Keelstone: sends a sign-in link to the address of an account (POST /auth/magic-link/request).
// Following that link proves control of the address, which confirms it (email_verified): the
// way to confirm an address the API asks for, as before accepting an invitation. The API
// answers the same for every address, so the text says only that a link was sent.
import { useState } from "react"

import { AuthService } from "@/client"
import { LoadingButton } from "@/components/ui/loading-button"
import { t } from "@/i18n"

type Sending = "idle" | "sending" | "sent" | "failed"

export interface SignInLinkRequestProps {
  /** The address that receives the link. */
  email: string
}

export function SignInLinkRequest({ email }: SignInLinkRequestProps) {
  const [sending, setSending] = useState<Sending>("idle")

  const send = async () => {
    if (sending === "sending") return
    setSending("sending")
    try {
      await AuthService.requestMagicLink({ body: { email } })
      setSending("sent")
    } catch {
      setSending("failed")
    }
  }

  if (sending === "sent") {
    return (
      <p role="status" className="text-center text-sm text-muted-foreground">
        {t("A sign-in link has been sent to {{email}}.", { email })}
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <LoadingButton
        type="button"
        variant="outline"
        className="w-full"
        loading={sending === "sending"}
        onClick={send}
      >
        {t("Send a sign-in link to {{email}}", { email })}
      </LoadingButton>
      {sending === "failed" && (
        <p role="alert" className="text-center text-sm text-destructive">
          {t("The link could not be sent. Try again in a few minutes.")}
        </p>
      )}
    </div>
  )
}
