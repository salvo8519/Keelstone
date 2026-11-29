import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Trash2 } from "lucide-react"
import { useState } from "react"
import { useForm } from "react-hook-form"

import { UsersService } from "@/client"
import { IdentityProof } from "@/components/UserSettings/IdentityProof"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Form } from "@/components/ui/form"
import { LoadingButton } from "@/components/ui/loading-button"
import useAuth from "@/hooks/useAuth"
import useCustomToast from "@/hooks/useCustomToast"
import { t } from "@/i18n"
import {
  deletionRefusal,
  deletionScheduledMessage,
} from "@/lib/accountDeletion"
import { handleError } from "@/utils"

type FormData = { current_password: string }

interface DeleteUserProps {
  id: string
  onSuccess: () => void
}

const DeleteUser = ({ id, onSuccess }: DeleteUserProps) => {
  const [isOpen, setIsOpen] = useState(false)
  const queryClient = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()
  const form = useForm<FormData>({ defaultValues: { current_password: "" } })
  const { user: currentUser } = useAuth()
  // Keelstone: the administrator proves their own identity again, as for their own account:
  // the current password, or a recent sign-in for an account of single sign-on only.
  const hasPassword = currentUser?.has_password ?? true

  const mutation = useMutation({
    mutationFn: (data: FormData) =>
      UsersService.deleteUserById({
        path: { user_id: id },
        body: { current_password: hasPassword ? data.current_password : null },
      }),
    // Keelstone: the deletion is scheduled (202), on the same path as the user's own request.
    onSuccess: ({ data }) => {
      showSuccessToast(deletionScheduledMessage(data))
      setIsOpen(false)
      onSuccess()
    },
    onError: (err: Error) => {
      const refusal = deletionRefusal(err)
      if (refusal) showErrorToast(refusal)
      else handleError.call(showErrorToast, err)
    },
    onSettled: () => {
      // The password is asked again for every attempt, never kept in the form.
      form.resetField("current_password")
      queryClient.invalidateQueries()
    },
  })

  const onSubmit = (data: FormData) => {
    mutation.mutate(data)
  }

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DropdownMenuItem
        variant="destructive"
        onSelect={(e) => e.preventDefault()}
        onClick={() => setIsOpen(true)}
      >
        <Trash2 />
        {t("Delete User")}
      </DropdownMenuItem>
      <DialogContent className="sm:max-w-md">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)}>
            <DialogHeader>
              <DialogTitle>{t("Delete User")}</DialogTitle>
              <DialogDescription>
                {t(
                  "The user is deactivated at once and signed out everywhere. Their data is deleted after the grace period; until then the deletion can be cancelled.",
                )}
              </DialogDescription>
            </DialogHeader>

            <div className="mt-4">
              <IdentityProof
                control={form.control}
                name="current_password"
                hasPassword={hasPassword}
                description={t("Your own password, required to delete a user.")}
                signInAgainHint={t(
                  "Your account signs in through single sign-on: if you signed in more than 5 minutes ago, sign out and sign in again before deleting a user.",
                )}
                testId="delete-user-current-password-input"
              />
            </div>

            <DialogFooter className="mt-4">
              <DialogClose asChild>
                <Button variant="outline" disabled={mutation.isPending}>
                  {t("Cancel")}
                </Button>
              </DialogClose>
              <LoadingButton
                variant="destructive"
                type="submit"
                loading={mutation.isPending}
              >
                {t("Delete")}
              </LoadingButton>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}

export default DeleteUser
