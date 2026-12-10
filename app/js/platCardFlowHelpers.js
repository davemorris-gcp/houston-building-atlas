/**
 * Pure, Zero-DOM Phase 0 Plat Card Flow State Machine & Helpers (`platCardFlowHelpers.js`).
 *
 * Isolates all deterministic Phase 0 Plat Monitor behaviors from DOM/network wiring:
 *   1. Post-action card pin, Next Unscreened navigation, and role-scoped Cloud Undo patches.
 *   2. Multi-select Threat Categories + strictly mutually exclusive `No historic impact` toggle.
 *   3. Split parcel-level `Building Summary` vs. dated `Filing Decision Notes` stamping/parsing.
 *   4. `Waiting for documents` hold snapshot & persisted PDF-arrival auto-return (bounce-free).
 *   5. `America/Chicago` CST 3-bucket `Next Action Date` sort comparator.
 *   6. Missing-footprint Street View hint (`506 E 31st St` stale-HCAD archetype).
 *   7. Unified Decision Panel mapping, folded Record/Closed summary line, and Screener/Staff flows.
 */

import {
  MONITORING_SCHEMA_CONTRACT,
  hasPendingScreenerRecommendation,
  isClosedOutcomeCompatibleWithDecision,
  legacyTierToUnifiedDecision,
  mapUnifiedDecisionToParcelFields,
  normalizeThreatCategoryKeys,
  normalizeWaitingStateJson,
  parseMonitoringBool,
  pickMergedBoolValue,
  pickMergedDecisionValue,
  resolveConfirmedUnifiedOutcome,
  sanitizeMonitoringText,
  toChicagoCalendarDate,
} from "./parcelMonitoringModel.js?v=20261210a";
import { isReviewYearCleared } from "./yearBuiltStateHelpers.js?v=20261210a";

export const AGENDA_NOTE_DRAFT_KEYS = Object.freeze([
  "buildingSummaryDraft",
  "screeningNotesDraft",
]);

export const AGENDA_DECISION_DRAFT_KEYS = Object.freeze([
  "decision",
  "significance",
  "basis",
  "integrity",
  "closedOutcome",
  "threatCategories",
  "noHistoricImpact",
  "showSources",
  "showFollowup",
  ...AGENDA_NOTE_DRAFT_KEYS,
]);

const THREAT_CATEGORY_META_BY_KEY = Object.freeze({
  building_threatened: Object.freeze({
    label: "Building threatened",
    hint: "Existing historic structure faces demolition or major alteration",
  }),
  lot_split: Object.freeze({
    label: "Lot split",
    hint: "Subdividing an existing parcel into smaller infill lots",
  }),
  context_impact: Object.freeze({
    label: "Context impact",
    hint: "Affects surrounding historic streetscape, blockface, or institutional setting",
  }),
  variance_dpv: Object.freeze({
    label: "Variance / DPV",
    hint: "Building line, setback, lot size, or Development Plat Variance request",
  }),
});

export const PHASE0_THREAT_CATEGORY_OPTIONS = Object.freeze(
  (MONITORING_SCHEMA_CONTRACT.enums.threatCategoryKeys || []).map((key) =>
    Object.freeze({
      key,
      label: THREAT_CATEGORY_META_BY_KEY[key]?.label || key.replace(/_/g, " "),
      hint: THREAT_CATEGORY_META_BY_KEY[key]?.hint || "",
    })
  )
);

const UNIFIED_DECISION_META_BY_KEY = Object.freeze({
  act: Object.freeze({
    label: "Act",
    tierHint: "Tier 1",
    desc: "Escalate now and track on Watchlist",
  }),
  watch: Object.freeze({
    label: "Watch",
    tierHint: "Tier 2",
    desc: "Monitor across sweeps and track on Watchlist",
  }),
  record: Object.freeze({
    label: "Record",
    tierHint: "Tier 3",
    desc: "Log for citywide survey and metrics only",
  }),
  closed_not_relevant: Object.freeze({
    label: "Closed - Not Relevant",
    tierHint: "Tier 4",
    desc: "Vacant lot, post-cutoff, or mismatched filing",
  }),
  closed_lost: Object.freeze({
    label: "Closed - Lost",
    tierHint: "Tier 4",
    desc: "Historic building already demolished",
  }),
});

export const UNIFIED_DECISION_OPTIONS = Object.freeze(
  (MONITORING_SCHEMA_CONTRACT.enums.recommendedOutcomes || [])
    .filter(Boolean)
    .map((key) =>
      Object.freeze({
        key,
        label: UNIFIED_DECISION_META_BY_KEY[key]?.label || key.replace(/_/g, " "),
        tierHint: UNIFIED_DECISION_META_BY_KEY[key]?.tierHint || "",
        desc: UNIFIED_DECISION_META_BY_KEY[key]?.desc || "",
      })
    )
);

const RECOMMENDED_OUTCOME_LABELS = Object.freeze({
  "": "Not selected",
  ...Object.fromEntries(
    Object.entries(UNIFIED_DECISION_META_BY_KEY).map(([k, meta]) => [
      k,
      `${meta.label.replace(" - ", " / ")} (${meta.tierHint})`,
    ])
  ),
});

export function formatRecommendedOutcomeLabel(rawOutcome = "") {
  const key = sanitizeMonitoringText(rawOutcome).toLowerCase();
  return RECOMMENDED_OUTCOME_LABELS[key] || (key ? key.replace(/_/g, " ") : "Not selected");
}

/* ---------- 1. Post-Action Pin & Role-Scoped Cloud Undo State Machine ---------- */

export function cloneSnapshot(val) {
  if (val === null || val === undefined) return null;
  if (typeof structuredClone === "function") {
    return structuredClone(val);
  }
  return JSON.parse(JSON.stringify(val));
}

export function clearPostActionPinState() {
  return {
    pinnedOccKey: "",
    parcelId: "",
    actionLabel: "",
    role: "",
    roleScopedUndoPatch: null,
    previousReviewSnapshot: null,
    previousSiblingReviews: [],
    previousSiblingParcelUndos: [],
    previousParcelSnapshot: null,
    previousDecisionSnapshot: null,
    previousWatchPropertySnapshot: null,
    createdWatchPropertyId: "",
    pinnedAtIso: "",
  };
}

export function createPostActionPinState({
  occKey = "",
  parcelId = "",
  actionLabel = "Saved",
  role = "staff",
  roleScopedUndoPatch = null,
  previousReviewSnapshot = null,
  previousSiblingReviews = [],
  previousSiblingParcelUndos = [],
  previousParcelSnapshot = null,
  previousDecisionSnapshot = null,
  previousWatchPropertySnapshot = null,
  createdWatchPropertyId = "",
  pinnedAtIso = "",
} = {}) {
  return {
    pinnedOccKey: sanitizeMonitoringText(occKey),
    parcelId: sanitizeMonitoringText(parcelId),
    actionLabel: sanitizeMonitoringText(actionLabel) || "Saved",
    role: sanitizeMonitoringText(role).toLowerCase() || "staff",
    roleScopedUndoPatch: roleScopedUndoPatch ? { ...roleScopedUndoPatch } : null,
    previousReviewSnapshot: cloneSnapshot(previousReviewSnapshot),
    previousSiblingReviews: Array.isArray(previousSiblingReviews)
      ? previousSiblingReviews
          .filter((entry) => entry && entry.cycleKey && entry.app)
          .map((entry) => ({
            cycleKey: sanitizeMonitoringText(entry.cycleKey),
            app: sanitizeMonitoringText(entry.app),
            reviewSnapshot: cloneSnapshot(entry.reviewSnapshot),
          }))
      : [],
    previousSiblingParcelUndos: Array.isArray(previousSiblingParcelUndos)
      ? previousSiblingParcelUndos
          .filter((entry) => entry && entry.parcelId)
          .map((entry) => ({
            parcelId: sanitizeMonitoringText(entry.parcelId),
            previousParcelSnapshot: cloneSnapshot(entry.previousParcelSnapshot),
            previousDecisionSnapshot: cloneSnapshot(entry.previousDecisionSnapshot),
            roleScopedUndoPatch: entry.roleScopedUndoPatch ? { ...entry.roleScopedUndoPatch } : null,
          }))
      : [],
    previousParcelSnapshot: cloneSnapshot(previousParcelSnapshot),
    previousDecisionSnapshot: cloneSnapshot(previousDecisionSnapshot),
    previousWatchPropertySnapshot: cloneSnapshot(previousWatchPropertySnapshot),
    createdWatchPropertyId: sanitizeMonitoringText(createdWatchPropertyId),
    pinnedAtIso: sanitizeMonitoringText(pinnedAtIso) || new Date().toISOString(),
  };
}

