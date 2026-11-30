// Keelstone: the page of an invitation sent by e-mail (/invitations). The links are read from
// Mailpit, as the sign-in link is in magic-link.spec.ts; the token travels in the fragment and
// leaves the address bar once the page has read it. Only an account that confirmed the invited
// address joins: these tests confirm it with a sign-in link, which also signs the browser in.
import { expect, type Page, test } from "@playwright/test"
import { waitForEmailHtml } from "./utils/mailpit"
import {
  createUser,
  inviteToNewOrganization,
  requestSignInLink,
} from "./utils/privateApi"
import { randomEmail, randomPassword } from "./utils/random"
import { logInUser, logOutUser } from "./utils/user"

test.use({ storageState: { cookies: [], origins: [] } })

const INVITATION_LINK = /\/invitations#token=[^"]+/
const SIGN_IN_LINK = /\/auth\/magic-link#token=[^"]+/

type Request = Parameters<typeof waitForEmailHtml>[0]["request"]

async function linkSentTo(
  request: Request,
  email: string,
  subject: string,
  pattern: RegExp,
): Promise<string> {
  const html = await waitForEmailHtml({
    request,
    query: `to:${email} subject:"${subject}"`,
  })
  const link = html.match(pattern)?.[0]
  expect(link).toBeDefined()
  return link!
}

/** An organization of a new owner and the invitation e-mailed to `invitee`. */
async function invitation(request: Request, invitee: string) {
  const owner = { email: randomEmail(), password: randomPassword() }
  await createUser(owner)
  const name = `Team ${Date.now()}`
  await inviteToNewOrganization({ owner, email: invitee, name })
  const link = await linkSentTo(
    request,
    invitee,
    "invited you",
    INVITATION_LINK,
  )
  return { link, token: link.split("#token=")[1], name }
}

/** Signs the browser in with a sign-in link, which confirms the address of the account. */
async function signInByLink(page: Page, request: Request, email: string) {
  await requestSignInLink(email)
  await page.goto(await linkSentTo(request, email, "magic link", SIGN_IN_LINK))
  await page.getByRole("button", { name: "Log In" }).click()
}

/** Every address the page asks for, to prove the token never travels in one. */
function addressesRequested(page: Page): string[] {
  const urls: string[] = []
  page.on("request", (request) => urls.push(request.url()))
  return urls
}

async function expectNoTokenInTheAddress(page: Page) {
  await expect(page).toHaveURL(/\/invitations$/)
  expect(await page.evaluate(() => window.location.hash)).toBe("")
}

const keptLink = (page: Page) =>
  page.evaluate(() => window.sessionStorage.getItem("pending_link"))

test("An invitation is accepted on a click and leaves no token behind", async ({
  page,
  request,
}) => {
  const invitee = randomEmail()
  await createUser({ email: invitee, password: randomPassword() })
  const { link, token, name } = await invitation(request, invitee)
  await signInByLink(page, request, invitee)
  await page.waitForURL("/")
  const requested = addressesRequested(page)

  await page.goto(link)

  await expectNoTokenInTheAddress(page)
  // Opening the page accepts nothing: a click does.
  await expect(page.getByRole("heading", { name: "Invitation" })).toBeVisible()
  await page.getByRole("button", { name: "Accept the invitation" }).click()

  await page.waitForURL("/organizations")
  await expect(page.getByText(name)).toBeVisible()
  expect(requested.filter((url) => url.includes(token))).toEqual([])
})

