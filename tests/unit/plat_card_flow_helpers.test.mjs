import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PHASE0_THREAT_CATEGORY_OPTIONS,
  UNIFIED_DECISION_OPTIONS,
  buildRoleScopedUndoPatch,
  buildScreenerSendSuggestionPatch,
  buildStaffConfirmRecommendationPatch,
  clearPostActionPinState,
  cloneSnapshot,
  comparePlatItemsByNextActionDate,
  createPostActionPinState,
  createWaitingForDocsState,
  formatFoldedDecisionSummaryLine,
  formatNoteForCommit,
  formatRecommendedOutcomeLabel,
  isAgendaDecisionConfirmed,
  isConfirmedRecordOrClosedFoldable,
  isItemWaitingForDocs,
  isOccKeyPinned,
  parseDatedScreeningNotes,
  parseWaitingStateJson,
  resolveActiveDecisionSelection,
  resolveEffectiveThreatCategories,
  resolveMissingFootprintStreetViewHint,
  resolveNextUnscreenedOccKey,
  shouldAutoClearWaitingForDocs,
  stripTrailingNoteMetadata,
  toggleNoHistoricImpact,
  toggleThreatCategorySelection,
} from "../../app/js/platCardFlowHelpers.js";
import {
  resolveNextWatchlistTrackerStatus,
  resolveWatchlistEditFormCoupling,
  resolveWatchlistEditFormSaveLifecycle,
  resolveWatchlistLifecycleTransition,
} from "../../app/js/watchlistSyncHelpers.js";
import {
  MONITORING_SCHEMA_CONTRACT,
  classifyUnscreenedPlatSuggestion,
  deriveLegacyTierFromParcel,
  hasPendingScreenerRecommendation,
  mapUnifiedDecisionToParcelFields,
  normalizeThreatCategoryKeys,
  normalizeWaitingStateJson,
  resolveConfirmedUnifiedOutcome,
  resolveNextHearingDateCst,
} from "../../app/js/parcelMonitoringModel.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");

function stripCommentsAndStrings(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, " ");
}

test("MB-1: platCardFlowHelpers.js enforces strict zero-DOM isolation and exports cohesive Phase 0 constants", () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, "app", "js", "platCardFlowHelpers.js"), "utf8");
  const codeOnly = stripCommentsAndStrings(src);
  assert.equal(/\b(?:document|window|localStorage|sessionStorage|fetch)\b/.test(codeOnly), false);
  assert.equal(src.includes("\u2013"), false, "Zero en-dashes allowed");
  assert.equal(src.includes("\u2014"), false, "Zero em-dashes allowed");
  assert.equal(PHASE0_THREAT_CATEGORY_OPTIONS.length, 4);
  assert.equal(UNIFIED_DECISION_OPTIONS.length, 5);
  assert.equal(formatRecommendedOutcomeLabel("closed_not_relevant"), "Closed / Not Relevant (Tier 4)");
  assert.equal(formatRecommendedOutcomeLabel(""), "Not selected");
});

test("UT-1a: resolveMissingFootprintStreetViewHint flags stale HCAD parcel-only plats and suppresses verified/cleared ones", () => {
  const hint506 = resolveMissingFootprintStreetViewHint({
    platItem: {
      app: "2026-1811",
      atlas: { earliestYearBuilt: 1935, buildingId: "", coordSource: "parcel", confirmedVacant: false },
    },
    review: {},
    parcel: { year_built: "" },
  });
  assert.equal(hint506, "Verify on Street View: HCAD lists 1935, no matched Atlas building footprint");

  assert.equal(
    resolveMissingFootprintStreetViewHint({
      platItem: { atlas: { earliestYearBuilt: 1935, buildingId: "bld_123", coordSource: "parcel" } },
    }),
    ""
  );
  assert.equal(
    resolveMissingFootprintStreetViewHint({
      platItem: { atlas: { earliestYearBuilt: 1935, buildingId: "", coordSource: "parcel" } },
      review: { yearBuilt: "", humanEditedFields: ["yearBuilt"] },
    }),
    ""
  );
  assert.equal(
    resolveMissingFootprintStreetViewHint({
      platItem: { atlas: { earliestYearBuilt: 1935, buildingId: "", coordSource: "parcel" } },
      parcel: { year_built: 0 },
    }),
    ""
  );
  assert.equal(
    resolveMissingFootprintStreetViewHint({
      platItem: { atlas: { earliestYearBuilt: 1995, buildingId: "", coordSource: "parcel" } },
    }),
    ""
  );
});

test("UT-1b: classifyUnscreenedPlatSuggestion separates undesignated vacant lots from binding Historic District infill", () => {
  const winton = classifyUnscreenedPlatSuggestion({
    oldestYr: 0,
    designations: [],
    historicDistrict: "",
    isConfirmedVacant: true,
  });
  assert.equal(winton.suggestedTier, "");
  assert.equal(winton.suggestionKind, "closed_vacant");

  const crockett = classifyUnscreenedPlatSuggestion({
    oldestYr: 0,
    designations: ["City historic district (High First Ward Historic District)"],
    historicDistrict: "High First Ward Historic District",
    isConfirmedVacant: true,
  });
  assert.equal(crockett.suggestedTier, "");
  assert.equal(crockett.suggestionKind, "vacant_binding_hd");

  const bareHd = classifyUnscreenedPlatSuggestion({
    oldestYr: 0,
    designations: [],
    historicDistrict: "Old Sixth Ward",
    isConfirmedVacant: true,
  });
  assert.equal(bareHd.suggestionKind, "vacant_binding_hd");

  const nrhpVacant = classifyUnscreenedPlatSuggestion({
    oldestYr: 0,
    designations: ["National Register Historic District (Heights)"],
    historicDistrict: "",
    isConfirmedVacant: true,
  });
  assert.equal(nrhpVacant.suggestionKind, "closed_vacant");

  const potentialVacant = classifyUnscreenedPlatSuggestion({
    oldestYr: 0,
    designations: ["Potential Historic District"],
    historicDistrict: "",
    isConfirmedVacant: true,
  });
  assert.equal(potentialVacant.suggestionKind, "closed_vacant");
});

test("UT-2a: mapUnifiedDecisionToParcelFields maps Act, Watch, and Record with exact attention_override semantics", () => {
  const actBinding = mapUnifiedDecisionToParcelFields({
    decision: "act",
    significance: "high",
    protectionLevel: "binding",
    threatStage: 3,
  });
  assert.equal(actBinding.legacyTier, "1");
  assert.equal(actBinding.advocacy_status, "active_advocacy");
  assert.equal(actBinding.attention_override, "act");
  assert.equal(resolveConfirmedUnifiedOutcome(actBinding), "act");

  const watchStd = mapUnifiedDecisionToParcelFields({
    decision: "watch",
    significance: "moderate",
    protectionLevel: "none",
    threatStage: 3,
  });
  assert.equal(watchStd.legacyTier, "2");
  assert.equal(watchStd.advocacy_status, "monitoring");
  assert.equal(watchStd.attention_override, "watch");
  assert.equal(resolveConfirmedUnifiedOutcome(watchStd), "watch");

  const rec = mapUnifiedDecisionToParcelFields({
    decision: "record",
    significance: "not_significant",
  });
  assert.equal(rec.legacyTier, "3");
  assert.equal(rec.advocacy_status, "recording_only");
  assert.equal(rec.attention_override, "");
  assert.equal(resolveConfirmedUnifiedOutcome(rec), "record");
});