export function isOccKeyPinned(pinState, occKey) {
  return Boolean(pinState && pinState.pinnedOccKey && occKey && pinState.pinnedOccKey === occKey);
}

/**
 * Single source of truth determining whether an Agenda filing already has a confirmed Staff
 * decision (shared across queue filtering, Next Unscreened navigation, and card rendering).
 */
export function isAgendaDecisionConfirmed({
  parcel = null,
  review = null,
  tier = "",
  hasUnconfirmedMaterialChanges = false,
} = {}) {
  if (review?.tierConfirmed === false) return false;
  if (hasUnconfirmedMaterialChanges) return false;
  const confOut = resolveConfirmedUnifiedOutcome(parcel);
  const normTier = sanitizeMonitoringText(tier || review?.tier || "");
  return Boolean((normTier && review?.tierConfirmed === true) || confOut);
}

/**
 * Dynamically resolve the next unscreened parcel in the live filtered queue without ever jumping
 * back to `currentOccKey`, returning `""` when all items in the queue are screened.
 */
export function resolveNextUnscreenedOccKey({
  items = [],
  currentOccKey = "",
  isConfirmedFn = () => false,
  isWaitingFn = () => false,
} = {}) {
  const list = Array.isArray(items) ? items : [];
  const curIdx = list.findIndex((it) => it && it._occKey === currentOccKey);
  const candidates = [];
  if (curIdx >= 0) {
    for (let i = curIdx + 1; i < list.length; i += 1) candidates.push(list[i]);
    for (let i = 0; i < curIdx; i += 1) candidates.push(list[i]);
  } else {
    for (let i = 0; i < list.length; i += 1) candidates.push(list[i]);
  }
  for (const it of candidates) {
    if (!it || !it._occKey || it._occKey === currentOccKey) continue;
    if (!isConfirmedFn(it) && !isWaitingFn(it)) {
      return it._occKey;
    }
  }
  return "";
}

/**
 * Build a role-safe Cloud Undo patch passing explicit reset values (`""`, `"not_reviewed"`, `false`)
 * while strictly omitting all Staff-only decision and parcel metadata keys when `role === "screener"`
 * so Undo never fails with HTTP 403.
 */
export function buildRoleScopedUndoPatch({
  role = "staff",
  previousParcel = null,
  previousDecision = null,
  parcelId = "",
} = {}) {
  const normRole = sanitizeMonitoringText(role).toLowerCase() === "screener" ? "screener" : "staff";
  const prevP = previousParcel && typeof previousParcel === "object" ? previousParcel : {};
  const prevD = previousDecision && typeof previousDecision === "object" ? previousDecision : {};
  const pick = (k, fallback = "", parcelFallback = true) =>
    pickMergedDecisionValue(null, prevD, parcelFallback ? prevP : null, k, fallback);

  const ownership = MONITORING_SCHEMA_CONTRACT.columnOwnership || {};
  const screenerDecisionCols = ownership.screenerWritableDecisionCols || [];
  const staffOnlyDecisionCols = ownership.staffOnlyDecisionCols || [];

  const patch = {
    parcel_id: sanitizeMonitoringText(parcelId || prevP.parcel_id || prevD.parcel_id || ""),
  };
  for (const col of screenerDecisionCols) {
    if (col === "latest_app_no" || col === "latest_cycle_key") {
      // Restore the prior decision's filing IDs (or "" when undoing a first-time decision)
      // rather than stamping the undone filing's app/cycle onto the reset row.
      patch[col] = sanitizeMonitoringText(pick(col, "", false));
    } else if (col === "review_status") {
      patch[col] = sanitizeMonitoringText(pick("review_status", "not_reviewed")) || "not_reviewed";
    } else if (col === "no_historic_impact") {
      patch[col] = pickMergedBoolValue(null, prevD, prevP, "no_historic_impact", false);
    } else if (col === "screening_notes" || col === "story_check_json" || col === "standing_status") {
      patch[col] = sanitizeMonitoringText(pick(col, "", false));
    } else {
      patch[col] = sanitizeMonitoringText(pick(col, ""));
    }
  }

  if (normRole === "screener") {
    return patch;
  }

  for (const col of staffOnlyDecisionCols) {
    if (col === "advocacy_status") {
      patch[col] = sanitizeMonitoringText(pick("advocacy_status", "monitoring")) || "monitoring";
    } else if (col === "atlas_writeback_summary") {
      patch[col] = sanitizeMonitoringText(pick(col, "", false));
    } else {
      patch[col] = sanitizeMonitoringText(pick(col, ""));
    }
  }
  if ((ownership.staffOnlyParcelMetaCols || []).includes("watch_property_id")) {
    patch.watch_property_id = sanitizeMonitoringText(prevP.watch_property_id || "");
  }
  if (
    (ownership.staffOnlyParcelMetaCols || []).includes("threat_stage") &&
    prevP.threat_stage !== undefined &&
    prevP.threat_stage !== null &&
    String(prevP.threat_stage).trim() !== "" &&
    Number.isFinite(Number(prevP.threat_stage))
  ) {
    patch.threat_stage = Number(prevP.threat_stage);
  }
  return patch;
}

/**
 * Return true when a previously confirmed `Record` or `Closed` card should render in its calm
 * folded single-line summary state (always exempted while post-action pinned or explicitly expanded).
 */
export function isConfirmedRecordOrClosedFoldable({
  parcel = null,
  review = null,
  isPinned = false,
  isExpanded = false,
} = {}) {
  if (isPinned || isExpanded) return false;
  if (review?.tierConfirmed === false) return false;
  const confOut = resolveConfirmedUnifiedOutcome(parcel);
  if (confOut) {
    return confOut === "record" || confOut === "closed_not_relevant" || confOut === "closed_lost";
  }
  if (!review?.tierConfirmed) return false;
  const t = sanitizeMonitoringText(review?.tier || "");
  return t === "3" || t === "4";
}

const SIGNIFICANCE_SUMMARY_LABELS = Object.freeze({
  high: "High Significance",
  moderate: "Moderate Significance",
  not_significant: "Not Significant",
});

const CLOSED_OUTCOME_SUMMARY_LABELS = Object.freeze({
  saved: "Closed / Saved (Tier 3)",
  moved: "Closed / Moved (Tier 3)",
  altered: "Closed / Altered (Tier 3)",
  no_longer_threatened: "No Longer Threatened (Tier 3)",
});

const LEGACY_FOLDED_TIER_LABELS = Object.freeze({
  "3": "Record (Tier 3)",
  "4": "Closed (Tier 4)",
});

export function formatFoldedDecisionSummaryLine({ parcel = null, review = null, decidedAt = "" } = {}) {
  const ymd = toChicagoCalendarDate(decidedAt || parcel?.updated_at || review?.updated || "");
  const datePart = ymd ? `Reviewed ${ymd.slice(5, 7)}/${ymd.slice(8, 10)}` : "Reviewed";
  const sigRaw = sanitizeMonitoringText(parcel?.significance_level || "").toLowerCase();
  const sigLabel = SIGNIFICANCE_SUMMARY_LABELS[sigRaw] || "";
  const confOut = resolveConfirmedUnifiedOutcome(parcel);
  const rawOutcome = sanitizeMonitoringText(parcel?.outcome || "").toLowerCase();
  const dispLabel =
    CLOSED_OUTCOME_SUMMARY_LABELS[rawOutcome] ||
    (confOut ? formatRecommendedOutcomeLabel(confOut) : "") ||
    LEGACY_FOLDED_TIER_LABELS[sanitizeMonitoringText(review?.tier || "")] ||
    "Confirmed";
  const rawNote = sanitizeMonitoringText(review?.why || parcel?.building_summary || "");
  const latestNote = parseDatedScreeningNotes(rawNote)[0]?.body || rawNote;
  const snippet = latestNote.length > 90 ? `${latestNote.slice(0, 87).trim()}...` : latestNote;
  return [datePart, sigLabel, dispLabel, snippet].filter(Boolean).join(" · ");
}

/* ---------- 2. Multi-Select Threat Categories & Mutually Exclusive No Historic Impact ---------- */

