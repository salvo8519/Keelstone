// Keelstone: unit tests of the request matcher (bun test ./src). Run: bun run test:unit
import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { API_PREFIX, apiRoute, presentsCredential } from "./api.ts"

const ORIGIN = "http://localhost:5173"

describe("apiRoute", () => {
  test("is the path of a request to an API on its own origin", () => {
    const url = `http://localhost:8000${API_PREFIX}/auth/login`
    assert.equal(
      apiRoute(url, "http://localhost:8000", ORIGIN),
      `${API_PREFIX}/auth/login`,
    )
  })

  test("drops the path prefix of an API behind a reverse proxy", () => {
    const api = "https://example.com/backend/"
    const url = `https://example.com/backend${API_PREFIX}/auth/session/refresh`
    assert.equal(
      apiRoute(url, api, ORIGIN),
      `${API_PREFIX}/auth/session/refresh`,
    )
  })

  test("reads relative requests when the API is on the page's origin", () => {
    assert.equal(
      apiRoute(`${API_PREFIX}/users/me`, "", ORIGIN),
      `${API_PREFIX}/users/me`,
    )
    assert.equal(
      apiRoute(`/backend${API_PREFIX}/users/me`, "/backend", ORIGIN),
      `${API_PREFIX}/users/me`,
    )
  })

  test("keeps a path that only begins like the prefix", () => {
    const url = `https://example.com/backend-v2${API_PREFIX}/users/me`
    assert.equal(
      apiRoute(url, "https://example.com/backend", ORIGIN),
      `/backend-v2${API_PREFIX}/users/me`,
    )
  })
})

describe("presentsCredential", () => {
  const api = "https://example.com/backend"
  const at = (route: string) => `${api}${API_PREFIX}${route}`

  test("recognises the requests that carry a credential of their own", () => {
    for (const route of [
      "/auth/login",
      "/auth/magic-link/verify",
      "/auth/password-reset/confirm",
      "/auth/email/confirm",
      "/oauth/exchange",
    ]) {
      assert.ok(presentsCredential(at(route), api, ORIGIN), route)
    }
  })

  test("ignores a credential route of another host", () => {
    assert.ok(
      !presentsCredential(
        `https://other.example/backend${API_PREFIX}/auth/login`,
        api,
        ORIGIN,
      ),
    )
  })

  test("leaves the requests of the session alone", () => {
    for (const route of ["/users/me", "/orgs", "/auth/session/refresh"]) {
      assert.ok(!presentsCredential(at(route), api, ORIGIN), route)
    }
  })
})