test("UT-2b: Closed decisions split Lost vs. Not Relevant/Saved and never coerce unconfirmed Screener rows into Tier 3", () => {
  const closedNr = mapUnifiedDecisionToParcelFields({ decision: "closed_not_relevant" });
  assert.equal(closedNr.legacyTier, "4");
  assert.equal(closedNr.advocacy_status, "closed");
  assert.equal(closedNr.outcome, "not_relevant");
  assert.equal(closedNr.attention_override, "");
  assert.equal(resolveConfirmedUnifiedOutcome(closedNr), "closed_not_relevant");

  const closedSaved = mapUnifiedDecisionToParcelFields({
    decision: "closed_not_relevant",
    closedOutcome: "saved",
    significance: "high",
  });
  assert.equal(closedSaved.outcome, "saved");
  assert.equal(closedSaved.legacyTier, "3");
  assert.equal(closedSaved.attention_override, "");

  const lostPlat = mapUnifiedDecisionToParcelFields({
    decision: "closed_lost",
    significance: "high",
    isWatchlist: false,
  });
  assert.equal(lostPlat.outcome, "lost_before_review");
  assert.equal(lostPlat.legacyTier, "4");
  assert.equal(resolveConfirmedUnifiedOutcome(lostPlat), "closed_lost");

  const lostWatch = mapUnifiedDecisionToParcelFields({
    decision: "closed_lost",
    significance: "high",
    isWatchlist: true,
  });
  assert.equal(lostWatch.outcome, "lost");
  assert.equal(lostWatch.legacyTier, "4");

  const wintonScreenerParcel = {
    review_status: "assessed",
    recommended_significance: "not_significant",
    recommended_outcome: "closed_not_relevant",
    significance_level: "",
    advocacy_status: "monitoring",
    outcome: "",
    attention_override: "",
    threat_stage: 3,
  };
  assert.equal(deriveLegacyTierFromParcel(wintonScreenerParcel), "");
  assert.equal(resolveConfirmedUnifiedOutcome(wintonScreenerParcel), "");
});

test("UT-3: Pending Screener recommendation detection and resolution on 1-click Confirm and Adjust & Confirm", () => {
  // Outcome-only Screener recommendation (significance matches Staff, outcome differs) triggers pending banner
  const outcomeOnlyParcel = {
    significance_level: "moderate",
    recommended_significance: "moderate",
    recommended_outcome: "closed_not_relevant",
    advocacy_status: "monitoring",
    attention_override: "watch",
  };
  assert.equal(hasPendingScreenerRecommendation(outcomeOnlyParcel), true);

  // 1-click Confirm Recommendation agrees with Screener and clears pending fields
  const confirmPatch = buildStaffConfirmRecommendationPatch({
    parcel: {
      recommended_significance: "not_significant",
      recommended_outcome: "closed_not_relevant",
      protection_level: "none",
      threat_stage: 3,
    },
    isWatchlist: false,
  });
  assert.equal(confirmPatch.outcome, "not_relevant");
  assert.equal(confirmPatch.advocacy_status, "closed");
  assert.equal(confirmPatch.legacyTier, "4");
  assert.equal(confirmPatch.recommended_significance, "");
  assert.equal(confirmPatch.recommended_outcome, "");
  assert.equal(hasPendingScreenerRecommendation(confirmPatch), false);

  // Adjust & Confirm (Staff disagrees with Screener) clears pending fields so blue banner dismisses cleanly
  const adjustPatch = buildStaffConfirmRecommendationPatch({
    parcel: {
      recommended_significance: "not_significant",
      recommended_outcome: "closed_not_relevant",
      protection_level: "none",
      threat_stage: 3,
    },
    overrideDecision: "watch",
    overrideSignificance: "moderate",
    isWatchlist: false,
  });
  assert.equal(adjustPatch.significance_level, "moderate");
  assert.equal(adjustPatch.attention_override, "watch");
  assert.equal(adjustPatch.legacyTier, "2");
  assert.equal(adjustPatch.recommended_significance, "");
  assert.equal(adjustPatch.recommended_outcome, "");
  assert.equal(hasPendingScreenerRecommendation(adjustPatch), false);
});

test("UT-3b: buildStaffConfirmRecommendationPatch preserves closed Tier 3 outcomes on significance-only Screener recs", () => {
  for (const outcome of ["saved", "moved", "altered", "no_longer_threatened"]) {
    const patch = buildStaffConfirmRecommendationPatch({
      parcel: {
        advocacy_status: "closed",
        outcome,
        significance_level: "moderate",
        recommended_significance: "high",
        recommended_outcome: "",
      },
      isWatchlist: true,
    });
    assert.equal(patch.outcome, outcome);
    assert.equal(patch.legacyTier, "3");
    assert.equal(patch.significance_level, "high");
  }
});

test("UT-6a: Post-action pin lifecycle and folded confirmed Record/Closed summary exemptions", () => {
  const emptyPin = clearPostActionPinState();
  assert.equal(isOccKeyPinned(emptyPin, "2026-12-17::2026-1811"), false);

  const pin = createPostActionPinState({
    occKey: "2026-12-17::2026-1811",
    parcelId: "0420010000001",
    actionLabel: "Confirmed Watch (Tier 2)",
    role: "staff",
    createdWatchPropertyId: "plat-2026-1811",
    previousSiblingReviews: [{ cycleKey: "2026-12-03", app: "2026-1811", reviewSnapshot: { tier: "" } }],
  });
  assert.equal(isOccKeyPinned(pin, "2026-12-17::2026-1811"), true);
  assert.equal(isOccKeyPinned(pin, "2026-12-17::2026-1802"), false);
  assert.equal(pin.previousSiblingReviews.length, 1);

  const closedParcel = { advocacy_status: "closed", outcome: "not_relevant", significance_level: "not_significant" };
  const closedReview = { tier: "4", tierConfirmed: true, why: "[12/08/2026 · Staff · re: 2026-1802] Vacant lot." };
  assert.equal(isConfirmedRecordOrClosedFoldable({ parcel: closedParcel, review: closedReview, isPinned: true }), false);
  assert.equal(isConfirmedRecordOrClosedFoldable({ parcel: closedParcel, review: closedReview, isExpanded: true }), false);
  assert.equal(isConfirmedRecordOrClosedFoldable({ parcel: closedParcel, review: closedReview }), true);
  const summaryLine = formatFoldedDecisionSummaryLine({
    parcel: closedParcel,
    review: closedReview,
    decidedAt: "2026-12-08T18:00:00Z",
  });
  assert.match(summaryLine, /Reviewed 12\/08/);
  assert.match(summaryLine, /Not Significant/);
  assert.match(summaryLine, /Closed \/ Not Relevant/);
  assert.match(summaryLine, /Vacant lot\./);
});