function suggestInitialThreatCategoriesFromFlags({
  flags = [],
  hasHumanThreatEdit = false,
  existingCategories = [],
} = {}) {
  const existing = normalizeThreatCategoryKeys(existingCategories);
  if (hasHumanThreatEdit || existing.length > 0) return existing;
  const flagSet = new Set(Array.isArray(flags) ? flags : []);
  const suggested = [];
  if (flagSet.has("pre1976") || flagSet.has("permit")) suggested.push("building_threatened");
  if (flagSet.has("split") || flagSet.has("reserve")) suggested.push("lot_split");
  if (flagSet.has("use") || flagSet.has("inst") || flagSet.has("shared")) {
    suggested.push("context_impact");
  }
  if (flagSet.has("variance") || flagSet.has("dpv") || flagSet.has("hearing")) {
    suggested.push("variance_dpv");
  }
  return suggested;
}

export function resolveEffectiveThreatCategories({
  parcel = null,
  platItem = null,
  review = null,
  draft = null,
} = {}) {
  const p = parcel && typeof parcel === "object" ? parcel : {};
  const d = draft && typeof draft === "object" ? draft : {};
  const parcelNoImpact = parseMonitoringBool(p.no_historic_impact);
  const noHistoricImpact =
    d.noHistoricImpact !== undefined && d.noHistoricImpact !== null
      ? parseMonitoringBool(d.noHistoricImpact)
      : parcelNoImpact;
  if (noHistoricImpact) {
    return { noHistoricImpact: true, threatCategories: [] };
  }
  const hasDraftCats = d.threatCategories !== undefined && d.threatCategories !== null;
  const existingCategories = hasDraftCats
    ? normalizeThreatCategoryKeys(d.threatCategories)
    : normalizeThreatCategoryKeys(p.threat_categories || "");
  const hasHumanThreatEdit = Boolean(
    hasDraftCats ||
      p.threat_categories ||
      parcelNoImpact ||
      review?.humanEditedFields?.includes("threatCategories") ||
      review?.humanEditedFields?.includes("threatCategory") ||
      review?.tierConfirmed
  );
  return {
    noHistoricImpact: false,
    threatCategories: suggestInitialThreatCategoriesFromFlags({
      flags: platItem?._c?.flags || [],
      hasHumanThreatEdit,
      existingCategories,
    }),
  };
}

export function toggleThreatCategorySelection({
  currentCategories = [],
  categoryKey = "",
  currentNoHistoricImpact = false,
} = {}) {
  const cleanKey = sanitizeMonitoringText(categoryKey).toLowerCase();
  const validKeys = new Set(PHASE0_THREAT_CATEGORY_OPTIONS.map((o) => o.key));
  const cur = currentNoHistoricImpact ? [] : normalizeThreatCategoryKeys(currentCategories);
  if (!validKeys.has(cleanKey)) {
    return { threatCategories: cur, noHistoricImpact: Boolean(currentNoHistoricImpact) };
  }
  const has = cur.includes(cleanKey);
  const next = has ? cur.filter((k) => k !== cleanKey) : [...cur, cleanKey];
  return {
    threatCategories: next,
    noHistoricImpact: false,
  };
}

export function toggleNoHistoricImpact({
  currentNoHistoricImpact = false,
  currentCategories = [],
} = {}) {
  const nextFlag = !Boolean(currentNoHistoricImpact);
  return {
    noHistoricImpact: nextFlag,
    threatCategories: nextFlag ? [] : normalizeThreatCategoryKeys(currentCategories),
  };
}

/* ---------- 3. Split Building Summary vs. Dated Filing Decision Notes ---------- */

function formatDatedScreeningNoteEntry({
  text = "",
  dateIso = "",
  actorRole = "staff",
  appNo = "",
} = {}) {
  const cleanBody = sanitizeMonitoringText(text);
  if (!cleanBody) return "";
  const ymd = toChicagoCalendarDate(dateIso || new Date().toISOString());
  const usDate = ymd ? `${ymd.slice(5, 7)}/${ymd.slice(8, 10)}/${ymd.slice(0, 4)}` : "";
  const roleLabel =
    sanitizeMonitoringText(actorRole).toLowerCase() === "screener" ? "Screener" : "Staff";
  const cleanApp = sanitizeMonitoringText(appNo);
  const header = [usDate, roleLabel, cleanApp ? `re: ${cleanApp}` : ""].filter(Boolean).join(" · ");
  return header ? `[${header}] ${cleanBody}` : cleanBody;
}

const STAMPED_SCREENING_NOTE_RE = /^\[\d{2}\/\d{2}\/\d{4}\b/;
const INLINE_STAMPED_ENTRY_SPLIT_RE = /[ \t]+(?=\[\d{2}\/\d{2}\/\d{4}\s*·)/g;
const LEGACY_NOTE_METADATA_TAIL_RE = /[ \t]*\|[ \t]*(?:Sources|Follow-up):[^\r\n]*/i;
const LEGACY_STANDALONE_META_HEADER_RE = /^(?:\|[ \t]*)?(?:Sources|Follow-up):[^\r\n]*$/i;

function splitScreeningNoteLines(rawNotes = "") {
  const raw = String(rawNotes || "");
  if (!raw.trim()) return [];
  return raw.replace(INLINE_STAMPED_ENTRY_SPLIT_RE, "\n").split(/\r?\n/);
}

/**
 * Strip legacy `| Sources: ...` / `| Follow-up: ...` tails per line without deleting subsequent
 * historical dated screening note entries (`[MM/DD/YYYY ...]`) or newly appended user note lines.
 * Multi-line continuation dropping applies only after standalone legacy `Sources:` / `Follow-up:`
 * header lines (never after an inline `| Sources:` tail on a normal note line).
 */
export function stripTrailingNoteMetadata(rawNotes = "") {
  const rawLines = splitScreeningNoteLines(rawNotes);
  if (!rawLines.length) return "";
  const cleaned = [];
  let inLegacyMetaBlock = false;
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      inLegacyMetaBlock = false;
      continue;
    }
    if (STAMPED_SCREENING_NOTE_RE.test(trimmed)) {
      inLegacyMetaBlock = false;
    } else if (inLegacyMetaBlock) {
      continue;
    }
    if (LEGACY_STANDALONE_META_HEADER_RE.test(trimmed)) {
      inLegacyMetaBlock = true;
      continue;
    }
    if (LEGACY_NOTE_METADATA_TAIL_RE.test(trimmed)) {
      const stripped = trimmed.replace(LEGACY_NOTE_METADATA_TAIL_RE, "").trim();
      if (stripped) cleaned.push(stripped);
    } else {
      cleaned.push(trimmed);
    }
  }
  return cleaned.join("\n").trim();
}

function appendDatedScreeningNote({
  existingNotes = "",
  newNoteText = "",
  dateIso = "",
  actorRole = "staff",
  appNo = "",
} = {}) {
  const stamped = formatDatedScreeningNoteEntry({
    text: newNoteText,
    dateIso,
    actorRole,
    appNo,
  });
  const prev = String(existingNotes || "").trim();
  if (!stamped) return prev;
  if (!prev) return stamped;
  return `${stamped}\n${prev}`;
}

export function formatNoteForCommit({
  rawNotes = "",
  existingNotes = "",
  actorRole = "staff",
  appNo = "",
  dateIso = "",
} = {}) {
  const text = stripTrailingNoteMetadata(rawNotes);
  if (!text) return "";
  const cleanExisting = stripTrailingNoteMetadata(existingNotes);
  if (cleanExisting) {
    if (text === cleanExisting) return text;
    if (text.startsWith(`${cleanExisting}\n`)) {
      const appendedSuffix = text.slice(cleanExisting.length).trim();
      if (appendedSuffix && !STAMPED_SCREENING_NOTE_RE.test(appendedSuffix)) {
        return appendDatedScreeningNote({
          existingNotes: cleanExisting,
          newNoteText: appendedSuffix.replace(/\r?\n+/g, " "),
          dateIso,
          actorRole,
          appNo,
        });
      }
    }
  }
  const lines = text
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter(Boolean);
  const firstStampedIdx = lines.findIndex((ln) => STAMPED_SCREENING_NOTE_RE.test(ln));
  if (firstStampedIdx < 0) {
    return appendDatedScreeningNote({
      existingNotes: "",
      newNoteText: lines.join(" "),
      dateIso,
      actorRole,
      appNo,
    });
  }
  const prependedNewLines = lines.slice(0, firstStampedIdx);
  const preservedHistoryLines = lines.slice(firstStampedIdx);
  if (prependedNewLines.length === 0) return preservedHistoryLines.join("\n");
  return appendDatedScreeningNote({
    existingNotes: preservedHistoryLines.join("\n"),
    newNoteText: prependedNewLines.join(" "),
    dateIso,
    actorRole,
    appNo,
  });
}

