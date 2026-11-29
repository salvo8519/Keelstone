// Keelstone: unit tests of the states of a refused link (bun test ./src).
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios"

import {
  LINK_PAGES,
  LINK_TOKEN,
  linkFailure,
  linkFragment,
  PENDING_LINK_LIFETIME_MS,
  pendingLinks,
} from "./links.ts"

function answered(status: number, data: unknown): AxiosError {
  const config = { headers: new AxiosHeaders() }
  const response = {
    status,
    data,
    statusText: "",
    headers: {},
    config,
  } as AxiosResponse
  return new AxiosError("refused", "ERR_BAD_REQUEST", config, null, response)
}

describe("linkFailure", () => {
  test("follows the reason the API names", () => {
    for (const reason of [
      "expired",
      "used",
      "revoked",
      "invalid",
      "wrong_account",
      "unverified",
    ]) {
      const error = answered(401, { detail: "x", details: { reason } })
      assert.deepEqual(linkFailure(error), { state: reason })
    }
  })

  test("treats a link whose subject is gone as invalid", () => {
    const error = answered(404, { detail: "User not found" })
    assert.deepEqual(linkFailure(error), { state: "invalid" })
  })

  test("shows the API's message for a refused account", () => {
    const error = answered(401, {
      detail: "This account is scheduled for deletion.",
      details: { reason: "deletion_scheduled" },
    })
    assert.deepEqual(linkFailure(error), {
      state: "refused",
      message: "This account is scheduled for deletion.",
    })
  })

  test("takes a 401 for the end of the session when the link needs one", () => {
    const error = answered(401, { detail: "Not authenticated" })
    assert.deepEqual(linkFailure(error, { session: true }), {
      state: "signed_out",
    })
    assert.equal(linkFailure(error).state, "refused")
  })

  test("follows a named reason before the session", () => {
    const error = answered(401, { details: { reason: "expired" } })
    assert.equal(linkFailure(error, { session: true }).state, "expired")
  })

  test("offers no retry for a refusal that would be repeated", () => {
    for (const status of [400, 402, 409, 422]) {
      const error = answered(status, { detail: "Seat limit reached" })
      assert.deepEqual(linkFailure(error), {
        state: "refused",
        message: "Seat limit reached",
      })
    }
  })

  test("offers a retry when the server failed or could not be reached", () => {
    assert.equal(linkFailure(answered(503, { detail: "Busy" })).state, "failed")
    assert.equal(linkFailure(answered(429, {})).state, "failed")
    assert.equal(linkFailure(answered(408, {})).state, "failed")
    assert.equal(linkFailure(new AxiosError("Network Error")).state, "network")
    assert.equal(linkFailure(new Error("boom")).state, "failed")
  })
})

describe("linkFragment", () => {
  test("carries the token under the name the pages read", () => {
    const fragment = linkFragment("a+b/c=")
    assert.equal(new URLSearchParams(fragment).get(LINK_TOKEN), "a+b/c=")
  })
})

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key)
    },
    setItem: (key, value) => {
      values.set(key, value)
    },
  }
}

const PAGE = LINK_PAGES.invitation

describe("pendingLinks", () => {
  test("keeps a token for its page until it is cleared", () => {
    const storage = memoryStorage()
    const pending = pendingLinks(() => storage)
    assert.equal(pending.get(), null)

    pending.keep({ path: PAGE, token: "secret" })

    assert.deepEqual(pending.get(), { path: PAGE, token: "secret" })
    assert.equal(pending.token(PAGE), "secret")
    pending.clear()
    assert.equal(pending.get(), null)
  })

  test("forgets a token once its lifetime is over", () => {
    const storage = memoryStorage()
    let clock = 1_000_000
    const pending = pendingLinks(
      () => storage,
      () => clock,
    )
    pending.keep({ path: PAGE, token: "secret" })

    clock += PENDING_LINK_LIFETIME_MS - 1
    assert.equal(pending.token(PAGE), "secret")
    clock += 1
    assert.equal(pending.token(PAGE), "")
    assert.equal(storage.length, 0)
  })

  test("keeps the first expiry when the same token is kept again", () => {
    const storage = memoryStorage()
    let clock = 1_000_000
    const pending = pendingLinks(
      () => storage,
      () => clock,
    )
    pending.keep({ path: PAGE, token: "secret" })

    // Each visit to the page without a session keeps the token again.
    clock += PENDING_LINK_LIFETIME_MS / 2
    pending.keep({ path: PAGE, token: "secret" })
    clock += PENDING_LINK_LIFETIME_MS / 2

    assert.equal(pending.token(PAGE), "")
    // Another token starts a lifetime of its own.
    pending.keep({ path: PAGE, token: "first" })
    clock += PENDING_LINK_LIFETIME_MS / 2
    pending.keep({ path: PAGE, token: "second" })
    clock += PENDING_LINK_LIFETIME_MS / 2
    assert.equal(pending.token(PAGE), "second")
  })

  test("leads back only to a page of the closed list", () => {
    const storage = memoryStorage()
    const pending = pendingLinks(() => storage)
    const expires = Date.now() + PENDING_LINK_LIFETIME_MS
    // Forms that a URL parser resolves to another host, and pages outside the list.
    for (const path of [
      "//evil.example",
      "/\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "https://evil.example",
      "/settings",
      `${PAGE}/`,
    ]) {
      storage.setItem(
        "pending_link",
        JSON.stringify({ path, token: "secret", expires }),
      )
      assert.equal(pending.get(), null, JSON.stringify(path))
      assert.equal(storage.length, 0)
      pending.keep({ path, token: "secret" } as never)
      assert.equal(storage.length, 0)
    }
  })

  test("reads nothing from a damaged or incomplete value", () => {
    const storage = memoryStorage()
    const pending = pendingLinks(() => storage)
    for (const value of [
      "{not json",
      JSON.stringify({ path: PAGE, token: "secret" }),
      JSON.stringify({ path: PAGE, expires: Date.now() + 1000 }),
    ]) {
      storage.setItem("pending_link", value)
      assert.equal(pending.get(), null)
    }
  })

  test("does nothing without a storage", () => {
    const pending = pendingLinks(() => undefined)
    pending.keep({ path: PAGE, token: "secret" })
    assert.equal(pending.get(), null)
  })
})