test("A reader without a session signs in and comes back to the invitation", async ({
  page,
  request,
}) => {
  const invitee = randomEmail()
  await createUser({ email: invitee, password: randomPassword() })
  const { link, token, name } = await invitation(request, invitee)
  const requested = addressesRequested(page)

  await page.goto(link)
  await expectNoTokenInTheAddress(page)
  await expect(
    page.getByRole("button", { name: "Accept the invitation" }),
  ).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Log In" })).toBeVisible()

  // Signing in, here with a link that also confirms the address, leads back to the invitation.
  await signInByLink(page, request, invitee)
  await page.waitForURL("/invitations")
  await page.getByRole("button", { name: "Accept the invitation" }).click()
  await page.waitForURL("/organizations")
  await expect(page.getByText(name)).toBeVisible()
  // The token kept for the round trip is gone once the invitation is accepted.
  expect(await keptLink(page)).toBeNull()
  expect(requested.filter((url) => url.includes(token))).toEqual([])
})

test("Signing out forgets an invitation kept for the sign-in", async ({
  page,
  request,
}) => {
  const invitee = { email: randomEmail(), password: randomPassword() }
  await createUser(invitee)
  const { link } = await invitation(request, invitee.email)
  await page.goto(link)
  await expect(page.getByRole("link", { name: "Log In" })).toBeVisible()
  expect(await keptLink(page)).not.toBeNull()

  await page.getByRole("link", { name: "Log In" }).click()
  await page.getByTestId("email-input").fill(invitee.email)
  await page.getByTestId("password-input").fill(invitee.password)
  await page.getByRole("button", { name: "Log In" }).click()
  await page.waitForURL("/invitations")
  await page.goto("/")
  await logOutUser(page)

  // Whoever uses the browser next finds nothing.
  expect(await keptLink(page)).toBeNull()
})

test("An address not confirmed yet is asked to confirm it", async ({
  page,
  request,
}) => {
  const invitee = { email: randomEmail(), password: randomPassword() }
  await createUser(invitee)
  const { link } = await invitation(request, invitee.email)
  await logInUser(page, invitee.email, invitee.password)

  await page.goto(link)
  await page.getByRole("button", { name: "Accept the invitation" }).click()

  await expect(
    page.getByText(
      "Confirm your e-mail address first: follow a sign-in link sent to it, then open this link again from its e-mail.",
    ),
  ).toBeVisible()
  expect(await keptLink(page)).toBeNull()
  await page
    .getByRole("button", { name: `Send a sign-in link to ${invitee.email}` })
    .click()
  await expect(
    page.getByText(`A sign-in link has been sent to ${invitee.email}.`),
  ).toBeVisible()
  await linkSentTo(request, invitee.email, "magic link", SIGN_IN_LINK)
})

test("A link of the earlier form, with the token in the path, still works", async ({
  page,
  request,
}) => {
  const invitee = randomEmail()
  await createUser({ email: invitee, password: randomPassword() })
  const { token, name } = await invitation(request, invitee)
  await signInByLink(page, request, invitee)
  await page.waitForURL("/")

  await page.goto(`/invitations/${token}`)

  await expectNoTokenInTheAddress(page)
  await page.getByRole("button", { name: "Accept the invitation" }).click()
  await page.waitForURL("/organizations")
  await expect(page.getByText(name)).toBeVisible()
})

test("Another account is told to sign in with the invited address", async ({
  page,
  request,
}) => {
  const other = { email: randomEmail(), password: randomPassword() }
  await createUser(other)
  const { link } = await invitation(request, randomEmail())
  await logInUser(page, other.email, other.password)

  await page.goto(link)
  await page.getByRole("button", { name: "Accept the invitation" }).click()

  await expect(
    page.getByText(
      "This link was sent to another address. Sign in with the address that received it, then open the link again from the e-mail.",
    ),
  ).toBeVisible()
  // Nothing is kept for the next sign-in, and the refusal did not end the session.
  expect(await keptLink(page)).toBeNull()
  await page.goto("/")
  await expect(page.getByText("Welcome back.")).toBeVisible()
})

test("A page opened without a token offers nothing to accept", async ({
  page,
}) => {
  await page.goto("/invitations")

  await expect(
    page.getByRole("button", { name: "Accept the invitation" }),
  ).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Go Home" })).toBeVisible()
})