export function parseDatedScreeningNotes(rawNotes = "") {
  const lines = splitScreeningNoteLines(rawNotes)
    .map((ln) => ln.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  return lines.map((line) => {
    const m = line.match(/^\[(\d{2}\/\d{2}\/\d{4})(?:\s*·\s*([^\]]+))?\]\s*(.*)$/);
    if (!m) {
      return { date: "", meta: "", body: sanitizeMonitoringText(line), raw: line };
    }
    return {
      date: m[1],
      meta: sanitizeMonitoringText(m[2] || ""),
      body: sanitizeMonitoringText(m[3] || ""),
      raw: line,
    };
  });
}

/* ---------- 4. Waiting for Documents Hold & Persisted Auto-Return ---------- */

export function createWaitingForDocsState({
  hasPlatPdf = false,
  hasNoticePdf = false,
  nowIso = "",
  heldCycleKey = "",
  heldAppNo = "",
} = {}) {
  const ts = sanitizeMonitoringText(nowIso) || new Date().toISOString();
  const out = {
    waitingForDocs: true,
    waitingSinceIso: ts,
    waitingDocSnapshot: {
      hasPlatPdf: Boolean(hasPlatPdf),
      hasNoticePdf: Boolean(hasNoticePdf),
    },
  };
  const cleanCycle = sanitizeMonitoringText(heldCycleKey);
  const cleanApp = sanitizeMonitoringText(heldAppNo);
  if (cleanCycle) out.heldCycleKey = cleanCycle;
  if (cleanApp) out.heldAppNo = cleanApp;
  return out;
}

export function parseWaitingStateJson(rawVal) {
  const norm = normalizeWaitingStateJson(rawVal);
  if (!norm) return null;
  try {
    const parsed = JSON.parse(norm);
    return parsed && parsed.waitingForDocs ? parsed : null;
  } catch (_e) {
    return null;
  }
}

export function isItemWaitingForDocs({
  parcel = null,
  review = null,
  hasAuthoritativeCloud = false,
} = {}) {
  if (hasAuthoritativeCloud) {
    return Boolean(parseWaitingStateJson(parcel?.waiting_state_json)?.waitingForDocs);
  }
  const pWait = parseWaitingStateJson(parcel?.waiting_state_json);
  if (pWait?.waitingForDocs) return true;
  const rWait = parseWaitingStateJson(review?.waitingState || review?.waiting_state_json);
  return Boolean(rWait?.waitingForDocs);
}

/**
 * Return `true` only when a NEW Plat PDF or Notice PDF arrived compared to `waitingDocSnapshot`,
 * ensuring re-holding a filing after one PDF already exists snapshots the current PDF presence
 * and never triggers an infinite auto-return bounce loop. When `heldCycleKey`/`heldAppNo` is
 * recorded on the hold, prior cycle occurrences never prematurely clear a newer cycle's hold.
 */
export function shouldAutoClearWaitingForDocs({
  waitingState = null,
  hasPlatPdf = false,
  hasNoticePdf = false,
  currentCycleKey = "",
  currentAppNo = "",
} = {}) {
  const st =
    typeof waitingState === "string"
      ? parseWaitingStateJson(waitingState)
      : waitingState && waitingState.waitingForDocs
      ? waitingState
      : null;
  if (!st || !st.waitingForDocs) return false;
  const heldCycle = sanitizeMonitoringText(st.heldCycleKey || "");
  const heldApp = sanitizeMonitoringText(st.heldAppNo || "");
  const curCycle = sanitizeMonitoringText(currentCycleKey || "");
  const curApp = sanitizeMonitoringText(currentAppNo || "");
  if (heldCycle && curCycle) {
    if (curCycle < heldCycle) return false;
    if (curCycle === heldCycle && heldApp && curApp && curApp !== heldApp) return false;
  } else if (heldApp && curApp && curApp !== heldApp) {
    return false;
  }
  const snap = st.waitingDocSnapshot || {};
  const newPlatArrived = Boolean(hasPlatPdf) && !Boolean(snap.hasPlatPdf);
  const newNoticeArrived = Boolean(hasNoticePdf) && !Boolean(snap.hasNoticePdf);
  return newPlatArrived || newNoticeArrived;
}

/* ---------- 5. America/Chicago CST 3-Bucket Next Action Date Sort ---------- */

function resolveNextActionDateIso(item = null) {
  if (!item || typeof item !== "object") return "";
  const candidates = [item.hearingDateIso, item.pcDateIso, item._cycleKey, item.cycleKey];
  for (const raw of candidates) {
    const ymd = toChicagoCalendarDate(raw);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
      return ymd;
    }
  }
  return "";
}

/**
 * Deterministic 3-bucket `America/Chicago` CST comparator for `Next Action Date` queue sorting:
 *   - Bucket 0: upcoming dates (`>= todayCst`) ordered earliest-first.
 *   - Bucket 1: past dates (`< todayCst`) ordered most-recent-first.
 *   - Bucket 2: missing or invalid dates strictly last.
 */
export function comparePlatItemsByNextActionDate(
  a,
  b,
  { todayCst = "" } = {}
) {
  const refToday =
    toChicagoCalendarDate(todayCst) || toChicagoCalendarDate(new Date().toISOString());
  const da = resolveNextActionDateIso(a);
  const db = resolveNextActionDateIso(b);
  const bucketOf = (d) => {
    if (!d) return 2;
    return d >= refToday ? 0 : 1;
  };
  const ba = bucketOf(da);
  const bb = bucketOf(db);
  if (ba !== bb) return ba - bb;
  if (ba === 0 && da !== db) return da.localeCompare(db);
  if (ba === 1 && da !== db) return db.localeCompare(da);
  const scoreDiff = (Number(b?._c?.score) || 0) - (Number(a?._c?.score) || 0);
  if (scoreDiff !== 0) return scoreDiff;
  return String(b?.app || "").localeCompare(String(a?.app || ""));
}

/* ---------- 6. Missing-Footprint Street View Hint (506 E 31st St Archetype) ---------- */

export function resolveMissingFootprintStreetViewHint({
  platItem = null,
  review = null,
  parcel = null,
  ageCutoffYear = MONITORING_SCHEMA_CONTRACT.defaultAgeCutoffYear,
} = {}) {
  const at = platItem?.atlas || {};
  if (at.confirmedVacant || isReviewYearCleared(review)) return "";
  if (parcel?.year_built === 0 || String(parcel?.year_built ?? "").trim() === "0") return "";
  const hasBuildingFootprint = Boolean(sanitizeMonitoringText(at.buildingId || ""));
  const isParcelOnlyFallback = sanitizeMonitoringText(at.coordSource || "").toLowerCase() === "parcel";
  if (hasBuildingFootprint || !isParcelOnlyFallback) return "";
  const rawYr = Number(at.earliestYearBuilt || parcel?.hcad_year_built || 0) || 0;
  const minYr = MONITORING_SCHEMA_CONTRACT.minStandingYear;
  const cutoff = Number(ageCutoffYear) || MONITORING_SCHEMA_CONTRACT.defaultAgeCutoffYear;
  if (rawYr >= minYr && rawYr <= cutoff) {
    return `Verify on Street View: HCAD lists ${rawYr}, no matched Atlas building footprint`;
  }
  return "";
}

/* ---------- 7. Unified Decision & Screener/Staff Flow Patch Builders ---------- */

export function resolveActiveDecisionSelection({ parcel = null, review = null, role = "staff" } = {}) {
  const normRole = sanitizeMonitoringText(role).toLowerCase();
  if (normRole === "screener") {
    return sanitizeMonitoringText(parcel?.recommended_outcome || "").toLowerCase();
  }
  const pendingRec = sanitizeMonitoringText(parcel?.recommended_outcome || "").toLowerCase();
  if (pendingRec && hasPendingScreenerRecommendation(parcel)) {
    return pendingRec;
  }
  const conf = resolveConfirmedUnifiedOutcome(parcel);
  if (conf) return conf;
  if (pendingRec) return pendingRec;
  if (review?.tierConfirmed && review?.tier) {
    return legacyTierToUnifiedDecision(review.tier);
  }
  return "";
}

const SIG_TO_DEFAULT_DECISION = Object.freeze({
  high: "act",
  moderate: "watch",
});

