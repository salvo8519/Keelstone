// Keelstone: the state of a record as a coloured dot and a word, one component for every screen.
// Colours come from the theme tokens, so the white label and the dark theme reach it.
import { cn } from "@/lib/utils"

export type StatusTone = "positive" | "neutral" | "warning"

const DOT: Record<StatusTone, string> = {
  positive: "bg-primary",
  neutral: "bg-muted-foreground",
  warning: "bg-destructive",
}

const TEXT: Record<StatusTone, string> = {
  positive: "",
  neutral: "text-muted-foreground",
  warning: "text-destructive",
}

interface StatusLabelProps {
  tone: StatusTone
  label: string
  // Shown on hover: what the state means, or since when it holds.
  title?: string
}

export const StatusLabel = ({ tone, label, title }: StatusLabelProps) => (
  <div className="flex items-center gap-2" title={title}>
    <span className={cn("size-2 rounded-full", DOT[tone])} />
    <span className={TEXT[tone]}>{label}</span>
  </div>
)
