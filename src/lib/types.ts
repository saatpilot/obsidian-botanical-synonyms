export interface Synonym {
  name: string;
  authorship: string;
  label: string;
  status: string;
  rank: string;
  kind: "homotypic" | "heterotypic" | string;
}

export interface TaxonRecord {
  found: boolean;
  query: string;
  source?: "col" | "gbif";
  matchedName?: string;
  matchedStatus?: string;
  acceptedName?: string;
  acceptedStatus?: string;
  rank?: string;
  family?: string;
  synonyms?: Synonym[];
  englishNames?: string[];
  links?: { source: string; url: string }[];
}

export interface FetchLike {
  (url: string): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
}

export interface SaatPilotApi {
  normalizeQueryName(name: string): string;
  lookupTaxon(name: string, fetchImpl?: FetchLike): Promise<TaxonRecord>;
}

export interface PlantMatch {
  start: number;
  end: number;
  lookupName: string;
  displayName: string;
}

export interface SaatPilotDetect {
  findPlantNames(text: string, genera: Set<string>): PlantMatch[];
  highlightBlock(block: Element, genera: Set<string>): Element[];
  loadGenusSet(raw: string): Set<string>;
}
