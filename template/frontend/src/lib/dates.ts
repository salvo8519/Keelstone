// Keelstone: dates and times shown in the language of the interface, one rule for every screen.
import { currentLanguage } from "@/i18n"

export const formatDateTime = (value?: string | null): string =>
  value ? new Date(value).toLocaleString(currentLanguage()) : "-"