test("UT-6b: resolveNextUnscreenedOccKey wraps dynamically and skips confirmed and waiting items", () => {
  const queue = [
    { _occKey: "c1::A", confirmed: true, waiting: false },
    { _occKey: "c1::B", confirmed: false, waiting: false },
    { _occKey: "c1::C", confirmed: false, waiting: true },
    { _occKey: "c1::D", confirmed: false, waiting: false },
  ];
  assert.equal(
    resolveNextUnscreenedOccKey({
      items: queue,
      currentOccKey: "c1::B",
      isConfirmedFn: (x) => x.confirmed,
      isWaitingFn: (x) => x.waiting,
    }),
    "c1::D"
  );
  assert.equal(
    resolveNextUnscreenedOccKey({
      items: queue,
      currentOccKey: "c1::D",
      isConfirmedFn: (x) => x.confirmed,
      isWaitingFn: (x) => x.waiting,
    }),
    "c1::B"
  );
  assert.equal(
    resolveNextUnscreenedOccKey({
      items: queue.map((q) => ({ ...q, confirmed: true })),
      currentOccKey: "c1::B",
      isConfirmedFn: (x) => x.confirmed,
      isWaitingFn: (x) => x.waiting,
    }),
    ""
  );
});

test("UT-6c: buildRoleScopedUndoPatch omits all Staff-only columns for Screener and emits explicit resets for Staff", () => {
  const staffOnlySet = new Set([
    ...MONITORING_SCHEMA_CONTRACT.columnOwnership.staffOnlyDecisionCols,
    ...MONITORING_SCHEMA_CONTRACT.columnOwnership.staffOnlyParcelMetaCols,
  ]);
  const screenerUndo = buildRoleScopedUndoPatch({
    role: "screener",
    parcelId: "0420010000001",
    previousParcel: {
      parcel_id: "0420010000001",
      significance_level: "high",
      watch_property_id: "wl-1",
      protection_level: "binding",
      designation_note: "Staff note",
    },
    previousDecision: null,
  });
  assert.equal(screenerUndo.review_status, "not_reviewed");
  assert.equal(screenerUndo.recommended_outcome, "");
  assert.equal(screenerUndo.recommended_significance, "");
  assert.equal(screenerUndo.no_historic_impact, false);
  for (const k of Object.keys(screenerUndo)) {
    assert.equal(staffOnlySet.has(k), false, `Screener Undo patch leaked Staff-only key '${k}'`);
  }

  const staffUndo = buildRoleScopedUndoPatch({
    role: "staff",
    parcelId: "0420010000001",
    previousParcel: null,
    previousDecision: null,
  });
  assert.equal(staffUndo.review_status, "not_reviewed");
  assert.equal(staffUndo.significance_level, "");
  assert.equal(staffUndo.advocacy_status, "monitoring");
  assert.equal(staffUndo.outcome, "");
  assert.equal(staffUndo.attention_override, "");
  assert.equal(staffUndo.designation_note, "");
  assert.equal(staffUndo.watch_property_id, "");
});

test("UT-7: Multi-select Threat Categories, stringified Sheets false handling, mutual exclusion & legacy migration", () => {
  assert.deepEqual(
    resolveEffectiveThreatCategories({
      parcel: { threat_categories: "", no_historic_impact: "false" },
      platItem: { _c: { flags: ["pre1976", "split", "dpv"] } },
      review: {},
    }),
    { noHistoricImpact: false, threatCategories: ["building_threatened", "lot_split", "variance_dpv"] }
  );
  assert.deepEqual(
    resolveEffectiveThreatCategories({
      parcel: { threat_categories: "building_threatened", no_historic_impact: "false" },
      platItem: { _c: { flags: ["pre1976"] } },
      review: {},
    }),
    { noHistoricImpact: false, threatCategories: ["building_threatened"] }
  );
  assert.deepEqual(
    resolveEffectiveThreatCategories({
      parcel: { threat_categories: "", no_historic_impact: false },
      platItem: { _c: { flags: ["pre1976", "split"] } },
      review: { humanEditedFields: ["threatCategories"] },
    }),
    { noHistoricImpact: false, threatCategories: [] }
  );
  assert.deepEqual(
    resolveEffectiveThreatCategories({
      parcel: { threat_categories: "", no_historic_impact: true },
      platItem: { _c: { flags: ["pre1976"] } },
      review: {},
    }),
    { noHistoricImpact: true, threatCategories: [] }
  );

  const noImpactOn = toggleNoHistoricImpact({
    currentNoHistoricImpact: false,
    currentCategories: ["building_threatened", "lot_split"],
  });
  assert.equal(noImpactOn.noHistoricImpact, true);
  assert.deepEqual(noImpactOn.threatCategories, []);

  const reSelectCat = toggleThreatCategorySelection({
    currentCategories: [],
    categoryKey: "context_impact",
    currentNoHistoricImpact: true,
  });
  assert.equal(reSelectCat.noHistoricImpact, false);
  assert.deepEqual(reSelectCat.threatCategories, ["context_impact"]);

  assert.deepEqual(
    normalizeThreatCategoryKeys([
      "Significant building threatened",
      "Lot split / subdividing historic lot",
      "Setback / walkable realm variance",
    ]),
    ["building_threatened", "lot_split", "variance_dpv"]
  );
});

