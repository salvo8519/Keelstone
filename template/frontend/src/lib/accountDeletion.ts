// Keelstone: the answers of the account deletion routes, as the screens show them (issue #13).
// The user's own deletion and an administrator's use the same backend path and the same texts.
import { AxiosError } from "axios"

import type { AccountDeletionScheduled } from "@/client"
import { t } from "@/i18n"
import { formatDateTime } from "@/lib/dates"
import { extractErrorMessage } from "@/utils"

// details.reason of the 409 refusal (app/services/account_deletion.py).
const OWNERSHIP_TRANSFER_REQUIRED = "ownership_transfer_required"

type BlockingOrganization = { id: string; name: string }

export const deletionScheduledMessage = (scheduled: AccountDeletionScheduled) =>
  t("The account is deactivated and will be deleted from {{date}}.", {
    date: formatDateTime(scheduled.purge_after),
  })

// The refusal of a deletion, with the organizations whose ownership must be transferred first;
// null for any other error (shown as usual).
export function deletionRefusal(err: Error): string | null {
  if (!(err instanceof AxiosError)) return null
  const details = (err.response?.data as { details?: Record<string, unknown> })
    ?.details
  if (
    err.response?.status !== 409 ||
    details?.reason !== OWNERSHIP_TRANSFER_REQUIRED
  )
    return null
  const organizations = (details.organizations as BlockingOrganization[]) ?? []
  return t("{{detail}} Organizations: {{names}}.", {
    detail: extractErrorMessage(err),
    names: organizations.map((org) => org.name).join(", "),
  })
}
