// Keelstone: unit tests of the states of a refused link (bun test ./src).
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios"

import { linkFailure } from "./links.ts"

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
    for (const reason of ["expired", "used", "invalid"]) {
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

  test("offers a retry when the server failed or could not be reached", () => {
    assert.equal(linkFailure(answered(503, { detail: "Busy" })).state, "failed")
    assert.equal(linkFailure(new AxiosError("Network Error")).state, "network")
    assert.equal(linkFailure(new Error("boom")).state, "failed")
  })
})