test("UT-8: Waiting for Docs hold state, PDF-arrival auto-return & bounce-free re-hold snapshot refresh", () => {
  const initialHold = createWaitingForDocsState({
    hasPlatPdf: false,
    hasNoticePdf: false,
    nowIso: "2026-12-08T18:00:00Z",
  });
  const jsonHold = normalizeWaitingStateJson(initialHold);
  assert.equal(isItemWaitingForDocs({ parcel: { waiting_state_json: jsonHold } }), true);
  assert.deepEqual(parseWaitingStateJson(jsonHold)?.waitingDocSnapshot, {
    hasPlatPdf: false,
    hasNoticePdf: false,
  });

  // No new PDF -> stays held
  assert.equal(
    shouldAutoClearWaitingForDocs({ waitingState: jsonHold, hasPlatPdf: false, hasNoticePdf: false }),
    false
  );
  // Plat PDF arrives -> auto-return triggers
  assert.equal(
    shouldAutoClearWaitingForDocs({ waitingState: jsonHold, hasPlatPdf: true, hasNoticePdf: false }),
    true
  );

  // Re-holding after Plat PDF exists snapshots { hasPlatPdf: true, hasNoticePdf: false } -> NO bounce!
  const reHeld = createWaitingForDocsState({
    hasPlatPdf: true,
    hasNoticePdf: false,
    nowIso: "2026-12-09T14:00:00Z",
  });
  assert.equal(
    shouldAutoClearWaitingForDocs({ waitingState: reHeld, hasPlatPdf: true, hasNoticePdf: false }),
    false
  );
  // Notice PDF later posts -> auto-return triggers once more
  assert.equal(
    shouldAutoClearWaitingForDocs({ waitingState: reHeld, hasPlatPdf: true, hasNoticePdf: true }),
    true
  );
  // Already-complete filing held with both PDFs never bounces
  const bothHeld = createWaitingForDocsState({ hasPlatPdf: true, hasNoticePdf: true });
  assert.equal(
    shouldAutoClearWaitingForDocs({ waitingState: bothHeld, hasPlatPdf: true, hasNoticePdf: true }),
    false
  );
});

test("UT-9: CST 3-bucket Next Action Date sort comparator orders Hearing > PC > Cycle dates cleanly", () => {
  const items = [
    { app: "MISSING", _c: { score: 99 } },
    { app: "PAST_OLD", _cycleKey: "2026-10-15", _c: { score: 80 } },
    { app: "UPCOMING_LATER", hearingDateIso: "2026-12-24", pcDateIso: "2026-12-10", _c: { score: 40 } },
    { app: "PAST_RECENT", pcDateIso: "2026-12-03", _c: { score: 50 } },
    { app: "UPCOMING_SOON", hearingDateIso: "12/12/2026", pcDateIso: "2026-12-20", _c: { score: 30 } },
    { app: "TODAY_CST", pcDateIso: "2026-12-08", _c: { score: 10 } },
  ];
  const sorted = [...items].sort((a, b) =>
    comparePlatItemsByNextActionDate(a, b, { todayCst: "2026-12-08" })
  );
  assert.deepEqual(
    sorted.map((x) => x.app),
    ["TODAY_CST", "UPCOMING_SOON", "UPCOMING_LATER", "PAST_RECENT", "PAST_OLD", "MISSING"]
  );
});

test("UT-10: Dated Filing Decision Notes stamping strips trailing Sources/Follow-up metadata and Screener patch builder works", () => {
  const entry = formatNoteForCommit({
    rawNotes: "Confirmed 1924 craftsman intact on Street View.",
    dateIso: "2026-12-08T18:30:00Z",
    actorRole: "screener",
    appNo: "2026-1811",
  });
  assert.equal(entry, "[12/08/2026 · Screener · re: 2026-1811] Confirmed 1924 craftsman intact on Street View.");

  // Standalone multi-line Sources block appended by legacy sync must NOT turn into synthetic dated notes
  const cleanedCommit = formatNoteForCommit({
    rawNotes: `${entry}\nSources: https://a.example\n1925 Sanborn Vol 2`,
    dateIso: "2026-12-09T16:00:00Z",
    actorRole: "staff",
    appNo: "2026-1811",
  });
  assert.equal(cleanedCommit, entry);

  // Single-line inline "| Sources:" tail is stripped WITHOUT dropping a subsequent unstamped note line
  const preservedAfterInlineTail = formatNoteForCommit({
    rawNotes: `${entry} | Sources: https://a.example\nNewly added follow-up context`,
    existingNotes: `${entry} | Sources: https://a.example`,
    dateIso: "2026-12-09T16:00:00Z",
    actorRole: "staff",
    appNo: "2026-1811",
  });
  assert.equal(
    preservedAfterInlineTail,
    `[12/09/2026 · Staff · re: 2026-1811] Newly added follow-up context\n${entry}`
  );

  // Even when a user edits line 1 directly and appends a line after an inline "| Sources:" tail,
  // stripTrailingNoteMetadata must not drop the appended line
  const editedAfterInlineTail = formatNoteForCommit({
    rawNotes: `${entry.replace("intact", "still intact")} | Sources: https://a.example\nSecond line observation`,
    existingNotes: `${entry} | Sources: https://a.example`,
    dateIso: "2026-12-09T16:00:00Z",
    actorRole: "staff",
    appNo: "2026-1811",
  });
  assert.ok(editedAfterInlineTail.includes("Second line observation"));
  assert.ok(!editedAfterInlineTail.includes("| Sources:"));

  const stacked = formatNoteForCommit({
    rawNotes: "Staff confirmed Watch priority.\n[12/01/2026 · Screener · re: 2026-1800] Legacy note.",
    dateIso: "2026-12-09T16:00:00Z",
    actorRole: "staff",
    appNo: "2026-1811",
  });
  const parsed = parseDatedScreeningNotes(stacked);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].date, "12/09/2026");
  assert.equal(parsed[0].meta, "Staff · re: 2026-1811");
  assert.equal(parsed[0].body, "Staff confirmed Watch priority.");
  assert.equal(parsed[1].date, "12/01/2026");
  assert.equal(parsed[1].body, "Legacy note.");

  const sugPatch = buildScreenerSendSuggestionPatch({
    recommendedOutcome: "closed_not_relevant",
    recommendedSignificance: "not_significant",
    significanceBasis: ["architecture"],
    integrity: "poor",
    threatCategories: ["lot_split"],
    noHistoricImpact: true,
    buildingSummary: "Cleared vacant lot.",
    screeningNotes: entry,
  });
  assert.equal(sugPatch.review_status, "assessed");
  assert.equal(sugPatch.recommended_outcome, "closed_not_relevant");
  assert.equal(sugPatch.recommended_significance, "not_significant");
  assert.equal(sugPatch.no_historic_impact, true);
  assert.equal(sugPatch.threat_categories, "");
  assert.equal(resolveActiveDecisionSelection({ parcel: sugPatch, role: "screener" }), "closed_not_relevant");
});

test("resolveEffectiveThreatCategories includes auto-suggested pills so first-click deselection removes only the clicked pill", () => {
  const effInit = resolveEffectiveThreatCategories({
    parcel: { threat_categories: "", no_historic_impact: false },
    platItem: { _c: { flags: ["pre1976", "split"] } },
    review: {},
    draft: {},
  });
  assert.deepEqual(effInit, {
    noHistoricImpact: false,
    threatCategories: ["building_threatened", "lot_split"],
  });
  const afterUncheck = toggleThreatCategorySelection({
    currentCategories: effInit.threatCategories,
    categoryKey: "building_threatened",
    currentNoHistoricImpact: effInit.noHistoricImpact,
  });
  assert.deepEqual(afterUncheck, { threatCategories: ["lot_split"], noHistoricImpact: false });
});

