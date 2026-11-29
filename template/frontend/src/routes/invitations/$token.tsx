// Keelstone: invitation links sent before the token moved into the fragment carried it in the
// path (/invitations/<token>). They keep working until they expire: the token moves into the
// fragment of the page of the invitation, in place of this address in the history, and that
// page removes it from the address bar (useLinkToken). The request for this address has
// already reached the web server, which is why new links never use it.
import { createFileRoute, redirect } from "@tanstack/react-router"

import { linkFragment } from "@/lib/links"
import { INVITATION_PAGE } from "./index"

export const Route = createFileRoute("/invitations/$token")({
  beforeLoad: ({ params }) => {
    // A redirect replaces the current entry of the history.
    throw redirect({ to: INVITATION_PAGE, hash: linkFragment(params.token) })
  },
})