export function buildScreenerSendSuggestionPatch({
  recommendedOutcome = "",
  recommendedSignificance = "",
  significanceBasis = "",
  integrity = "",
  threatCategories = [],
  noHistoricImpact = false,
  buildingSummary = "",
  screeningNotes = "",
  waitingStateJson = "",
} = {}) {
  const cleanOut = sanitizeMonitoringText(recommendedOutcome).toLowerCase();
  const cleanSig = sanitizeMonitoringText(recommendedSignificance).toLowerCase();
  return {
    review_status: cleanSig === "needs_research" ? "needs_research" : "assessed",
    recommended_significance: cleanSig === "needs_research" ? "" : cleanSig,
    recommended_outcome: cleanOut,
    significance_basis: Array.isArray(significanceBasis)
      ? significanceBasis.join("; ")
      : sanitizeMonitoringText(significanceBasis),
    integrity: sanitizeMonitoringText(integrity),
    threat_categories: noHistoricImpact
      ? ""
      : normalizeThreatCategoryKeys(threatCategories).join("; "),
    no_historic_impact: parseMonitoringBool(noHistoricImpact),
    building_summary: sanitizeMonitoringText(buildingSummary).slice(
      0,
      Number(MONITORING_SCHEMA_CONTRACT.buildingSummaryMaxChars) || 4000
    ),
    screening_notes: sanitizeMonitoringText(screeningNotes),
    waiting_state_json: normalizeWaitingStateJson(waitingStateJson),
  };
}

export function buildStaffConfirmRecommendationPatch({
  parcel = null,
  isWatchlist = false,
  overrideDecision = "",
  overrideSignificance = "",
  nextHearingDateCst = "",
  asOfDateCst = "",
} = {}) {
  const p = parcel && typeof parcel === "object" ? parcel : {};
  const cleanOverrideDec = sanitizeMonitoringText(overrideDecision).toLowerCase();
  const cleanRecOutcome = sanitizeMonitoringText(p.recommended_outcome).toLowerCase();
  const recSigKey = sanitizeMonitoringText(p.recommended_significance).toLowerCase();
  const targetDecision =
    cleanOverrideDec ||
    cleanRecOutcome ||
    resolveConfirmedUnifiedOutcome(p) ||
    SIG_TO_DEFAULT_DECISION[recSigKey] ||
    "record";
  const targetSig =
    sanitizeMonitoringText(overrideSignificance).toLowerCase() ||
    recSigKey ||
    sanitizeMonitoringText(p.significance_level).toLowerCase();
  const existingOutcome = sanitizeMonitoringText(p.outcome).toLowerCase();
  const preserveExistingClosedOutcome =
    isClosedOutcomeCompatibleWithDecision("closed_lost", existingOutcome) && targetDecision === "closed_lost"
      ? existingOutcome
      : !cleanOverrideDec &&
        !cleanRecOutcome &&
        isClosedOutcomeCompatibleWithDecision("closed_not_relevant", existingOutcome) &&
        targetDecision === "closed_not_relevant"
      ? existingOutcome
      : "";
  const mapped = mapUnifiedDecisionToParcelFields({
    decision: targetDecision,
    significance: targetSig,
    isWatchlist,
    closedOutcome: preserveExistingClosedOutcome,
    protectionLevel: p.protection_level || "none",
    threatStage: p.threat_stage ?? 3,
    nextHearingDateCst,
    asOfDateCst,
  });
  return {
    ...mapped,
    // Clear/supersede pending Screener recommendation cleanly in Approve and Save Adjusted Decision flows
    recommended_significance: "",
    recommended_outcome: "",
    waiting_state_json: "",
  };
}

/* ---------- 8. Post-Walkthrough Pure Helpers (F3, F5, F6, F10, F12, F13) ---------- */

/**
 * Format multi-parcel plat addresses into a concise headline (max `maxShown` inline) while
 * returning the complete deduplicated address array for collapsible Evidence display.
 * Sorts numeric house numbers numerically (800 before 1000) and uses ASCII "to" (never dashes).
 */
export function formatPlatHeadlineAddress(rawAddress = "", maxShown = 3) {
  const limit = Math.max(1, Number(maxShown) || 3);
  const rawParts = Array.isArray(rawAddress)
    ? rawAddress
    : String(rawAddress || "").split(/[;\r\n]+/);
  const seen = new Set();
  const allAddresses = [];
  for (const part of rawParts) {
    const clean = sanitizeMonitoringText(part).replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = clean.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    allAddresses.push(clean);
  }
  const totalCount = allAddresses.length;
  if (totalCount === 0) {
    return { headline: "", totalCount: 0, overflowCount: 0, allAddresses: [] };
  }
  if (totalCount <= limit) {
    return {
      headline: allAddresses.join("; "),
      totalCount,
      overflowCount: 0,
      allAddresses,
    };
  }
  // Check if all addresses share a single street name with leading numeric house numbers
  const parsedNumeric = allAddresses.map((addr) => {
    const m = addr.match(/^(\d+)\s+(.+)$/);
    if (!m) return null;
    return { num: parseInt(m[1], 10), street: m[2].trim(), streetKey: m[2].trim().toUpperCase(), raw: addr };
  });
  const allSingleStreetNumeric =
    parsedNumeric.every(Boolean) &&
    new Set(parsedNumeric.map((p) => p.streetKey)).size === 1;
  if (allSingleStreetNumeric) {
    const sortedNums = parsedNumeric.slice().sort((a, b) => a.num - b.num);
    const minNum = sortedNums[0].num;
    const maxNum = sortedNums[sortedNums.length - 1].num;
    const streetLabel = sortedNums[0].street;
    const headline =
      minNum !== maxNum
        ? `${minNum} to ${maxNum} ${streetLabel} (${totalCount} lots)`
        : `${sortedNums[0].raw} (${totalCount} lots)`;
    return {
      headline,
      totalCount,
      overflowCount: totalCount - 1,
      allAddresses,
    };
  }
  const overflowCount = totalCount - 1;
  return {
    headline: `${allAddresses[0]} (+${overflowCount} more ${overflowCount === 1 ? "address" : "addresses"})`,
    totalCount,
    overflowCount,
    allAddresses,
  };
}

function normalizeHcadDigits13(rawVal = "") {
  const digits = String(rawVal || "").replace(/\D/g, "");
  if (digits.length >= 10 && digits.length <= 13) return digits.padStart(13, "0");
  return "";
}

function extractItemAppSet(item) {
  const apps = new Set();
  const pushApp = (v) => {
    const c = sanitizeMonitoringText(v).toUpperCase();
    if (c) apps.add(c);
  };
  if (!item || typeof item !== "object") return apps;
  pushApp(item.app);
  pushApp(item.linkedAppNo);
  for (const a of item.allApps || []) pushApp(a);
  for (const a of item._mergedApps || []) pushApp(a);
  for (const a of item._consolidatedApps || []) pushApp(a);
  for (const pc of item.priorCycles || []) pushApp(pc?.app);
  return apps;
}

function extractItemHcadSet(item) {
  const hcads = new Set();
  const pushH = (v) => {
    for (const tok of String(v || "").split(/[;,|\s]+/)) {
      const h = normalizeHcadDigits13(tok);
      if (h) hcads.add(h);
    }
  };
  if (!item || typeof item !== "object") return hcads;
  pushH(item.hcad);
  pushH(item._parcelAssessment?.parcel?.hcad_num);
  pushH(item._parcelAssessment?.parcel?.related_hcads);
  for (const pb of item.atlas?.parcelBreakdown || []) pushH(pb?.hcad);
  return hcads;
}

/**
 * Preserve the currently selected property when toggling Agenda View Mode
 * (`single` <-> `merged` <-> `unmerged`).
 * Priority: exact `_occKey` -> overlapping application ID -> canonical `parcelId` -> 13-digit HCAD.
 * For `merged` -> `unmerged` where multiple cycles match, deterministically picks the latest cycle.
 */
