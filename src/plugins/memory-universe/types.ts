export interface Memory {
  arc?: string
  quote?: string
  speaker?: string
  feeling?: string
  steps?: { summaryId:string; date:string; text:string; quote:string; speaker:string; feeling?:string; title?:string }[]
  summaryId?: string
  summaryTitle?: string
  id: string
  title: string
  content: string
  createdAt: string
  updatedAt?: string
  importance?: number
  category?: string
  tags?: string[]
  relatedMemoryIds?: string[]
  source?: MemorySource
  formation?: MemoryFormationStage[]
  /** 被想起过几次（底部记忆区那行小字用） */
  recallCount?: number
}

export interface MemorySource {
  type: "conversation" | "note" | "system"
  label: string
  at?: string
}

export type FormationKind =
  | "first_mention"
  | "remention"
  | "strengthened"
  | "long_term"

export interface MemoryFormationStage {
  kind: FormationKind
  at: string
  note?: string
}

export interface MemoryRelationship {
  sourceId: string
  targetId: string
  strength: number
}

export type RelationStrength = "strong" | "medium" | "weak"

export function relationBand(strength: number): RelationStrength {
  if (strength >= 0.72) return "strong"
  if (strength >= 0.4) return "medium"
  return "weak"
}

export interface MemoryUniverseProps {
  memories?: Memory[]
  relationships?: MemoryRelationship[]
  onMemorySelect?: (memory: Memory | null) => void
  className?: string
  paused?: boolean
  focusId?: string
  onBack?: () => void
}
