// Keelstone: the page of a sign-in link sent by e-mail (/auth/magic-link). The link is read from
// Mailpit, as the reset link is in reset-password.spec.ts.
import { expect, type Page, test } from "@playwright/test"
import { API_PREFIX } from "../src/lib/api"
import { waitForEmailHtml } from "./utils/mailpit"
import { createUser, requestSignInLink } from "./utils/privateApi"
import { randomEmail, randomPassword } from "./utils/random"
import { logInUser } from "./utils/user"

test.use({ storageState: { cookies: [], origins: [] } })

const LINK = /\/auth\/magic-link#token=[^"]+/

async function signInLink(
  request: Parameters<typeof waitForEmailHtml>[0]["request"],
  email: string,
): Promise<string> {
  await requestSignInLink(email)
  const html = await waitForEmailHtml({
    request,
    query: `to:${email} subject:"magic link"`,
  })
  const link = html.match(LINK)?.[0]
  expect(link).toBeDefined()
  return link!
}

/** Every address the page asks for, to prove the token never travels in one. */
function addressesRequested(page: Page): string[] {
  const urls: string[] = []
  page.on("request", (request) => urls.push(request.url()))
  return urls
}

test("A sign-in link signs the user in and leaves no token behind", async ({
  page,
  request,
}) => {
  const email = randomEmail()
  await createUser({ email, password: randomPassword() })
  const link = await signInLink(request, email)
  const token = link.split("#token=")[1]
  const requested = addressesRequested(page)

  await page.goto(link)

  // The token leaves the address bar and the history once the page has read it.
  await expect(page).toHaveURL(/\/auth\/magic-link$/)
  expect(await page.evaluate(() => window.location.hash)).toBe("")
  // Opening the page redeems nothing: a click does.
  await expect(
    page.getByRole("heading", { name: "Sign in with a link" }),
  ).toBeVisible()

  await page.getByRole("button", { name: "Log In" }).click()

  await page.waitForURL("/")
  await expect(page.getByText("Welcome back.")).toBeVisible()
  // The first screen names the account the link opened.
  await expect(page.getByTestId("signed-in-as")).toHaveText(
    `Signed in as ${email}`,
  )
  expect(requested.filter((url) => url.includes(token))).toEqual([])
})

test("A sign-in link ends the session it replaces", async ({
  page,
  request,
}) => {
  const first = { email: randomEmail(), password: randomPassword() }
  const second = randomEmail()
  await createUser(first)
  await createUser({ email: second, password: randomPassword() })
  await logInUser(page, first.email, first.password)
  const refresh = (await page.context().cookies()).find(
    (cookie) => cookie.name === "refresh_token",
  )
  expect(refresh).toBeDefined()

  await page.goto(await signInLink(request, second))
  await page.getByRole("button", { name: "Log In" }).click()
  await page.waitForURL("/")
  await expect(page.getByTestId("signed-in-as")).toHaveText(
    `Signed in as ${second}`,
  )

  // The refresh token of the first account was revoked, not only overwritten.
  const renewed = await request.post(
    `${process.env.VITE_API_URL}${API_PREFIX}/auth/session/refresh`,
    {
      headers: {
        Cookie: `refresh_token=${refresh!.value}`,
        Origin: new URL(page.url()).origin,
      },
    },
  )
  expect(renewed.status()).toBe(401)
})

test("A sign-in link works once", async ({ browser, request }) => {
  const email = randomEmail()
  await createUser({ email, password: randomPassword() })
  const link = await signInLink(request, email)

  const first = await browser.newPage()
  await first.goto(link)
  await first.getByRole("button", { name: "Log In" }).click()
  await first.waitForURL("/")

  const second = await browser.newPage()
  await second.goto(link)
  await second.getByRole("button", { name: "Log In" }).click()

  await expect(
    second.getByText("This link has already been used. Each link works once."),
  ).toBeVisible()
  await expect(
    second.getByRole("link", { name: "Back to log in" }),
  ).toBeVisible()
})

test("An altered sign-in link is invalid", async ({ page }) => {
  await page.goto("/auth/magic-link#token=not-a-token")
  await page.getByRole("button", { name: "Log In" }).click()

  await expect(
    page.getByText(
      "This link is not valid. Open it again from the e-mail, without changing it.",
    ),
  ).toBeVisible()
})

test("A page opened without a token offers no sign-in", async ({ page }) => {
  await page.goto("/auth/magic-link")

  await expect(page.getByRole("button", { name: "Log In" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Back to log in" })).toBeVisible()
})