test("formatNoteForCommit stamps newly appended UI lines when existingNotes is passed and preserves trailing legacy notes untouched", () => {
  const existing = "[12/01/2026 · Screener · re: 2026-1000] Pre-1930 bungalow.";
  const appended = formatNoteForCommit({
    rawNotes: `${existing}\nConfirmed Act after site visit.`,
    existingNotes: existing,
    actorRole: "staff",
    appNo: "2026-1000",
    dateIso: "2026-12-08T18:00:00Z",
  });
  const appendedParsed = parseDatedScreeningNotes(appended);
  assert.equal(appendedParsed.length, 2);
  assert.equal(appendedParsed[0].date, "12/08/2026");
  assert.equal(appendedParsed[0].meta, "Staff · re: 2026-1000");
  assert.equal(appendedParsed[0].body, "Confirmed Act after site visit.");
  assert.equal(appendedParsed[1].date, "12/01/2026");

  // Standalone commit with trailing legacy unstamped note must preserve it in place without re-stamping
  const trailingLegacy = "[12/08/2026 · Screener · re: 2026-1001] Confirmed standing\nLegacy 2025 note";
  const preserved = formatNoteForCommit({
    rawNotes: trailingLegacy,
    actorRole: "staff",
    appNo: "2026-1001",
    dateIso: "2026-12-09T18:00:00Z",
  });
  assert.equal(preserved, trailingLegacy);

  // Prepended new note above stamped + trailing legacy note stamps ONLY the prepended line
  const prepended = formatNoteForCommit({
    rawNotes: `Staff reviewed photos\n${trailingLegacy}`,
    actorRole: "staff",
    appNo: "2026-1001",
    dateIso: "2026-12-09T18:00:00Z",
  });
  assert.equal(
    prepended,
    `[12/09/2026 · Staff · re: 2026-1001] Staff reviewed photos\n${trailingLegacy}`
  );
});

test("parseDatedScreeningNotes splits flattened single-line dated entries as well as newline-delimited logs", () => {
  const flattened =
    "[12/08/2026 · Staff · re: 2026-1102] Revised plat [10/15/2026 · Staff · re: 2026-1001] Bungalow";
  const parsed = parseDatedScreeningNotes(flattened);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].date, "12/08/2026");
  assert.equal(parsed[0].body, "Revised plat");
  assert.equal(parsed[1].date, "10/15/2026");
  assert.equal(parsed[1].body, "Bungalow");
});

test("formatFoldedDecisionSummaryLine distinguishes Saved, Moved, Altered, and No Longer Threatened Tier 3 outcomes", () => {
  const cases = [
    ["saved", /Closed \/ Saved \(Tier 3\)/],
    ["moved", /Closed \/ Moved \(Tier 3\)/],
    ["altered", /Closed \/ Altered \(Tier 3\)/],
    ["no_longer_threatened", /No Longer Threatened \(Tier 3\)/],
  ];
  for (const [outcome, expectedPattern] of cases) {
    assert.match(
      formatFoldedDecisionSummaryLine({
        parcel: { advocacy_status: "closed", outcome, significance_level: "high" },
        review: { tier: "3", tierConfirmed: true },
        decidedAt: "2026-12-08T18:00:00Z",
      }),
      expectedPattern
    );
  }
});

test("Repeat-parcel Waiting for Docs hold ignores prior-cycle PDFs and honors authoritative cloud clear", () => {
  const heldNewCycle = createWaitingForDocsState({
    hasPlatPdf: false,
    hasNoticePdf: false,
    nowIso: "2026-12-08T18:00:00Z",
    heldCycleKey: "2026-12-10",
    heldAppNo: "2026-2001",
  });
  assert.equal(
    shouldAutoClearWaitingForDocs({
      waitingState: heldNewCycle,
      hasPlatPdf: true,
      hasNoticePdf: false,
      currentCycleKey: "2026-11-12",
      currentAppNo: "2026-1500",
    }),
    false,
    "Prior cycle PDF must not auto-clear a newer cycle Waiting for Docs hold"
  );
  assert.equal(
    shouldAutoClearWaitingForDocs({
      waitingState: heldNewCycle,
      hasPlatPdf: true,
      hasNoticePdf: false,
      currentCycleKey: "2026-12-10",
      currentAppNo: "2026-2001",
    }),
    true
  );
  assert.equal(
    isItemWaitingForDocs({
      parcel: { waiting_state_json: "" },
      review: { waitingState: JSON.stringify(heldNewCycle) },
      hasAuthoritativeCloud: true,
    }),
    false,
    "Authoritative cloud-cleared waiting_state_json must not be resurrected by stale local review.waitingState"
  );
});

test("createPostActionPinState returns a losslessly JSON-serializable cloned snapshot", () => {
  const pinWithWatch = createPostActionPinState({
    occKey: "2026-12-10::2026-2001",
    parcelId: "0420010000001",
    actionLabel: "Confirmed Act",
    previousWatchPropertySnapshot: { id: "wp-100", tier: "2", trackerStatus: "Monitoring" },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(pinWithWatch)), pinWithWatch);
});

test("buildRoleScopedUndoPatch restores threat_stage and Staff-only fields for Staff while omitting them for Screeners", () => {
  const staffUndo = buildRoleScopedUndoPatch({
    role: "staff",
    parcelId: "0420010000001",
    previousParcel: { threat_stage: 4, watch_property_id: "wl-77" },
    previousDecision: { atlas_writeback_summary: "Published 1924" },
  });
  assert.equal(staffUndo.atlas_writeback_summary, "Published 1924");
  assert.equal(staffUndo.threat_stage, 4);
  assert.equal(staffUndo.watch_property_id, "wl-77");

  const screenerUndo = buildRoleScopedUndoPatch({
    role: "screener",
    parcelId: "0420010000001",
    previousParcel: { threat_stage: 4, watch_property_id: "wl-77" },
    previousDecision: { atlas_writeback_summary: "Published 1924" },
  });
  assert.equal("threat_stage" in screenerUndo, false);
  assert.equal("watch_property_id" in screenerUndo, false);
  assert.equal("atlas_writeback_summary" in screenerUndo, false);
});

