// Keelstone: the page of an invitation sent by e-mail (InvitationService.invite; the backend
// builds the address with frontend_link). The token is read from the fragment and removed from
// the address bar and the history (useLinkToken); a click accepts the invitation, so that a mail
// scanner that opens the link accepts nothing. Accepting needs the account of the invited
// address, with the address confirmed: a reader without a session is offered to sign in or
// register, and the token waits in this tab (pendingLink, lib/links.ts) until the sign-in brings
// the reader back here; it never travels in an address. A reader whose address is not confirmed
// is offered a sign-in link, which confirms it. The API receives the token in the body.
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { BRAND_NAME } from "@/brand"
import { InvitationsService } from "@/client"
import { SignInLinkRequest } from "@/components/Auth/SignInLinkRequest"
import { AuthLayout } from "@/components/Common/AuthLayout"
import {
  LinkRedemption,
  type LinkState,
} from "@/components/Common/LinkRedemption"
import useAuth, { isLoggedIn } from "@/hooks/useAuth"
import { useLinkToken } from "@/hooks/useLinkToken"
import { t } from "@/i18n"
import { LINK_PAGES, pendingLink } from "@/lib/links"
import { session } from "@/lib/session"

/** The address of this page, without its token. */
export const INVITATION_PAGE = LINK_PAGES.invitation

// After any other outcome the token is forgotten: another account, or an address still to be
// confirmed, opens the link again from the e-mail, so a browser shared with someone else keeps
// nothing for the next person.
// Outcomes after which the same click may succeed: the token stays where it is.
const RETRY: ReadonlySet<LinkState> = new Set(["failed", "network"])

const keepForSignIn = (token: string) =>
  pendingLink.keep({ path: INVITATION_PAGE, token })

export const Route = createFileRoute("/invitations/")({
  component: Invitation,
  head: () => ({
    meta: [
      {
        title: `${t("Invitation")} - ${BRAND_NAME}`,
      },
    ],
  }),
})

function Invitation() {
  const fromLink = useLinkToken()
  const [kept] = useState(() => pendingLink.token(INVITATION_PAGE))
  const token = fromLink || kept
  const signedIn = isLoggedIn()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuth()

  useEffect(() => {
    if (token && !signedIn) keepForSignIn(token)
  }, [token, signedIn])

  return (
    <AuthLayout>
      <LinkRedemption
        token={token}
        title={t("Invitation")}
        prompt={t(
          "You have been invited to join an organization. Accept only if you expected this invitation.",
        )}
        action={t("Accept the invitation")}
        success={t("Invitation accepted. Opening your organizations...")}
        restart={{ to: "/", label: t("Go Home") }}
        signIn={{
          signedIn,
          prompt: t(
            "To accept the invitation, sign in with the address that received it. Without an account, sign up with that address first.",
          ),
          actions: [
            { to: "/login", label: t("Log In") },
            { to: "/signup", label: t("Sign Up") },
          ],
        }}
        followUp={{
          unverified: user ? <SignInLinkRequest email={user.email} /> : null,
        }}
        redeem={() => InvitationsService.acceptInvitation({ body: { token } })}
        onOutcome={(state) => {
          // The session ended on the server (the renewal failed): the browser forgets it too.
          if (state === "signed_out") session.signOut()
          if (state === "signed_out") keepForSignIn(token)
          else if (!RETRY.has(state)) pendingLink.clear()
        }}
        onRedeemed={async () => {
          await queryClient.invalidateQueries()
          navigate({ to: "/organizations" })
        }}
      />
    </AuthLayout>
  )
}
