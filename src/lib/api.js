(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SaatPilotApi = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const COL_DATASET = "3LR";
  const COL_ORIGIN = "https://api.catalogueoflife.org";
  const GBIF_ORIGIN = "https://api.gbif.org/v1";
  const SUCCESS_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const MISS_TTL_MS = 3 * 24 * 60 * 60 * 1000;
  const MAX_CACHE = 400;

  const ACCEPTED_STATUSES = new Set(["accepted", "provisionally accepted"]);
  const USABLE_RANKS = new Set([
    "species",
    "subspecies",
    "variety",
    "subvariety",
    "form",
    "forma",
    "infraspecific name",
    "infrasubspecific name",
  ]);
  const GOOD_MATCH = new Set(["exact", "variant"]);
  const GBIF_RANKS = new Set(["SPECIES", "SUBSPECIES", "VARIETY", "FORM", "SUBVARIETY"]);

  function joinName(name, authorship) {
    return [name, authorship].filter(Boolean).join(" ");
  }

  function normalizeQueryName(name) {
    if (typeof name !== "string") return "";
    const value = name.normalize("NFKC").trim().replace(/\s+/g, " ").replace(/ x /gi, " × ");
    if (value.length < 5 || value.length > 180) return "";
    return value;
  }

  function cacheKeyFor(name) {
    const normalized = normalizeQueryName(name).toLowerCase();
    return normalized ? "taxon:" + normalized : "";
  }

  function isCacheFresh(entry, now) {
    if (!entry || typeof entry.fetchedAt !== "number" || !entry.record) return false;
    const ttl = entry.record.found ? SUCCESS_TTL_MS : MISS_TTL_MS;
    return now - entry.fetchedAt < ttl;
  }

  function pruneIndex(index, max) {
    const limit = max || MAX_CACHE;
    const sorted = [...(index || [])].sort((a, b) => a.fetchedAt - b.fetchedAt);
    const overflowCount = Math.max(0, sorted.length - limit);
    return { kept: sorted.slice(overflowCount), overflow: sorted.slice(0, overflowCount) };
  }

  function kingdomOf(classification) {
    for (const item of classification || []) {
      if (String(item.rank || "").toLowerCase() === "kingdom") return item.name || "";
    }
    return "";
  }

  function familyOf(classification) {
    for (const item of classification || []) {
      if (String(item.rank || "").toLowerCase() === "family") return item.name || "";
    }
    return "";
  }

  function acceptedParent(classification) {
    for (const item of classification || []) {
      const rank = String(item.rank || "").toLowerCase();
      const status = String(item.status || "").toLowerCase();
      if (!USABLE_RANKS.has(rank) || !ACCEPTED_STATUSES.has(status)) continue;
      if (!item.id || !item.name) continue;
      return {
        id: String(item.id),
        name: item.name,
        authorship: item.authorship || "",
        label: item.label || joinName(item.name, item.authorship || ""),
        status,
        rank,
      };
    }
    return null;
  }

  function interpretColMatch(payload) {
    if (!payload || typeof payload !== "object") return null;
    const type = String(payload.type || "").toLowerCase();
    if (!GOOD_MATCH.has(type)) return null;
    const usage = payload.usage;
    if (!usage || typeof usage.name !== "string") return null;
    const rank = String(usage.rank || "").toLowerCase();
    if (!USABLE_RANKS.has(rank)) return null;
    const classification = Array.isArray(usage.classification) ? usage.classification : [];
    if (kingdomOf(classification) !== "Plantae") return null;
    const status = String(usage.status || "").toLowerCase();
    const matched = {
      id: String(usage.id || ""),
      name: usage.name,
      authorship: usage.authorship || "",
      label: usage.label || joinName(usage.name, usage.authorship || ""),
      status,
      rank,
    };
    if (!matched.id || !matched.name) return null;
    const accepted = ACCEPTED_STATUSES.has(status)
      ? {
          id: matched.id,
          name: matched.name,
          authorship: matched.authorship,
          label: matched.label,
          status,
          rank,
        }
      : acceptedParent(classification);
    if (!accepted) return null;
    return { source: "col", matchType: type, matched, accepted, family: familyOf(classification) };
  }

  function normalizeSynonym(raw, kind) {
    if (!raw || typeof raw !== "object") return null;
    const nameObject = raw.name && typeof raw.name === "object" ? raw.name : null;
    const name = nameObject
      ? nameObject.scientificName || ""
      : typeof raw.name === "string"
        ? raw.name
        : raw.canonicalName || "";
    if (!/^[A-ZÀ-ÖØ-Þ][A-Za-zà-öø-ÿ×.\- ]+$/.test(name)) return null;
    const authorship = (nameObject && nameObject.authorship) || raw.authorship || "";
    const status = String(raw.status || raw.taxonomicStatus || "synonym")
      .toLowerCase()
      .replaceAll("_", " ");
    return {
      name,
      authorship,
      label: raw.label || raw.scientificName || joinName(name, authorship),
      status,
      rank: String((nameObject && nameObject.rank) || raw.rank || "").toLowerCase(),
      kind,
      id: raw.id || raw.key ? String(raw.id || raw.key) : "",
    };
  }

  function dedupeSynonyms(items) {
    const byName = new Map();
    for (const item of items) {
      if (!item || !item.name) continue;
      const key = item.name.toLocaleLowerCase("en");
      const previous = byName.get(key);
      if (!previous) {
        byName.set(key, item);
        continue;
      }
      const score = (entry) => (entry.kind === "homotypic" ? 2 : 0) + (entry.authorship ? 1 : 0);
      if (score(item) > score(previous)) byName.set(key, item);
    }
    return [...byName.values()].sort((a, b) => {
      const kindOrder = (kind) => (kind === "homotypic" ? 0 : kind === "heterotypic" ? 1 : 2);
      const delta = kindOrder(a.kind) - kindOrder(b.kind);
      if (delta) return delta;
      return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
    });
  }

  function interpretColSynonyms(payload) {
    if (!payload || typeof payload !== "object") return [];
    const items = [];
    for (const kind of ["homotypic", "heterotypic"]) {
      const list = Array.isArray(payload[kind]) ? payload[kind] : [];
      for (const raw of list) {
        const item = normalizeSynonym(raw, kind);
        if (item) items.push(item);
      }
    }
    return dedupeSynonyms(items);
  }

  function gbifCandidateScore(candidate) {
    if (!candidate) return -1;
    const matchType = String(candidate.matchType || "").toUpperCase();
    if (matchType !== "EXACT") return -1;
    const rank = String(candidate.rank || "").toUpperCase();
    if (!GBIF_RANKS.has(rank)) return -1;
    if (candidate.kingdom && candidate.kingdom !== "Plantae") return -1;
    const confidence = Number(candidate.confidence || 0);
    if (confidence < 90) return -1;
    return confidence;
  }

  function interpretGbifMatch(payload) {
    if (!payload || typeof payload !== "object") return null;
    const candidates = [];
    if (payload.usageKey) candidates.push(payload);
    for (const alternative of payload.alternatives || []) candidates.push(alternative);
    let best = null;
    let bestScore = -1;
    for (const candidate of candidates) {
      const score = gbifCandidateScore(candidate);
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    if (!best) return null;
    const status = String(best.status || "").toUpperCase();
    const synonym = status.includes("SYNONYM");
    const acceptedUsageKey = synonym && best.acceptedUsageKey ? best.acceptedUsageKey : best.usageKey;
    const acceptedName = synonym
      ? best.accepted || best.species || best.canonicalName || ""
      : best.canonicalName || best.species || "";
    return {
      usageKey: best.usageKey,
      acceptedUsageKey,
      status: status.toLowerCase().replaceAll("_", " "),
      rank: String(best.rank || "").toLowerCase(),
      canonicalName: best.canonicalName || "",
      scientificName: best.scientificName || "",
      acceptedName,
      family: best.family || "",
      confidence: bestScore,
    };
  }

  function tidyEnglishName(value) {
    return String(value || "")
      .replace(/\s+\((en|eng|english)\)\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function interpretGbifVernacular(payload) {
    const results = payload && Array.isArray(payload.results) ? payload.results : [];
    const names = [];
    for (const row of results) {
      const language = String(row.language || "").toLowerCase();
      const original = String(row.vernacularName || "").trim();
      const tagged = original.match(/^(.*)\s+\(([A-Za-z]{2,8})\)$/);
      const tag = tagged ? tagged[2].toLowerCase() : "";
      const english =
        language === "en" ||
        language === "eng" ||
        language === "english" ||
        tag === "en" ||
        tag === "eng" ||
        tag === "english";
      if (!english) continue;
      const name = tidyEnglishName(original);
      if (name) names.push(name);
    }
    return { names: dedupeEnglish(names), endOfRecords: Boolean(payload && payload.endOfRecords) };
  }

function nameScore(name) {
  const letters = [...name].filter((character) => /[A-Za-z]/.test(character));
  if (!letters.length) return 0;
  const upper = letters.filter((character) => character.toUpperCase() === character && character.toLowerCase() !== character).length;
  const hyphenPenalty = (name.match(/-/g) || []).length;
  if (upper === letters.length) return 1 - hyphenPenalty;
  return 2 + upper - hyphenPenalty;
}

function englishKey(name) {
  return name.toLocaleLowerCase("en").replace(/-+/g, " ").replace(/\s+/g, " ").trim();
}

function dedupeEnglish(names) {
  const byKey = new Map();
  for (const name of names) {
    const key = englishKey(name);
      const previous = byKey.get(key);
      if (!previous || nameScore(name) > nameScore(previous)) byKey.set(key, name);
    }
    return [...byKey.values()].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
  }

  function colUrl(id) {
    if (!/^[A-Za-z0-9]+$/.test(String(id || ""))) return null;
    return "https://www.catalogueoflife.org/data/taxon/" + id;
  }

  function gbifUrl(key) {
    if (!/^\d+$/.test(String(key || ""))) return null;
    return "https://www.gbif.org/species/" + key;
  }

  function buildLinks(colId, gbifKey) {
    const links = [];
    const catalogue = colUrl(colId);
    const gbif = gbifUrl(gbifKey);
    if (catalogue) links.push({ source: "COL", url: catalogue });
    if (gbif) links.push({ source: "GBIF", url: gbif });
    return links;
  }

  async function getJson(url, fetchImpl) {
    const fetchFn = fetchImpl || globalThis.fetch;
    const init = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(15000) } : undefined;
    const response = await fetchFn(url, init);
    if (!response || !response.ok) {
      const status = response ? response.status : "no-response";
      throw new Error("HTTP " + status);
    }
    return response.json();
  }

  async function fetchVernacularNames(usageKey, fetchImpl) {
    const names = [];
    let offset = 0;
    for (let page = 0; page < 8; page += 1) {
      const url = GBIF_ORIGIN + "/species/" + usageKey + "/vernacularNames?limit=300&offset=" + offset;
      const payload = await getJson(url, fetchImpl);
      const parsed = interpretGbifVernacular(payload);
      names.push(...parsed.names);
      const count = (payload.results || []).length;
      if (parsed.endOfRecords || count === 0) break;
      offset += count;
    }
    return dedupeEnglish(names);
  }

  async function gbifVernacularFor(acceptedName, fetchImpl) {
    try {
      const url = GBIF_ORIGIN + "/species/match?verbose=true&kingdom=Plantae&name=" + encodeURIComponent(acceptedName);
      const parsed = interpretGbifMatch(await getJson(url, fetchImpl));
      if (!parsed) return { names: [], usageKey: null };
      const key = parsed.acceptedUsageKey || parsed.usageKey;
      return { names: await fetchVernacularNames(key, fetchImpl), usageKey: key };
    } catch (error) {
      return { names: [], usageKey: null };
    }
  }

  function withoutAccepted(synonyms, acceptedName) {
    const key = String(acceptedName || "").toLocaleLowerCase("en");
    return synonyms.filter((item) => item.name.toLocaleLowerCase("en") !== key).slice(0, 500);
  }

  async function lookupCol(query, fetchImpl) {
    const matchUrl = COL_ORIGIN + "/dataset/" + COL_DATASET + "/match/nameusage?q=" + encodeURIComponent(query);
    const interpreted = interpretColMatch(await getJson(matchUrl, fetchImpl));
    if (!interpreted) return null;
    const synonymsUrl = COL_ORIGIN + "/dataset/" + COL_DATASET + "/taxon/" + encodeURIComponent(interpreted.accepted.id) + "/synonyms";
    const synonyms = withoutAccepted(interpretColSynonyms(await getJson(synonymsUrl, fetchImpl)), interpreted.accepted.name);
    const gbif = await gbifVernacularFor(interpreted.accepted.name, fetchImpl);
    return {
      found: true,
      query,
      source: "col",
      matchedName: interpreted.matched.label,
      matchedStatus: interpreted.matched.status,
      acceptedName: interpreted.accepted.label,
      acceptedStatus: interpreted.accepted.status,
      acceptedId: interpreted.accepted.id,
      rank: interpreted.accepted.rank,
      family: interpreted.family,
      synonyms,
      englishNames: gbif.names,
      links: buildLinks(interpreted.accepted.id, gbif.usageKey),
    };
  }

  function interpretGbifSynonymPage(payload) {
    const results = payload && Array.isArray(payload.results) ? payload.results : [];
    const items = [];
    for (const raw of results) {
      const item = normalizeSynonym(
        {
          name: raw.canonicalName || "",
          authorship: "",
          label: raw.scientificName || raw.canonicalName || "",
          status: raw.taxonomicStatus || "synonym",
          rank: raw.rank,
          id: raw.key,
        },
        "heterotypic"
      );
      if (item) items.push(item);
    }
    return { items, endOfRecords: Boolean(payload && payload.endOfRecords), count: results.length };
  }

  async function lookupGbif(query, fetchImpl) {
    const matchUrl = GBIF_ORIGIN + "/species/match?verbose=true&kingdom=Plantae&name=" + encodeURIComponent(query);
    const parsed = interpretGbifMatch(await getJson(matchUrl, fetchImpl));
    if (!parsed || !parsed.acceptedUsageKey) return null;
    const synonyms = [];
    let offset = 0;
    for (let page = 0; page < 5; page += 1) {
      const url = GBIF_ORIGIN + "/species/" + parsed.acceptedUsageKey + "/synonyms?limit=1000&offset=" + offset;
      const pageResult = interpretGbifSynonymPage(await getJson(url, fetchImpl));
      synonyms.push(...pageResult.items);
      if (pageResult.endOfRecords || pageResult.count === 0) break;
      offset += pageResult.count;
    }
    const englishNames = await fetchVernacularNames(parsed.acceptedUsageKey, fetchImpl);
    const acceptedLabel = parsed.acceptedName || parsed.canonicalName;
    return {
      found: true,
      query,
      source: "gbif",
      matchedName: parsed.scientificName || parsed.canonicalName,
      matchedStatus: parsed.status,
      acceptedName: acceptedLabel,
      acceptedStatus: String(parsed.status).includes("synonym") ? "accepted" : parsed.status,
      acceptedId: "",
      rank: parsed.rank,
      family: parsed.family,
      synonyms: withoutAccepted(dedupeSynonyms(synonyms), acceptedLabel),
      englishNames,
      links: buildLinks("", parsed.acceptedUsageKey),
    };
  }

  async function lookupTaxon(scientificName, fetchImpl) {
    const query = normalizeQueryName(scientificName);
    if (!query) return { found: false, query: typeof scientificName === "string" ? scientificName : "" };
    let colError = null;
    try {
      const colRecord = await lookupCol(query, fetchImpl);
      if (colRecord) return colRecord;
    } catch (error) {
      colError = error;
    }
    try {
      const gbifRecord = await lookupGbif(query, fetchImpl);
      if (gbifRecord) return gbifRecord;
    } catch (error) {
      throw colError || error;
    }
    if (colError) throw colError;
    return { found: false, query };
  }

  return {
    COL_DATASET,
    SUCCESS_TTL_MS,
    MISS_TTL_MS,
    normalizeQueryName,
    cacheKeyFor,
    isCacheFresh,
    pruneIndex,
    interpretColMatch,
    interpretColSynonyms,
    interpretGbifMatch,
    interpretGbifVernacular,
    lookupTaxon,
  };
});