test("buildRoleScopedUndoPatch falls back past blank Decisions cells to Parcels and restores prior latest_app_no/latest_cycle_key", () => {
  const undoPatch = buildRoleScopedUndoPatch({
    role: "staff",
    parcelId: "0123456789012",
    previousParcel: {
      parcel_id: "0123456789012",
      review_status: "assessed",
      significance_level: "high",
      building_summary: "1924 brick bungalow",
      threat_categories: "building_threatened",
      designation_note: "Internal landmark lead",
      no_historic_impact: true,
    },
    previousDecision: {
      decision_id: "DEC:0123456789012",
      latest_app_no: "2026-0900",
      latest_cycle_key: "2026-09-15",
      review_status: "",
      significance_level: "",
      building_summary: "",
      threat_categories: "",
      designation_note: "",
      no_historic_impact: "",
    },
    // Intentionally pass legacy excess keys to verify Undo restores prior decision IDs instead.
    appNo: "2026-1201",
    cycleKey: "2026-12-10",
  });
  assert.equal(undoPatch.review_status, "assessed");
  assert.equal(undoPatch.significance_level, "high");
  assert.equal(undoPatch.building_summary, "1924 brick bungalow");
  assert.equal(undoPatch.threat_categories, "building_threatened");
  assert.equal(undoPatch.designation_note, "Internal landmark lead");
  assert.equal(undoPatch.no_historic_impact, true);
  assert.equal(undoPatch.latest_app_no, "2026-0900");
  assert.equal(undoPatch.latest_cycle_key, "2026-09-15");

  const firstTimeUndo = buildRoleScopedUndoPatch({
    role: "staff",
    parcelId: "0123456789012",
    previousParcel: null,
    previousDecision: null,
    // Intentionally pass legacy excess keys to ensure first-time Undo clears latest_* instead.
    appNo: "2026-1201",
    cycleKey: "2026-12-10",
  });
  assert.equal(firstTimeUndo.latest_app_no, "");
  assert.equal(firstTimeUndo.latest_cycle_key, "");
});

test("formatNoteForCommit preserves and stamps new lines appended beneath legacy | Sources: tails", () => {
  const existing = "[10/01/2026 · Staff] Original note | Sources: HCAD";
  const committed = formatNoteForCommit({
    rawNotes: `${existing}\nConfirming Act for new plat`,
    existingNotes: existing,
    actorRole: "staff",
    appNo: "2026-1201",
    dateIso: "2026-12-09T18:00:00Z",
  });
  assert.equal(
    committed,
    "[12/09/2026 · Staff · re: 2026-1201] Confirming Act for new plat\n[10/01/2026 · Staff] Original note"
  );
});

test("stripTrailingNoteMetadata preserves v12 single-line flattened dated entries and multi-line history after Sources/Follow-up", () => {
  const v12Flattened =
    "[12/01/2026 · Staff · re: 2026-0900] Needs Watchlist | Sources: HCAD [11/15/2026 · Screener · re: 2026-0800] Historic facade intact";
  const cleanedV12 = stripTrailingNoteMetadata(v12Flattened);
  const parsedV12 = parseDatedScreeningNotes(cleanedV12);
  assert.equal(parsedV12.length, 2);
  assert.equal(parsedV12[0].date, "12/01/2026");
  assert.equal(parsedV12[0].body, "Needs Watchlist");
  assert.equal(parsedV12[1].date, "11/15/2026");
  assert.equal(parsedV12[1].body, "Historic facade intact");

  const multiCycleRaw = [
    "[12/08/2026 · Staff · re: 2026-1811] Reviewed corner store | Sources: https://a.example | Follow-up: check 12/17",
    "[10/15/2026 · Screener · re: 2026-1001] Earlier historical note",
    "Continuation line belonging to 10/15 entry",
    "[09/01/2026 · Staff · re: 2026-0900] Original baseline note",
  ].join("\n");
  const stripped = stripTrailingNoteMetadata(multiCycleRaw);
  assert.ok(stripped.includes("[12/08/2026 · Staff · re: 2026-1811] Reviewed corner store"));
  assert.ok(stripped.includes("[10/15/2026 · Screener · re: 2026-1001] Earlier historical note"));
  assert.ok(stripped.includes("Continuation line belonging to 10/15 entry"));
  assert.ok(stripped.includes("[09/01/2026 · Staff · re: 2026-0900] Original baseline note"));
  assert.equal(stripped.includes("Follow-up:"), false);

  const committed = formatNoteForCommit({
    rawNotes: multiCycleRaw,
    actorRole: "staff",
    appNo: "2026-1811",
    dateIso: "2026-12-09T18:00:00Z",
  });
  assert.equal(committed, stripped);
});

test("buildStaffConfirmRecommendationPatch preserves lost_before_review on Watchlist significance-only Screener recommendations", () => {
  const patch = buildStaffConfirmRecommendationPatch({
    parcel: {
      advocacy_status: "closed",
      outcome: "lost_before_review",
      significance_level: "moderate",
      recommended_significance: "high",
      recommended_outcome: "",
    },
    isWatchlist: true,
  });
  assert.equal(patch.outcome, "lost_before_review");
  assert.equal(patch.significance_level, "high");
  assert.equal(patch.legacyTier, "4");
});

test("isConfirmedRecordOrClosedFoldable never folds Staff-confirmed Act/Watch parcels with stale legacy Tier 3/4 reviews", () => {
  assert.equal(
    isConfirmedRecordOrClosedFoldable({
      parcel: { advocacy_status: "active_advocacy", attention_override: "act", significance_level: "high" },
      review: { tier: "3", tierConfirmed: true },
    }),
    false
  );
  assert.equal(
    isConfirmedRecordOrClosedFoldable({
      parcel: { advocacy_status: "monitoring", attention_override: "watch", significance_level: "moderate" },
      review: { tier: "4", tierConfirmed: true },
    }),
    false
  );
});

test("isAgendaDecisionConfirmed and createPostActionPinState previousSiblingParcelUndos handle multi-cycle pin state", () => {
  assert.equal(
    isAgendaDecisionConfirmed({
      parcel: { advocacy_status: "active_advocacy" },
      review: { tier: "", tierConfirmed: false },
    }),
    false
  );
  assert.equal(
    isAgendaDecisionConfirmed({
      parcel: { advocacy_status: "active_advocacy" },
      review: { tier: "1" },
    }),
    true
  );
  const pinWithSiblingParcels = createPostActionPinState({
    occKey: "2026-12-10::2026-2001",
    parcelId: "0420010000001",
    actionLabel: "Confirmed Act",
    previousSiblingParcelUndos: [
      {
        parcelId: "UNPARCELED:APP_2026-2001",
        previousParcelSnapshot: { parcel_id: "UNPARCELED:APP_2026-2001", review_status: "not_reviewed" },
        previousDecisionSnapshot: null,
        roleScopedUndoPatch: { parcel_id: "UNPARCELED:APP_2026-2001", review_status: "not_reviewed" },
      },
    ],
  });
  assert.equal(pinWithSiblingParcels.previousSiblingParcelUndos.length, 1);
  assert.deepEqual(cloneSnapshot(pinWithSiblingParcels), pinWithSiblingParcels);
});

