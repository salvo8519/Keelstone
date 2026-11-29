// Keelstone: an administrator cancels the scheduled deletion of an account (issue #13).
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Undo2 } from "lucide-react"

import { AdminUsersService } from "@/client"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import useCustomToast from "@/hooks/useCustomToast"
import { t } from "@/i18n"
import { handleError } from "@/utils"

interface CancelDeletionProps {
  id: string
  onSuccess: () => void
}

const CancelDeletion = ({ id, onSuccess }: CancelDeletionProps) => {
  const queryClient = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()

  const mutation = useMutation({
    mutationFn: () =>
      AdminUsersService.cancelUserDeletion({ path: { user_id: id } }),
    onSuccess: () => {
      showSuccessToast(
        t("The deletion was cancelled: the account is active again."),
      )
      onSuccess()
    },
    onError: handleError.bind(showErrorToast),
    onSettled: () => {
      queryClient.invalidateQueries()
    },
  })

  return (
    <DropdownMenuItem
      disabled={mutation.isPending}
      onSelect={(e) => {
        e.preventDefault()
        mutation.mutate()
      }}
    >
      <Undo2 />
      {t("Cancel deletion")}
    </DropdownMenuItem>
  )
}

export default CancelDeletion
