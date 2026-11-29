import { t } from "@/i18n"
import DeleteConfirmation from "./DeleteConfirmation"

const DeleteAccount = () => {
  return (
    <div className="max-w-md mt-4 rounded-lg border border-destructive/50 p-4">
      <h3 className="font-semibold text-destructive">{t("Delete Account")}</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("Delete your account and its data, after a grace period.")}
      </p>
      <DeleteConfirmation />
    </div>
  )
}

export default DeleteAccount