test("resolveNextWatchlistTrackerStatus & resolveWatchlistLifecycleTransition cover Lost, Saved, tombstones, Tier 4 archive, and reactivation", () => {
  assert.equal(
    resolveNextWatchlistTrackerStatus({ currentStatus: "Monitoring", nextTier: "4", outcome: "lost" }),
    "Lost"
  );
  assert.equal(
    resolveNextWatchlistTrackerStatus({ currentStatus: "Lost", nextTier: "4", outcome: "lost" }),
    "Lost"
  );
  assert.equal(
    resolveNextWatchlistTrackerStatus({
      currentStatus: "Active / High Priority",
      nextTier: "4",
      outcome: "lost_before_review",
    }),
    "Lost"
  );
  assert.equal(
    resolveNextWatchlistTrackerStatus({ currentStatus: "Saved", nextTier: "3", outcome: "saved" }),
    "Saved"
  );
  assert.equal(
    resolveNextWatchlistTrackerStatus({ currentStatus: "Monitoring", nextTier: "4", outcome: "not_relevant" }),
    "Archived (Tier 4)"
  );
  assert.equal(
    resolveNextWatchlistTrackerStatus({ currentStatus: "Archived (Tier 3)", nextTier: "4", outcome: "not_relevant" }),
    "Archived (Tier 4)"
  );
  for (const inactive of [
    "Archived (Tier 4)",
    "Archived (Tier 3)",
    "Removed from Watchlist",
    "Removed (Tier 3)",
    "Removed (Tier 4)",
    "Lost",
    "Saved",
    "",
  ]) {
    assert.equal(
      resolveNextWatchlistTrackerStatus({ currentStatus: inactive, nextTier: "1" }),
      "Active / High Priority",
      `Tier 1 reactivation failed for inactive status '${inactive}'`
    );
    assert.equal(
      resolveNextWatchlistTrackerStatus({ currentStatus: inactive, nextTier: "2" }),
      "Monitoring",
      `Tier 2 reactivation failed for inactive status '${inactive}'`
    );
    assert.equal(
      resolveNextWatchlistTrackerStatus({ currentStatus: inactive, nextTier: "3" }),
      "Monitoring",
      `Tier 3 reactivation failed for inactive status '${inactive}'`
    );
  }
  assert.equal(
    resolveNextWatchlistTrackerStatus({ currentStatus: "Active / High Priority", nextTier: "3" }),
    "Monitoring"
  );
  assert.equal(
    resolveNextWatchlistTrackerStatus({ currentStatus: "For Sale", nextTier: "1" }),
    "For Sale"
  );
  assert.equal(
    resolveNextWatchlistTrackerStatus({ currentStatus: "Dormant / Medium Priority", nextTier: "2" }),
    "Dormant / Medium Priority"
  );

  // Cohesive lifecycle transitions (trackerStatus + archivedAt + removedFromWatchlist)
  const archivedTransition = resolveWatchlistLifecycleTransition({
    currentStatus: "Monitoring",
    currentArchivedAt: "",
    currentRemovedFromWatchlist: false,
    nextTier: "4",
    outcome: "not_relevant",
    nowIso: "2026-12-09T09:00:00Z",
  });
  assert.deepEqual(archivedTransition, {
    trackerStatus: "Archived (Tier 4)",
    archivedAt: "2026-12-09T09:00:00Z",
    removedFromWatchlist: false,
  });

  const keepArchivedTs = resolveWatchlistLifecycleTransition({
    currentStatus: "Archived (Tier 4)",
    currentArchivedAt: "2026-11-01T12:00:00Z",
    currentRemovedFromWatchlist: false,
    nextTier: "4",
    outcome: "not_relevant",
    nowIso: "2026-12-09T09:00:00Z",
  });
  assert.equal(keepArchivedTs.archivedAt, "2026-11-01T12:00:00Z");

  const reactivatedFromTombstone = resolveWatchlistLifecycleTransition({
    currentStatus: "Removed from Watchlist",
    currentArchivedAt: "2026-11-01T12:00:00Z",
    currentRemovedFromWatchlist: true,
    nextTier: "1",
    outcome: "",
    nowIso: "2026-12-09T09:00:00Z",
  });
  assert.deepEqual(reactivatedFromTombstone, {
    trackerStatus: "Active / High Priority",
    archivedAt: "",
    removedFromWatchlist: false,
  });

  const closedSavedTransition = resolveWatchlistLifecycleTransition({
    currentStatus: "Saved",
    currentArchivedAt: "",
    currentRemovedFromWatchlist: false,
    nextTier: "3",
    outcome: "saved",
    nowIso: "2026-12-09T09:00:00Z",
  });
  assert.deepEqual(closedSavedTransition, {
    trackerStatus: "Saved",
    archivedAt: "",
    removedFromWatchlist: false,
  });

  // Tombstone transitioning to Lost, Saved, or Archived (Tier 4) must clear removedFromWatchlist;
  // blank/tombstone no-op must preserve currentRemovedFromWatchlist
  for (const [label, params, expectedStatus] of [
    ["tombstone->Lost", { nextTier: "4", outcome: "lost" }, "Lost"],
    ["tombstone->Saved", { nextTier: "3", outcome: "saved" }, "Saved"],
    ["tombstone->Archived(Tier 4)", { nextTier: "4", outcome: "not_relevant" }, "Archived (Tier 4)"],
  ]) {
    const tr = resolveWatchlistLifecycleTransition({
      currentStatus: "Removed from Watchlist",
      currentArchivedAt: "   ",
      currentRemovedFromWatchlist: true,
      nowIso: "2026-12-09T09:00:00Z",
      ...params,
    });
    assert.equal(tr.trackerStatus, expectedStatus, `Unexpected status for ${label}`);
    assert.equal(tr.removedFromWatchlist, false, `removedFromWatchlist must clear on ${label}`);
  }
  const blankTombstoneNoop = resolveWatchlistLifecycleTransition({
    currentStatus: "",
    currentArchivedAt: "2026-10-01T00:00:00Z",
    currentRemovedFromWatchlist: true,
    nextTier: "",
    outcome: "",
    nowIso: "2026-12-09T09:00:00Z",
  });
  assert.deepEqual(blankTombstoneNoop, {
    trackerStatus: "",
    archivedAt: "2026-10-01T00:00:00Z",
    removedFromWatchlist: true,
  });

  const nonBlankTombstoneNoop = resolveWatchlistLifecycleTransition({
    currentStatus: "Removed from Watchlist",
    currentArchivedAt: "2026-10-01T00:00:00Z",
    currentRemovedFromWatchlist: true,
    nextTier: "",
    outcome: "",
    nowIso: "2026-12-09T09:00:00Z",
  });
  assert.deepEqual(nonBlankTombstoneNoop, {
    trackerStatus: "Removed from Watchlist",
    archivedAt: "2026-10-01T00:00:00Z",
    removedFromWatchlist: true,
  });
});