export function resolvePreservedSelectionAcrossViewMode({
  prevSelection = null,
  visibleItems = [],
} = {}) {
  const list = Array.isArray(visibleItems) ? visibleItems.filter((it) => it && it._occKey) : [];
  if (!list.length) return null;
  if (!prevSelection || typeof prevSelection !== "object") return list[0]._occKey;

  const prevOcc = sanitizeMonitoringText(prevSelection.occKey || prevSelection._occKey || "");
  if (prevOcc) {
    const exact = list.find((it) => it._occKey === prevOcc);
    if (exact) return exact._occKey;
  }

  const prevApps = new Set(
    [
      prevSelection.app,
      prevSelection.linkedAppNo,
      ...(Array.isArray(prevSelection.allApps) ? prevSelection.allApps : []),
      ...(Array.isArray(prevSelection._mergedApps) ? prevSelection._mergedApps : []),
      ...(Array.isArray(prevSelection._consolidatedApps) ? prevSelection._consolidatedApps : []),
    ]
      .map((a) => sanitizeMonitoringText(a).toUpperCase())
      .filter(Boolean)
  );
  const prevParcelId = sanitizeMonitoringText(prevSelection.parcelId || "");
  const prevHcads = new Set(
    (Array.isArray(prevSelection.hcads) ? prevSelection.hcads : [prevSelection.hcad || ""])
      .flatMap((v) => String(v || "").split(/[;,|\s]+/))
      .map(normalizeHcadDigits13)
      .filter(Boolean)
  );

  const pickBestMatch = (matches) => {
    if (!matches.length) return null;
    if (matches.length === 1) return matches[0]._occKey;
    // Deterministically pick the latest cycleKey when multiple rows match (e.g. merged -> unmerged)
    const sorted = matches.slice().sort((a, b) =>
      String(b._cycleKey || "").localeCompare(String(a._cycleKey || ""))
    );
    return sorted[0]._occKey;
  };

  if (prevApps.size > 0) {
    const byApp = list.filter((it) => {
      const itApps = extractItemAppSet(it);
      for (const a of prevApps) {
        if (itApps.has(a)) return true;
      }
      return false;
    });
    const hit = pickBestMatch(byApp);
    if (hit) return hit;
  }

  if (prevParcelId) {
    const byPid = list.filter(
      (it) => sanitizeMonitoringText(it._parcelAssessment?.parcelId || it.parcelId || "") === prevParcelId
    );
    const hit = pickBestMatch(byPid);
    if (hit) return hit;
  }

  if (prevHcads.size > 0) {
    const byHcad = list.filter((it) => {
      const itHcads = extractItemHcadSet(it);
      for (const h of prevHcads) {
        if (itHcads.has(h)) return true;
      }
      return false;
    });
    const hit = pickBestMatch(byHcad);
    if (hit) return hit;
  }

  return list[0]._occKey;
}

/**
 * Single centralized UI capability descriptor enforcing strict anonymous read-only boundaries (F5)
 * and Staff vs. Screener Watchlist lifecycle separation.
 * When unauthenticated, every mutation, localStorage persistence, import/export, and reviewer-name
 * control is strictly disabled/hidden so anonymous visitors browse strictly read-only.
 */
export function deriveMonitoringUiCapabilities(session = null) {
  const isSignedIn = Boolean(session && session.authorized === true);
  const role = isSignedIn
    ? sanitizeMonitoringText(session.role || "staff").toLowerCase() === "screener"
      ? "screener"
      : "staff"
    : "public";
  const isStaff = role === "staff";
  const isScreener = role === "screener";
  return Object.freeze({
    isSignedIn,
    role,
    isStaff,
    isScreener,
    canMutateWorkspace: isSignedIn,
    canPersistLocalState: isSignedIn,
    canMarkActivityRead: isSignedIn,
    canEditParcelCorrections: isSignedIn,
    canManageWatchlist: isStaff,
    canUseLocalImportExport: isSignedIn,
    canUseModeration: isStaff,
    canShowReviewerInput: isSignedIn,
    canShowSyncRefresh: isSignedIn,
  });
}

function normalizeStringListSorted(val) {
  const arr = Array.isArray(val)
    ? val
    : String(val || "")
        .split(/[;|,]+/)
        .map((s) => s.trim());
  return Array.from(
    new Set(arr.map((s) => sanitizeMonitoringText(s).toLowerCase()).filter(Boolean))
  ).sort();
}

