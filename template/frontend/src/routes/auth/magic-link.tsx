// Keelstone: the page of a sign-in link sent by e-mail (POST /auth/magic-link/request; the
// backend builds the address with frontend_link in app/services/email/service.py). The token is
// read from the fragment and removed from the address bar and the history (useLinkToken); a
// click redeems it, the API sets the session cookies as after a password sign-in, and the
// application opens. The first screen names the account now signed in, so a link forwarded by
// someone else (a sign-in into their account) does not go unnoticed.
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { BRAND_NAME } from "@/brand"
import { AuthService } from "@/client"
import { AuthLayout } from "@/components/Common/AuthLayout"
import { LinkRedemption } from "@/components/Common/LinkRedemption"
import {
  completeSignIn,
  endBrowserSession,
  openApplication,
} from "@/hooks/useAuth"
import { useLinkToken } from "@/hooks/useLinkToken"
import { t } from "@/i18n"

export const Route = createFileRoute("/auth/magic-link")({
  component: MagicLink,
  head: () => ({
    meta: [
      {
        title: `${t("Sign in with a link")} - ${BRAND_NAME}`,
      },
    ],
  }),
})

function MagicLink() {
  const token = useLinkToken()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  return (
    <AuthLayout>
      <LinkRedemption
        token={token}
        title={t("Sign in with a link")}
        prompt={t(
          "This link signs in to the account it was sent to. Continue only if you asked for it.",
        )}
        action={t("Log In")}
        success={t("Signed in. Opening the application...")}
        restart={{ to: "/login", label: t("Back to log in") }}
        redeem={async () => {
          // A session open in this browser ends first: the link may be for another account.
          await endBrowserSession()
          return AuthService.verifyMagicLink({ body: { token } })
        }}
        onRedeemed={async () => {
          // Data cached for an account signed in before belongs to that account.
          queryClient.clear()
          openApplication(await completeSignIn(), navigate)
        }}
      />
    </AuthLayout>
  )
}