test("resolveWatchlistEditFormCoupling and resolveWatchlistEditFormSaveLifecycle keep Lost/Saved/Active transitions consistent", () => {
  // Selecting Lost forces Tier 4, and saving Tier 4 + Lost preserves Lost with empty archivedAt
  assert.deepEqual(
    resolveWatchlistEditFormCoupling({ changedField: "status", tier: "2", status: "Lost" }),
    { tier: "4", status: "Lost" }
  );
  assert.deepEqual(
    resolveWatchlistEditFormSaveLifecycle({
      chosenTier: "4",
      chosenStatus: "Lost",
      previousStatus: "Monitoring",
      previousArchivedAt: "",
      previousRemovedFromWatchlist: false,
      nowIso: "2026-12-09T09:30:00Z",
    }),
    {
      tier: "4",
      trackerStatus: "Lost",
      tierConfirmed: false,
      archivedAt: "",
      removedFromWatchlist: false,
    }
  );

  // Switching Tier to 4 on a dossier with existingOutcome='saved' must NOT leak 'Saved' onto Tier 4
  assert.deepEqual(
    resolveWatchlistEditFormCoupling({
      changedField: "tier",
      tier: "4",
      status: "Monitoring",
      existingOutcome: "saved",
    }),
    { tier: "4", status: "Archived (Tier 4)" }
  );

  // Switching Tier to 3 while status is an explicit non-Saved status must NOT overwrite with Saved
  assert.deepEqual(
    resolveWatchlistEditFormCoupling({
      changedField: "tier",
      tier: "3",
      status: "Monitoring",
      existingOutcome: "saved",
    }),
    { tier: "3", status: "Monitoring" }
  );

  // Selecting Saved forces Tier 3, and Save preserves Saved
  assert.deepEqual(
    resolveWatchlistEditFormCoupling({ changedField: "status", tier: "4", status: "Saved" }),
    { tier: "3", status: "Saved" }
  );
  assert.equal(
    resolveWatchlistEditFormSaveLifecycle({
      chosenTier: "3",
      chosenStatus: "Saved",
      previousStatus: "Monitoring",
      nowIso: "2026-12-09T09:30:00Z",
    }).trackerStatus,
    "Saved"
  );

  // Selecting Active / High Priority while on Tier 3 or Tier 4 promotes to Tier 1 so Save does not downgrade
  assert.deepEqual(
    resolveWatchlistEditFormCoupling({
      changedField: "status",
      tier: "3",
      status: "Active / High Priority",
    }),
    { tier: "1", status: "Active / High Priority" }
  );
  assert.deepEqual(
    resolveWatchlistEditFormCoupling({
      changedField: "status",
      tier: "4",
      status: "Active / High Priority",
    }),
    { tier: "1", status: "Active / High Priority" }
  );

  // Metadata-only save on an unchanged Tier 2 + Saved dossier preserves Saved cleanly
  assert.equal(
    resolveWatchlistEditFormSaveLifecycle({
      chosenTier: "2",
      chosenStatus: "Saved",
      previousTier: "2",
      previousStatus: "Saved",
      nowIso: "2026-12-09T09:30:00Z",
    }).trackerStatus,
    "Saved"
  );

  // Tier 3 + Archived (Tier 3) stays Archived (Tier 3) on Save with tierConfirmed=false
  const archT3 = resolveWatchlistEditFormSaveLifecycle({
    chosenTier: "3",
    chosenStatus: "Archived (Tier 3)",
    previousStatus: "Monitoring",
    nowIso: "2026-12-09T09:30:00Z",
  });
  assert.deepEqual(archT3, {
    tier: "3",
    trackerStatus: "Archived (Tier 3)",
    tierConfirmed: false,
    archivedAt: "2026-12-09T09:30:00Z",
    removedFromWatchlist: false,
  });
});

test("resolveNextHearingDateCst enforces Agenda/Watchlist precedence, skips whitespace/non-ISO, and normalizes CST dates", () => {
  assert.equal(
    resolveNextHearingDateCst({
      platItem: { hearingDateIso: "2026-12-17", pcDateIso: "2026-12-24" },
      watchProp: { hearingDateIso: "2026-12-30", pcMeetingDate: "2027-01-07" },
    }),
    "2026-12-17"
  );
  assert.equal(
    resolveNextHearingDateCst({
      platItem: { hearingDateIso: "   ", pcDateIso: "2026-12-24" },
      watchProp: { hearingDateIso: "2026-12-30" },
    }),
    "2026-12-24"
  );
  assert.equal(
    resolveNextHearingDateCst({
      platItem: { hearingDateIso: "TBD", pcDateIso: "12/24/2026" },
    }),
    "2026-12-24"
  );
  assert.equal(
    resolveNextHearingDateCst({
      watchProp: { hearingDateIso: "2026-12-17T03:00:00Z", pcMeetingDate: "2026-12-24" },
    }),
    "2026-12-16"
  );
  assert.equal(resolveNextHearingDateCst({ watchProp: { pcMeetingDate: "2026-12-24" } }), "2026-12-24");
  assert.equal(resolveNextHearingDateCst({ platItem: { hearingDateIso: "   ", pcDateIso: "invalid" } }), "");
});

test("mapUnifiedDecisionToParcelFields and buildStaffConfirmRecommendationPatch preserve Watch during urgent hearings even when threatStage is 0", () => {
  const watchUrgent = mapUnifiedDecisionToParcelFields({
    decision: "watch",
    significance: "moderate",
    protectionLevel: "none",
    threatStage: 0,
    asOfDateCst: "2026-12-09",
    nextHearingDateCst: "2026-12-17",
  });
  assert.equal(watchUrgent.review_status, "assessed");
  assert.equal(watchUrgent.advocacy_status, "monitoring");
  assert.equal(watchUrgent.attention_override, "watch");

  const watchNonUrgent = mapUnifiedDecisionToParcelFields({
    decision: "watch",
    significance: "moderate",
    protectionLevel: "none",
    threatStage: 0,
    asOfDateCst: "2026-12-09",
    nextHearingDateCst: "2027-02-15",
  });
  assert.equal(watchNonUrgent.attention_override, "");

  const actUrgentStage0 = mapUnifiedDecisionToParcelFields({
    decision: "act",
    significance: "high",
    protectionLevel: "none",
    threatStage: 0,
    asOfDateCst: "2026-12-09",
    nextHearingDateCst: "2026-12-17",
  });
  assert.equal(actUrgentStage0.attention_override, "act");

  const confirmWatchRec = buildStaffConfirmRecommendationPatch({
    parcel: {
      recommended_outcome: "watch",
      recommended_significance: "moderate",
      protection_level: "none",
      threat_stage: 0,
    },
    asOfDateCst: "2026-12-09",
    nextHearingDateCst: "2026-12-17",
  });
  assert.equal(confirmWatchRec.advocacy_status, "monitoring");
  assert.equal(confirmWatchRec.attention_override, "watch");
});