function normalizeStoryCheckForFingerprint(rawStoryCheck) {
  let obj = rawStoryCheck;
  if (typeof obj === "string" && obj.trim()) {
    try {
      obj = JSON.parse(obj);
    } catch (_e) {
      obj = {};
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const out = {};
  for (const k of Object.keys(obj).sort()) {
    const v = obj[k];
    if (v && typeof v === "object") {
      const note = sanitizeMonitoringText(v.note || "");
      const checked = Boolean((v.checked ?? v.done) || note);
      if (!checked && !note) continue;
      out[k] = { checked, note };
    } else if (typeof v === "string") {
      const note = sanitizeMonitoringText(v);
      if (!note) continue;
      out[k] = { checked: true, note };
    } else if (v) {
      out[k] = { checked: true, note: "" };
    }
  }
  return out;
}

/**
 * Deterministic fingerprint covering EVERY Screener-editable decision field (including
 * storyCheck, sources, and followup) so `Send Suggestion` stays disabled once sent and
 * re-enables cleanly as `Update Suggestion` if and only if a field changes.
 */
export function buildScreenerSuggestionFingerprint({
  decision = "",
  significance = "",
  basis = [],
  integrity = "",
  threatCategories = [],
  noHistoricImpact = false,
  storyCheck = null,
  buildingSummary = "",
  screeningNotes = "",
  sources = "",
  followup = "",
} = {}) {
  const noImpact = parseMonitoringBool(noHistoricImpact);
  return JSON.stringify({
    decision: sanitizeMonitoringText(decision).toLowerCase(),
    significance: sanitizeMonitoringText(significance).toLowerCase(),
    basis: normalizeStringListSorted(basis),
    integrity: sanitizeMonitoringText(integrity).toLowerCase(),
    threatCategories: noImpact ? [] : normalizeThreatCategoryKeys(threatCategories).slice().sort(),
    noHistoricImpact: noImpact,
    storyCheck: normalizeStoryCheckForFingerprint(storyCheck),
    buildingSummary: sanitizeMonitoringText(buildingSummary),
    screeningNotes: sanitizeMonitoringText(screeningNotes),
    sources: sanitizeMonitoringText(sources),
    followup: sanitizeMonitoringText(followup),
  });
}

/**
 * Pure 4-state Screener submission CTA controller (`idle` | `sending` | `sent` | `error`).
 */
export function deriveScreenerSendState({
  submissionState = null,
  currentFingerprint = "",
  hasRecommendationChoice = false,
} = {}) {
  const st = submissionState && typeof submissionState === "object" ? submissionState : {};
  const status = sanitizeMonitoringText(st.status || "idle").toLowerCase();
  const submittedFp = String(st.submittedFingerprint || "");
  const isDirty = Boolean(submittedFp && currentFingerprint && submittedFp !== currentFingerprint);

  if (status === "sending") {
    return {
      status: "sending",
      disabled: true,
      label: "Sending...",
      cssModifier: "is-sending",
      errorMessage: "",
      isDirty: false,
    };
  }
  if (status === "sent" && !isDirty && submittedFp) {
    return {
      status: "sent",
      disabled: true,
      label: "✓ Suggestion Sent",
      cssModifier: "is-sent",
      errorMessage: "",
      isDirty: false,
    };
  }
  if (status === "sent" && isDirty) {
    return {
      status: "dirty",
      disabled: !hasRecommendationChoice,
      label: "Update Suggestion",
      cssModifier: "is-update",
      errorMessage: "",
      isDirty: true,
    };
  }
  if (status === "error") {
    return {
      status: "error",
      disabled: !hasRecommendationChoice,
      label: submittedFp ? "Retry Update Suggestion" : "Retry Send Suggestion",
      cssModifier: "is-error",
      errorMessage: sanitizeMonitoringText(st.errorMessage || "Could not sync suggestion; retry."),
      isDirty: true,
    };
  }
  return {
    status: "idle",
    disabled: !hasRecommendationChoice,
    label: submittedFp ? "Update Suggestion" : "✓ Send Suggestion",
    cssModifier: "",
    errorMessage: "",
    isDirty: Boolean(submittedFp && isDirty),
  };
}

/**
 * Resolve Screener attribution from the latest `role === "screener"` entry in
 * `Decisions.history_json` first so Staff metadata edits or Dismiss -> Undo never
 * overwrite who originally authored the Screener recommendation.
 */
export function resolveScreenerAttributionLabel({ parcel = null, decision = null } = {}) {
  const rawHist = decision?.history_json || "";
  if (rawHist) {
    let list = rawHist;
    if (typeof rawHist === "string") {
      try {
        list = JSON.parse(rawHist);
      } catch (_e) {
        list = [];
      }
    }
    const entries = Array.isArray(list)
      ? list
      : list && typeof list === "object" && Array.isArray(list.entries)
        ? list.entries
        : [];
    if (entries.length) {
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        const entry = entries[i];
        if (!entry || typeof entry !== "object") continue;
        if (sanitizeMonitoringText(entry.role || "").toLowerCase() === "screener") {
          const by = sanitizeMonitoringText(entry.by || "");
          if (by) return by;
        }
      }
    }
  }
  const actorRole = sanitizeMonitoringText(decision?.actor_role || "").toLowerCase();
  if (actorRole === "screener") {
    const by = sanitizeMonitoringText(decision?.decided_by || "");
    if (by) return by;
  }
  return sanitizeMonitoringText(parcel?.updated_by || decision?.decided_by || "Screener");
}

/**
 * Pure mutual-exclusion action state for Staff reviewing a parcel (with or without a pending
 * Screener recommendation) across Agenda and Watchlist contexts (F12).
 * Computed BEFORE rendering either `#screenerRecBanner` or the bottom action bar.
 */
export function computeStaffScreenerActionState({
  parcel = null,
  decision = null,
  draft = null,
  contextMode = "agenda",
  linkedActiveWatch = false,
  hasPendingRec = false,
  activeDecisionVal = "",
  activeSigVal = "",
  activeThreats = [],
  activeNoImpact = false,
  baselineDecision = null,
  baselineThreats = null,
  baselineNoImpact = null,
  baselineScreeningNotes = null,
  activeBasis = [],
  activeIntegrity = "",
  activeSummary = "",
  activeNotes = "",
} = {}) {
  const p = parcel && typeof parcel === "object" ? parcel : {};
  const d = decision && typeof decision === "object" ? decision : {};
  const dr = draft && typeof draft === "object" ? draft : {};
  const normMode = contextMode === "watchlist" ? "watchlist" : "agenda";

  if (!hasPendingRec) {
    const isActOrWatch = activeDecisionVal === "act" || activeDecisionVal === "watch";
    return {
      hasPendingRec: false,
      isAdjusted: false,
      canApproveAsIs: false,
      approveTitle: "",
      canDismiss: false,
      confirmDisabled: false,
      confirmLabel: "✓ Confirm",
      confirmHelperText: "",
      watchlistBtnMode:
        normMode === "agenda" && isActOrWatch
          ? linkedActiveWatch
            ? "confirm_and_sync"
            : "confirm_and_add"
          : "hidden",
      watchlistBtnLabel: linkedActiveWatch ? "✓ Confirm & Sync Watchlist" : "+ Confirm & Add to Watchlist",
    };
  }

  // Watchlist mode renders only the top #screenerRecBanner (Approve + Dismiss) with no Agenda
  // draft decision form or bottom Save Adjusted Decision bar, so Approve must remain actionable.
  if (normMode === "watchlist") {
    return {
      hasPendingRec: true,
      isAdjusted: false,
      canApproveAsIs: true,
      approveTitle: "Accept this Screener suggestion as-is",
      canDismiss: true,
      confirmDisabled: false,
      confirmLabel: "✓ Confirm",
      confirmHelperText: "",
      watchlistBtnMode: "hidden",
      watchlistBtnLabel: "",
    };
  }

  const baseRecOutcome = sanitizeMonitoringText(
    baselineDecision !== null && baselineDecision !== undefined
      ? baselineDecision
      : p.recommended_outcome || resolveConfirmedUnifiedOutcome(p) || ""
  ).toLowerCase();
  const baseRecSig = sanitizeMonitoringText(
    p.review_status === "needs_research" && !p.recommended_significance
      ? "needs_research"
      : p.recommended_significance || p.significance_level || ""
  ).toLowerCase();
  const baseNoImpact =
    baselineNoImpact !== null && baselineNoImpact !== undefined
      ? parseMonitoringBool(baselineNoImpact)
      : parseMonitoringBool(p.no_historic_impact);
  const baseThreats = baseNoImpact
    ? []
    : normalizeThreatCategoryKeys(
        baselineThreats !== null && baselineThreats !== undefined
          ? baselineThreats
          : p.threat_categories || []
      )
        .slice()
        .sort();
  const baseBasis = normalizeStringListSorted(p.significance_basis || d.significance_basis || "");
  const baseIntegrity = sanitizeMonitoringText(p.integrity || d.integrity || "").toLowerCase();
  const baseSummary = sanitizeMonitoringText(p.building_summary || d.building_summary || "");
  const baseNotes =
    baselineScreeningNotes !== null && baselineScreeningNotes !== undefined
      ? sanitizeMonitoringText(baselineScreeningNotes)
      : stripTrailingNoteMetadata(d.screening_notes || "");

  const curDecision = sanitizeMonitoringText(activeDecisionVal || "").toLowerCase();
  const curSig = sanitizeMonitoringText(activeSigVal || "").toLowerCase();
  const curNoImpact = parseMonitoringBool(activeNoImpact);
  const curThreats = curNoImpact ? [] : normalizeThreatCategoryKeys(activeThreats || []).slice().sort();
  const curBasis = normalizeStringListSorted(activeBasis || []);
  const curIntegrity = sanitizeMonitoringText(activeIntegrity || "").toLowerCase();
  const curSummary = sanitizeMonitoringText(activeSummary || "");
  const curNotes = sanitizeMonitoringText(activeNotes || "");

  const decisionChanged = Boolean(curDecision !== baseRecOutcome);
  const sigChanged = Boolean(curSig !== baseRecSig);
  const threatChanged =
    curNoImpact !== baseNoImpact || JSON.stringify(curThreats) !== JSON.stringify(baseThreats);
  const basisChanged = JSON.stringify(curBasis) !== JSON.stringify(baseBasis);
  const integrityChanged = curIntegrity !== baseIntegrity;
  const summaryChanged = dr.buildingSummaryDraft !== undefined && curSummary !== baseSummary;
  const notesChanged = dr.screeningNotesDraft !== undefined && curNotes !== baseNotes;

  const isAdjusted = Boolean(
    decisionChanged ||
      sigChanged ||
      threatChanged ||
      basisChanged ||
      integrityChanged ||
      summaryChanged ||
      notesChanged
  );

  const effectiveOutcomeForWatchlist = curDecision || baseRecOutcome;
  const showWatchlistBtn =
    normMode === "agenda" &&
    (effectiveOutcomeForWatchlist === "act" || effectiveOutcomeForWatchlist === "watch");

  return {
    hasPendingRec: true,
    isAdjusted,
    canApproveAsIs: !isAdjusted,
    approveTitle: !isAdjusted
      ? "Accept this Screener suggestion as-is"
      : "You edited a field below; click Save Adjusted Decision below or revert edits to approve as-is",
    canDismiss: true,
    confirmDisabled: !isAdjusted,
    confirmLabel: "✓ Save Adjusted Decision",
    confirmHelperText: !isAdjusted
      ? "Click Approve Suggestion above, or change any option here to adjust."
      : "",
    watchlistBtnMode: showWatchlistBtn
      ? isAdjusted
        ? linkedActiveWatch
          ? "save_adjusted_and_sync"
          : "save_adjusted_and_add"
        : linkedActiveWatch
          ? "approve_and_sync"
          : "approve_and_add"
      : "hidden",
    watchlistBtnLabel: isAdjusted
      ? linkedActiveWatch
        ? "✓ Save Adjusted & Sync Watchlist"
        : "+ Save Adjusted & Add to Watchlist"
      : linkedActiveWatch
        ? "✓ Approve & Sync Watchlist"
        : "+ Approve & Add to Watchlist",
  };
}

/**
 * Single source of truth for resolving active Agenda card form state across
 * rendering (`monitoringWorkbenchUi.js`), live button dirty-checking, and Screener submission (`plat-monitor.html`).
 * Prevents drift on `basis`, `integrity`, `threatCategories`, `storyCheck`, and notes drafts.
 */
export function resolveAgendaFormSnapshot({
  assessment = null,
  platItem = null,
  review = null,
  role = "public",
  draft = null,
  domValues = null,
} = {}) {
  const p = assessment?.parcel || {};
  const dr = draft && typeof draft === "object" ? draft : {};
  const dom = domValues && typeof domValues === "object" ? domValues : null;
  const normRole = sanitizeMonitoringText(role || "public").toLowerCase();
  const hasPendingRec = hasPendingScreenerRecommendation(p);

  const baselineDecision = resolveActiveDecisionSelection({ parcel: p, review, role: normRole });
  const decision = dr.decision || baselineDecision;

  const significance =
    dr.significance ||
    (normRole === "screener"
      ? p.review_status === "needs_research" && !p.recommended_significance
        ? "needs_research"
        : p.recommended_significance || ""
      : hasPendingRec
        ? p.review_status === "needs_research" && !p.recommended_significance
          ? "needs_research"
          : p.recommended_significance || p.significance_level || ""
        : p.review_status === "needs_research" && !p.significance_level
          ? "needs_research"
          : p.significance_level || "");

  const basis =
    dom && Array.isArray(dom.basis)
      ? dom.basis.filter(Boolean)
      : Array.isArray(dr.basis)
        ? dr.basis.filter(Boolean)
        : String(p.significance_basis || "")
            .split(/[;,|]+/)
            .map((s) => s.trim())
            .filter(Boolean);

  const integrity =
    dom && dom.integrity !== undefined && dom.integrity !== null
      ? String(dom.integrity)
      : dr.integrity !== undefined && dr.integrity !== null
        ? String(dr.integrity)
        : String(p.integrity || "");

  const effThreats = resolveEffectiveThreatCategories({
    parcel: p,
    platItem,
    review,
    draft: dr,
  });
  const baseThreats = resolveEffectiveThreatCategories({
    parcel: p,
    platItem,
    review,
    draft: {},
  });

  const storyCheck =
    dom && dom.storyCheck && typeof dom.storyCheck === "object"
      ? dom.storyCheck
      : assessment?.storyCheck || {};

  const buildingSummary =
    dom && dom.buildingSummary !== undefined
      ? String(dom.buildingSummary)
      : dr.buildingSummaryDraft !== undefined
        ? String(dr.buildingSummaryDraft)
        : String(p.building_summary || "");

  const baselineScreeningNotes = stripTrailingNoteMetadata(assessment?.screeningNotes || "");
  const screeningNotes =
    dom && dom.screeningNotes !== undefined
      ? String(dom.screeningNotes)
      : dr.screeningNotesDraft !== undefined
        ? String(dr.screeningNotesDraft)
        : baselineScreeningNotes;

  const sources =
    dom && dom.sources !== undefined
      ? String(dom.sources)
      : String(review?.sources || "");

  const followup =
    dom && dom.followup !== undefined
      ? String(dom.followup)
      : String(review?.followup || "");

  return {
    decision,
    baselineDecision,
    significance,
    basis,
    integrity,
    threatCategories: effThreats.threatCategories,
    noHistoricImpact: effThreats.noHistoricImpact,
    baselineThreatCategories: baseThreats.threatCategories,
    baselineNoImpact: baseThreats.noHistoricImpact,
    storyCheck,
    buildingSummary,
    screeningNotes,
    baselineScreeningNotes,
    sources,
    followup,
    hasPendingRec,
    hasRecommendationChoice: Boolean(decision || significance),
  };
}

/**
 * Pure optimistic post-dismissal parcel/decision computation mirroring Code.cjs
 * `handleDismissScreenerSuggestionAction_` (preserves confirmed Staff review_status
 * and confirmation fields while clearing `recommended_outcome` and `recommended_significance`).
 */
function normalizeStaffDecisionFields(decision = null, parcel = null) {
  const d = decision && typeof decision === "object" ? decision : {};
  const p = parcel && typeof parcel === "object" ? parcel : {};
  const reviewStatus = sanitizeMonitoringText(d.review_status || p.review_status || "");
  const significanceLevel = sanitizeMonitoringText(d.significance_level || p.significance_level || "");
  const outcome = sanitizeMonitoringText(d.outcome || p.outcome || "");
  const advocacyStatus =
    sanitizeMonitoringText(d.advocacy_status || p.advocacy_status || "").toLowerCase() || "monitoring";
  const attentionOverride = sanitizeMonitoringText(d.attention_override || p.attention_override || "");
  const recommendedOutcome = sanitizeMonitoringText(d.recommended_outcome || p.recommended_outcome || "");
  const recommendedSignificance = sanitizeMonitoringText(
    d.recommended_significance || p.recommended_significance || ""
  );
  return {
    review_status: reviewStatus,
    significance_level: significanceLevel,
    outcome,
    advocacy_status: advocacyStatus,
    attention_override: attentionOverride,
    recommended_outcome: recommendedOutcome,
    recommended_significance: recommendedSignificance,
  };
}

export function buildOptimisticDismissedParcelDecision({
  parcelId = "",
  previousParcel = null,
  previousDecision = null,
  nowIso = "",
} = {}) {
  const pid = sanitizeMonitoringText(parcelId);
  const baseP = previousParcel && typeof previousParcel === "object" ? previousParcel : { parcel_id: pid };
  const baseD =
    previousDecision && typeof previousDecision === "object"
      ? previousDecision
      : { decision_id: pid ? `DEC:${pid}` : "", parcel_id: pid };
  const ts = sanitizeMonitoringText(nowIso) || new Date().toISOString();

  const norm = normalizeStaffDecisionFields(baseD, baseP);
  const hasStaffConfirmation = Boolean(
    norm.significance_level ||
      norm.outcome ||
      norm.attention_override ||
      (norm.advocacy_status && norm.advocacy_status !== "monitoring")
  );
  const nextReviewStatus = hasStaffConfirmation ? "assessed" : "not_reviewed";

  const expectedStaffFields = {
    review_status: nextReviewStatus,
    significance_level: norm.significance_level,
    outcome: norm.outcome,
    advocacy_status: norm.advocacy_status,
    attention_override: norm.attention_override,
  };

  return {
    hasStaffConfirmation,
    nextReviewStatus,
    expectedPreviousReviewStatus: norm.review_status,
    expectedDismissedOutcome: norm.recommended_outcome,
    expectedDismissedSig: norm.recommended_significance,
    expectedStaffFields,
    parcel: {
      ...baseP,
      parcel_id: pid,
      review_status: nextReviewStatus,
      recommended_outcome: "",
      recommended_significance: "",
      updated_at: ts,
    },
    decision: {
      ...baseD,
      parcel_id: pid,
      review_status: nextReviewStatus,
      recommended_outcome: "",
      recommended_significance: "",
      decided_at: ts,
    },
  };
}

/**
 * Classifies a `conflict: true` response from `dismiss_screener_suggestion`:
 * - `"idempotent_dismissed"`: another Staff session concurrently dismissed the suggestion
 *   WITHOUT changing the underlying Staff confirmation fields.
 * - `"retry"`: the exact same Screener suggestion is still pending AND the underlying Staff
 *   confirmation fields and prior `review_status` are unchanged, and only the server timestamp
 *   shifted (safe for 1-time automatic retry with `serverTs`).
 * - `"conflict"`: another Staff session confirmed or mutated the parcel decision concurrently
 *   (must NOT advance local timestamp or treat as dismissed; roll back and pull fresh cloud state).
 */
export function classifyDismissConflictResponse({
  currentParcel = null,
  currentDecision = null,
  expectedDismissedOutcome = "",
  expectedDismissedSig = "",
  expectedPreviousReviewStatus = "",
  expectedStaffFields = null,
  sentExpectedTs = "",
} = {}) {
  const srvD = currentDecision && typeof currentDecision === "object" ? currentDecision : null;
  const srvP = currentParcel && typeof currentParcel === "object" ? currentParcel : null;
  if (!srvD) return { action: "conflict", serverTs: "" };

  const srvNorm = normalizeStaffDecisionFields(srvD, srvP);
  const expNorm = normalizeStaffDecisionFields(expectedStaffFields, null);
  const serverTs = sanitizeMonitoringText(srvD.decided_at || srvP?.updated_at || "");

  const sameCoreStaffFields =
    srvNorm.significance_level === expNorm.significance_level &&
    srvNorm.outcome === expNorm.outcome &&
    srvNorm.advocacy_status === expNorm.advocacy_status &&
    srvNorm.attention_override === expNorm.attention_override;

  if (!srvNorm.recommended_outcome && !srvNorm.recommended_significance) {
    if (sameCoreStaffFields && srvNorm.review_status === expNorm.review_status) {
      return { action: "idempotent_dismissed", serverTs };
    }
    return { action: "conflict", serverTs: "" };
  }

  const cleanPrevReviewStatus = sanitizeMonitoringText(expectedPreviousReviewStatus);
  const samePriorReviewStatus = cleanPrevReviewStatus
    ? srvNorm.review_status === cleanPrevReviewStatus
    : srvNorm.review_status !== "needs_research";

  if (
    sameCoreStaffFields &&
    samePriorReviewStatus &&
    srvNorm.recommended_outcome === sanitizeMonitoringText(expectedDismissedOutcome) &&
    srvNorm.recommended_significance === sanitizeMonitoringText(expectedDismissedSig) &&
    serverTs &&
    serverTs !== sanitizeMonitoringText(sentExpectedTs)
  ) {
    return { action: "retry", serverTs };
  }
  return { action: "conflict", serverTs: "" };
}
