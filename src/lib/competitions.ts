import type { Competition } from "@/types/question";

/** Filter chips on the home problem list (maps to underlying DB competitions). */
export type CompetitionFilter = "AMC8" | "AMC10" | "AMC12" | "AIME" | "OTHER";

export const COMPETITION_FILTER_OPTIONS: { id: CompetitionFilter; label: string }[] = [
  { id: "AMC8", label: "AMC 8" },
  { id: "AMC10", label: "AMC 10" },
  { id: "AMC12", label: "AMC 12" },
  { id: "AIME", label: "AIME" },
  { id: "OTHER", label: "Other" },
];

export const OTHER_COMPETITIONS: Competition[] = ["HSC", "IB", "AP", "A_LEVEL"];

export const ALL_COMPETITIONS: Competition[] = [
  "AMC8",
  "AMC10",
  "AMC12",
  "AIME",
  ...OTHER_COMPETITIONS,
];

export const COMPETITION_LABELS: Record<Competition, string> = {
  AMC8: "AMC 8",
  AMC10: "AMC 10",
  AMC12: "AMC 12",
  AIME: "AIME",
  HSC: "HSC",
  IB: "IB",
  AP: "AP",
  A_LEVEL: "A-Level",
};

/** Shared topic cards for AMC / AIME browse sections. */
export const AMC_BROWSE_TOPICS = [
  "Algebra",
  "Geometry",
  "Number Theory",
  "Counting & Probability",
] as const;

/**
 * Default competition filters on the home list (empty = show all).
 */
export const DEFAULT_COMPETITION_FILTERS: CompetitionFilter[] = [
  "AMC8",
  "AMC10",
  "AMC12",
  "AIME",
];

const FILTER_IDS = new Set<string>(COMPETITION_FILTER_OPTIONS.map((o) => o.id));

/** Expand UI filter chips into DB competition values. */
export function expandCompetitionFilters(filters: CompetitionFilter[]): Competition[] {
  const out = new Set<Competition>();
  for (const f of filters) {
    if (f === "OTHER") OTHER_COMPETITIONS.forEach((c) => out.add(c));
    else out.add(f);
  }
  return [...out];
}

/** Read competition filter from URL search params. */
export function competitionsFromParams(params: URLSearchParams): Competition[] {
  const selected = params
    .getAll("competition")
    .filter((c): c is CompetitionFilter => FILTER_IDS.has(c));
  if (selected.length > 0) return expandCompetitionFilters(selected);
  if (params.get("competition") === "all") return [];
  return expandCompetitionFilters(DEFAULT_COMPETITION_FILTERS);
}
