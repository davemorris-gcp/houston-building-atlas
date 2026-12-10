import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  buildOptimisticDismissedParcelDecision,
  buildScreenerSuggestionFingerprint,
  classifyDismissConflictResponse,
  computeStaffScreenerActionState,
  deriveMonitoringUiCapabilities,
  deriveScreenerSendState,
  formatPlatHeadlineAddress,
  resolveAgendaFormSnapshot,
  resolvePreservedSelectionAcrossViewMode,
  resolveScreenerAttributionLabel,
} from "../../app/js/platCardFlowHelpers.js";
import {
  createMonitoringPullCoordinator,
  createParcelSyncCoordinator,
} from "../../app/js/monitoringAuthClient.js";
import {
  renderParcelSignificanceCardHtml,
  renderSourceConflictWritebackCardHtml,
  renderStaffOnlyStrategyCardHtml,
  resolveEffectiveParcelAssessment,
} from "../../app/js/monitoringWorkbenchUi.js";
import {
  renderCompactSpatialThumbnailHtml,
  renderSpatialContextThumbnailHtml,
} from "../../app/js/spatialContextThumbnails.js";
import {
  createPhase1AppsScriptHarness,
  loadPhase1AppsScriptExports,
  verifyPhase1AppsScriptSource,
} from "./_phase1_apps_script_harness.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..");

function getButtonOpenTag(html, id) {
  const match = String(html || "").match(new RegExp(`<button\\b[^>]*\\bid="${id}"[^>]*>`));
  assert.ok(match, `Expected button #${id} in rendered HTML`);
  return match[0];
}

function makeSampleAssessment(parcelOverrides = {}, decisionOverrides = {}, reviewOverrides = {}) {
  const parcel = {
    parcel_id: "0621100000014",
    hcad_num: "0621100000014",
    primary_address: "1127 KEY ST",
    year_built: 1925,
    review_status: "not_reviewed",
    recommended_outcome: "",
    recommended_significance: "",
    significance_level: "",
    significance_basis: "",
    contributing_status: "outside",
    integrity: "",
    protection_level: "none",
    threat_stage: 3,
    advocacy_status: "monitoring",
    outcome: "",
    attention_level: "watch",
    attention_override: "",
    threat_categories: "",
    no_historic_impact: false,
    building_summary: "",
    designation_note: "",
    updated_by: "",
    updated_at: "2026-12-09T12:00:00Z",
    ...parcelOverrides,
  };
  const decision = {
    decision_id: "DEC:0621100000014",
    parcel_id: "0621100000014",
    screening_notes: "",
    story_check_json: "",
    history_json: "[]",
    decided_by: "",
    decided_at: "2026-12-09T12:00:00Z",
    ...decisionOverrides,
  };
  return resolveEffectiveParcelAssessment({
    platItem: {
      app: "2026-2001",
      _occKey: "2026-12-17::2026-2001",
      _cycleKey: "2026-12-17",
      name: "NORTH NORHILL",
      hcad: "0621100000014",
      atlas: { primaryAddress: "1127 KEY ST", yearBuilt: 1925, lat: 29.7945, lng: -95.3672 },
    },
    review: { tier: "", tierConfirmed: false, why: "", ...reviewOverrides },
    parcelsById: { [parcel.parcel_id]: parcel },
    decisionsByParcelId: { [parcel.parcel_id]: decision },
  });
}

test("UT-1 (F6): formatPlatHeadlineAddress sorts house numbers numerically, deduplicates, uses ASCII 'to', and handles multi-street/empty inputs", () => {
  // Empty and malformed inputs never throw
  assert.deepEqual(formatPlatHeadlineAddress(""), {
    headline: "",
    totalCount: 0,
    overflowCount: 0,
    allAddresses: [],
  });
  assert.deepEqual(formatPlatHeadlineAddress(null), {
    headline: "",
    totalCount: 0,
    overflowCount: 0,
    allAddresses: [],
  });

  // <= 3 addresses render inline with deduplication
  const threeRes = formatPlatHeadlineAddress("800 Main St; 900 Main St; 800 MAIN ST; 1000 Main St");
  assert.equal(threeRes.totalCount, 3);
  assert.equal(threeRes.overflowCount, 0);
  assert.equal(threeRes.headline, "800 Main St; 900 Main St; 1000 Main St");

  // > 3 single-street numeric addresses sort NUMERICALLY (800 before 1000, never 1000 to 900)
  const numericSortRes = formatPlatHeadlineAddress(
    "1000 Main St; 800 Main St; 950 Main St; 1200 Main St"
  );
  assert.equal(numericSortRes.headline, "800 to 1200 Main St (4 lots)");
  assert.equal(numericSortRes.totalCount, 4);
  assert.equal(numericSortRes.overflowCount, 3);
  assert.equal(/[\u2013\u2014]/.test(numericSortRes.headline), false);

  // 60-lot single-street plat
  const sixtyLots = Array.from({ length: 60 }, (_, idx) => `${8802 + idx * 2} Forest Hollow St`);
  const sixtyRes = formatPlatHeadlineAddress(sixtyLots.join("; "));
  assert.equal(sixtyRes.headline, "8802 to 8920 Forest Hollow St (60 lots)");
  assert.equal(sixtyRes.allAddresses.length, 60);

  // > 3 multi-street or intersection addresses use +N more addresses fallback
  const multiStreetRes = formatPlatHeadlineAddress(
    "100 Westheimer Rd; 200 Montrose Blvd; Main St & Elgin St; 400 Bagby St"
  );
  assert.equal(multiStreetRes.headline, "100 Westheimer Rd (+3 more addresses)");
  assert.equal(multiStreetRes.totalCount, 4);
  assert.equal(multiStreetRes.overflowCount, 3);
});

test("UT-2 (F3): resolvePreservedSelectionAcrossViewMode tracks property across single/merged/unmerged, picks latest cycle, and falls back safely", () => {
  const mergedList = [
    {
      _occKey: "2026-12-17::2026-1001",
      _cycleKey: "2026-12-17",
      app: "2026-1001",
      _consolidatedApps: ["2026-0901", "2026-1001"],
      hcad: "0621100000014",
    },
    {
      _occKey: "2026-12-17::2026-1002",
      _cycleKey: "2026-12-17",
      app: "2026-1002",
      parcelId: "CAMPUS:test_historic_school",
      hcad: "0112233445566",
    },
  ];
  const unmergedList = [
    {
      _occKey: "2026-12-03::2026-0901",
      _cycleKey: "2026-12-03",
      app: "2026-0901",
      hcad: "0621100000014",
    },
    {
      _occKey: "2026-12-17::2026-1001",
      _cycleKey: "2026-12-17",
      app: "2026-1001",
      hcad: "0621100000014",
    },
  ];

  // single (older deferral app) -> merged matches via _consolidatedApps
  assert.equal(
    resolvePreservedSelectionAcrossViewMode({
      prevSelection: { occKey: "2026-12-03::2026-0901", app: "2026-0901" },
      visibleItems: mergedList,
    }),
    "2026-12-17::2026-1001"
  );

  // merged -> unmerged deterministically selects the LATEST cycleKey when multiple rows match
  assert.equal(
    resolvePreservedSelectionAcrossViewMode({
      prevSelection: {
        occKey: "2026-12-17::MERGED-OLD",
        allApps: ["2026-0901", "2026-1001"],
      },
      visibleItems: unmergedList,
    }),
    "2026-12-17::2026-1001"
  );

  // Matches canonical CAMPUS: parcelId and normalized 13-digit HCAD
  assert.equal(
    resolvePreservedSelectionAcrossViewMode({
      prevSelection: { occKey: "2026-11-19::2026-0888", parcelId: "CAMPUS:test_historic_school" },
      visibleItems: mergedList,
    }),
    "2026-12-17::2026-1002"
  );
  assert.equal(
    resolvePreservedSelectionAcrossViewMode({
      prevSelection: { occKey: "2026-11-19::2026-0777", hcad: "621100000014" },
      visibleItems: mergedList,
    }),
    "2026-12-17::2026-1001"
  );

  // Absent from target cycle falls back to row 1; empty list returns null
  assert.equal(
    resolvePreservedSelectionAcrossViewMode({
      prevSelection: { occKey: "2026-11-01::2026-9999", app: "2026-9999" },
      visibleItems: mergedList,
    }),
    "2026-12-17::2026-1001"
  );
  assert.equal(
    resolvePreservedSelectionAcrossViewMode({
      prevSelection: { occKey: "2026-12-17::2026-1001" },
      visibleItems: [],
    }),
    null
  );
});

test("UT-3 (F10): buildScreenerSuggestionFingerprint tracks all Screener fields (including storyCheck/sources/followup) and deriveScreenerSendState transitions deterministically", () => {
  const baseFields = {
    decision: "act",
    significance: "high",
    basis: ["architecture"],
    integrity: "high",
    threatCategories: ["building_threatened"],
    noHistoricImpact: false,
    storyCheck: { sanborn: { checked: false, note: "" } },
    buildingSummary: "1925 bungalow",
    screeningNotes: "Intact porch",
    sources: "Sanborn 1924",
    followup: "Check permit",
  };
  const baseFp = buildScreenerSuggestionFingerprint(baseFields);

  // Every single Screener-editable field produces a distinct fingerprint
  const mutations = [
    { decision: "watch" },
    { significance: "moderate" },
    { basis: ["architecture", "community"] },
    { integrity: "moderate" },
    { threatCategories: ["lot_split"] },
    { noHistoricImpact: true },
    { storyCheck: { sanborn: { checked: true, note: "" } } },
    { storyCheck: { sanborn: { checked: false, note: "Verified on Sheet 312" } } },
    { buildingSummary: "1925 brick bungalow" },
    { screeningNotes: "Intact porch and wood windows" },
    { sources: "Sanborn 1924 + City Directory 1926" },
    { followup: "Contact neighborhood association" },
  ];
  for (const mut of mutations) {
    const mutatedFp = buildScreenerSuggestionFingerprint({ ...baseFields, ...mut });
    assert.notEqual(
      mutatedFp,
      baseFp,
      `Fingerprint must change when mutating ${Object.keys(mut).join(",")}`
    );
  }

  // Idle without recommendation choice -> disabled
  const idleNoChoice = deriveScreenerSendState({
    submissionState: null,
    currentFingerprint: baseFp,
    hasRecommendationChoice: false,
  });
  assert.equal(idleNoChoice.status, "idle");
  assert.equal(idleNoChoice.disabled, true);

  // Sending -> disabled "Sending..."
  const sending = deriveScreenerSendState({
    submissionState: { status: "sending", submittedFingerprint: "" },
    currentFingerprint: baseFp,
    hasRecommendationChoice: true,
  });
  assert.equal(sending.status, "sending");
  assert.equal(sending.disabled, true);
  assert.equal(sending.label, "Sending...");

  // Sent and clean -> disabled muted-green "✓ Suggestion Sent"
  const sentClean = deriveScreenerSendState({
    submissionState: { status: "sent", submittedFingerprint: baseFp },
    currentFingerprint: baseFp,
    hasRecommendationChoice: true,
  });
  assert.equal(sentClean.status, "sent");
  assert.equal(sentClean.disabled, true);
  assert.equal(sentClean.label, "✓ Suggestion Sent");

  // Edit storyCheck -> re-enabled "Update Suggestion"
  const storyEditedFp = buildScreenerSuggestionFingerprint({
    ...baseFields,
    storyCheck: { sanborn: { checked: true, note: "1924 footprint confirmed" } },
  });
  const dirtyState = deriveScreenerSendState({
    submissionState: { status: "sent", submittedFingerprint: baseFp },
    currentFingerprint: storyEditedFp,
    hasRecommendationChoice: true,
  });
  assert.equal(dirtyState.status, "dirty");
  assert.equal(dirtyState.disabled, false);
  assert.equal(dirtyState.label, "Update Suggestion");

  // Error -> enabled retry label + explicit error message
  const errState = deriveScreenerSendState({
    submissionState: { status: "error", submittedFingerprint: "", errorMessage: "HTTP 500" },
    currentFingerprint: baseFp,
    hasRecommendationChoice: true,
  });
  assert.equal(errState.status, "error");
  assert.equal(errState.disabled, false);
  assert.equal(errState.label, "Retry Send Suggestion");
  assert.equal(errState.errorMessage, "HTTP 500");
});

test("UT-4 (F12 & F13): Staff Screener-review mutual exclusion across unadjusted/adjusted/reverted/Watchlist states and history-backed Screener attribution", () => {
  const historyJson = JSON.stringify({
    entries: [
      {
        at: "2026-12-09T10:00:00Z",
        role: "screener",
        by: "volunteer.alpha",
        recommended_outcome: "act",
        recommended_significance: "high",
      },
      {
        at: "2026-12-09T10:05:00Z",
        role: "staff",
        by: "Preservation Staff",
        action: "metadata_edit",
      },
    ],
  });
  const assess = makeSampleAssessment(
    {
      review_status: "screener_recommended",
      recommended_outcome: "act",
      recommended_significance: "high",
      updated_by: "Preservation Staff", // Deliberately overwritten by later Staff edit
    },
    {
      history_json: historyJson,
      screening_notes: "Original 1925 windows intact",
    }
  );

  // History-backed attribution preserves original Screener label despite updated_by overwrite
  assert.equal(
    resolveScreenerAttributionLabel({ parcel: assess.parcel, decision: assess.decision }),
    "volunteer.alpha"
  );

  // Unadjusted Agenda render: Approve enabled, Dismiss enabled, bottom Confirm disabled with guidance,
  // Watchlist CTA enabled as "+ Approve & Add to Watchlist", and zero #adjustScreenerRecBtn
  const htmlUnadjusted = renderParcelSignificanceCardHtml({
    assessment: assess,
    role: "staff",
    contextMode: "agenda",
    agenda: {
      platItem: { _occKey: "2026-12-17::2026-2001", app: "2026-2001" },
      review: { tier: "", tierConfirmed: false },
    },
  });
  assert.equal(htmlUnadjusted.includes("adjustScreenerRecBtn"), false);
  assert.match(htmlUnadjusted, /\(volunteer\.alpha\)/);
  assert.match(htmlUnadjusted, /id="approveScreenerSigBtn"[^>]*>✓ Approve Suggestion<\/button>/);
  assert.equal(/\bdisabled\b/.test(getButtonOpenTag(htmlUnadjusted, "approveScreenerSigBtn")), false);
  assert.match(htmlUnadjusted, /id="dismissScreenerRecBtn"/);
  assert.equal(/\bdisabled\b/.test(getButtonOpenTag(htmlUnadjusted, "confirmUnifiedDecisionBtn")), true);
  assert.match(htmlUnadjusted, /Click Approve Suggestion above, or change any option here to adjust\./);
  assert.match(htmlUnadjusted, /id="confirmAddWatchlistBtn"[^>]*>\s*\+ Approve &amp; Add to Watchlist\s*<\/button>/);

  // Regression guard: when cloud parcel.threat_categories is empty on a pre-1976 plat that
  // auto-suggests building_threatened, Staff has NOT edited anything so Approve MUST stay enabled!
  const htmlAutoThreatUnadjusted = renderParcelSignificanceCardHtml({
    assessment: assess,
    role: "staff",
    contextMode: "agenda",
    agenda: {
      platItem: {
        _occKey: "2026-12-17::2026-2001",
        app: "2026-2001",
        _c: { flags: ["pre1976"] },
        atlas: { earliestYearBuilt: 1925 },
      },
      review: { tier: "", tierConfirmed: false },
    },
  });
  assert.match(
    htmlAutoThreatUnadjusted,
    /data-threat-cat-toggle="building_threatened"[^>]*aria-pressed="true"/,
    "Auto-suggested building_threatened pill must render active on classified pre1976 plat"
  );
  assert.equal(
    /\bdisabled\b/.test(getButtonOpenTag(htmlAutoThreatUnadjusted, "approveScreenerSigBtn")),
    false,
    "Auto-suggested threats on unedited parcel must not falsely disable #approveScreenerSigBtn"
  );
  assert.equal(/\bdisabled\b/.test(getButtonOpenTag(htmlAutoThreatUnadjusted, "confirmUnifiedDecisionBtn")), true);

  // Adjusted Agenda render (Staff changes decision to watch OR edits basis/integrity):
  // Approve becomes disabled, bottom Confirm enables as "✓ Save Adjusted Decision"
  const htmlAdjusted = renderParcelSignificanceCardHtml({
    assessment: assess,
    role: "staff",
    contextMode: "agenda",
    agenda: {
      platItem: { _occKey: "2026-12-17::2026-2001", app: "2026-2001" },
      review: { tier: "", tierConfirmed: false },
      draftState: { decision: "watch" },
    },
  });
  assert.equal(/\bdisabled\b/.test(getButtonOpenTag(htmlAdjusted, "approveScreenerSigBtn")), true);
  assert.equal(/\bdisabled\b/.test(getButtonOpenTag(htmlAdjusted, "confirmUnifiedDecisionBtn")), false);
  assert.match(htmlAdjusted, /id="confirmUnifiedDecisionBtn"[^>]*>\s*✓ Save Adjusted Decision\s*<\/button>/);
  assert.match(htmlAdjusted, /id="confirmAddWatchlistBtn"[^>]*>\s*\+ Save Adjusted &amp; Add to Watchlist\s*<\/button>/);

  // Basis/integrity draft adjustment also toggles isAdjusted
  const basisState = computeStaffScreenerActionState({
    parcel: assess.parcel,
    decision: assess.decision,
    draft: { basis: ["architecture"] },
    contextMode: "agenda",
    hasPendingRec: true,
    activeDecisionVal: "act",
    activeSigVal: "high",
    activeBasis: ["architecture"],
  });
  assert.equal(basisState.isAdjusted, true);
  assert.equal(basisState.canApproveAsIs, false);
  assert.equal(basisState.confirmDisabled, false);

  // Watchlist mode with BOTH recommended_outcome and recommended_significance MUST keep #approveScreenerSigBtn enabled
  const wlFullHtml = renderParcelSignificanceCardHtml({
    assessment: assess,
    role: "staff",
    contextMode: "watchlist",
  });
  assert.match(wlFullHtml, /id="approveScreenerSigBtn"/);
  assert.equal(
    /\bdisabled\b/.test(getButtonOpenTag(wlFullHtml, "approveScreenerSigBtn")),
    false,
    "Watchlist mode has no Agenda bottom Save Adjusted Decision bar; Approve must stay enabled"
  );
  assert.match(wlFullHtml, /id="dismissScreenerRecBtn"/);

  // Partial significance-only recommendation renders cleanly in Watchlist mode with Approve + Dismiss
  const sigOnlyAssess = makeSampleAssessment({
    review_status: "screener_recommended",
    recommended_outcome: "",
    recommended_significance: "high",
  });
  const wlHtml = renderParcelSignificanceCardHtml({
    assessment: sigOnlyAssess,
    role: "staff",
    contextMode: "watchlist",
  });
  assert.equal(/\bdisabled\b/.test(getButtonOpenTag(wlHtml, "approveScreenerSigBtn")), false);
  assert.match(wlHtml, /id="dismissScreenerRecBtn"/);
  assert.equal(wlHtml.includes("confirmUnifiedDecisionBtn"), false);
});

test("UT-5 (F5): Anonymous capability descriptor and read-only card builders emit zero mutating controls or editable inputs", () => {
  const pubCaps = deriveMonitoringUiCapabilities(null);
  assert.equal(pubCaps.isSignedIn, false);
  assert.equal(pubCaps.role, "public");
  assert.equal(pubCaps.canMutateWorkspace, false);
  assert.equal(pubCaps.canPersistLocalState, false);
  assert.equal(pubCaps.canMarkActivityRead, false);
  assert.equal(pubCaps.canEditParcelCorrections, false);
  assert.equal(pubCaps.canManageWatchlist, false);
  assert.equal(pubCaps.canUseLocalImportExport, false);
  assert.equal(pubCaps.canUseModeration, false);
  assert.equal(pubCaps.canShowReviewerInput, false);
  assert.equal(pubCaps.canShowSyncRefresh, false);

  const scrCaps = deriveMonitoringUiCapabilities({ authorized: true, role: "screener" });
  assert.equal(scrCaps.isScreener, true);
  assert.equal(scrCaps.canMutateWorkspace, true);
  assert.equal(scrCaps.canEditParcelCorrections, true);
  assert.equal(scrCaps.canManageWatchlist, false);
  assert.equal(scrCaps.canUseModeration, false);

  const staffCaps = deriveMonitoringUiCapabilities({ authorized: true, role: "staff" });
  assert.equal(staffCaps.isStaff, true);
  assert.equal(staffCaps.canManageWatchlist, true);
  assert.equal(staffCaps.canEditParcelCorrections, true);

  // Anonymous Source Conflict card with NO actionable conflict returns ""
  const emptyConflictHtml = renderSourceConflictWritebackCardHtml({
    role: "public",
    conflictReport: { hasActionableConflicts: false, actionableFields: [] },
  });
  assert.equal(emptyConflictHtml, "");

  // Anonymous Source Conflict card WITH actionable conflict renders read-only summary with ZERO form controls
  const roConflictHtml = renderSourceConflictWritebackCardHtml({
    role: "public",
    conflictReport: {
      hasActionableConflicts: true,
      actionableFields: [
        {
          fieldKey: "year_built",
          label: "Year Built",
          values: [
            { source: "HCAD", value: "1940" },
            { source: "Plat", value: "1925" },
          ],
        },
      ],
    },
  });
  assert.match(roConflictHtml, /data-readonly-conflict="1"/);
  assert.equal(/<(input|textarea|select|button)\b/i.test(roConflictHtml), false);

  // Anonymous Parcel Significance card and Staff-Only vault emit zero mutating/private controls
  const assess = makeSampleAssessment({ review_status: "not_reviewed" });
  const pubCardHtml = renderParcelSignificanceCardHtml({
    assessment: assess,
    role: "public",
    contextMode: "agenda",
    agenda: { platItem: { _occKey: "2026-12-17::2026-2001", app: "2026-2001" } },
  });
  assert.equal(pubCardHtml.includes("confirmUnifiedDecisionBtn"), false);
  assert.equal(pubCardHtml.includes("sendScreenerSuggestionBtn"), false);
  assert.equal(pubCardHtml.includes("approveScreenerSigBtn"), false);
  assert.equal(
    renderStaffOnlyStrategyCardHtml({
      parcelId: "0621100000014",
      strategyRecord: { strategy_notes: "Confidential strategy" },
      role: "public",
    }),
    ""
  );
});

test("UT-6 (F9): Collapse card toggle renders strictly on expanded foldable Record/Closed cards without unconfirmed material changes", () => {
  const closedAssess = makeSampleAssessment({
    review_status: "assessed",
    significance_level: "not_significant",
    advocacy_status: "closed",
    outcome: "not_relevant",
    attention_level: "record",
  });
  const baseAgenda = {
    platItem: { _occKey: "2026-12-17::2026-2001", app: "2026-2001" },
    review: { tier: "4", tierConfirmed: true },
  };

  // Folded state: shows Expand, omits Collapse
  const foldedHtml = renderParcelSignificanceCardHtml({
    assessment: closedAssess,
    role: "staff",
    contextMode: "agenda",
    agenda: { ...baseAgenda, isFoldedExpanded: false },
  });
  assert.match(foldedHtml, /id="expandFoldedCardBtn"/);
  assert.equal(foldedHtml.includes("collapseFoldedCardBtn"), false);

  // Expanded foldable state: shows Collapse card
  const expandedHtml = renderParcelSignificanceCardHtml({
    assessment: closedAssess,
    role: "staff",
    contextMode: "agenda",
    agenda: { ...baseAgenda, isFoldedExpanded: true },
  });
  assert.match(expandedHtml, /id="collapseFoldedCardBtn"/);

  // Unconfirmed material change suppresses foldability and Collapse button
  const matChangeHtml = renderParcelSignificanceCardHtml({
    assessment: closedAssess,
    role: "staff",
    contextMode: "agenda",
    materialChanges: ["Variance added"],
    agenda: {
      platItem: { _occKey: "2026-12-17::2026-2001", app: "2026-2001" },
      review: { tier: "4", tierConfirmed: false },
      isFoldedExpanded: true,
    },
  });
  assert.equal(matChangeHtml.includes("collapseFoldedCardBtn"), false);

  // Act/Watch card omits Collapse button
  const actAssess = makeSampleAssessment({
    review_status: "assessed",
    significance_level: "high",
    advocacy_status: "active_advocacy",
    attention_level: "act",
  });
  const actHtml = renderParcelSignificanceCardHtml({
    assessment: actAssess,
    role: "staff",
    contextMode: "agenda",
    agenda: {
      platItem: { _occKey: "2026-12-17::2026-2001", app: "2026-2001" },
      review: { tier: "1", tierConfirmed: true },
      isFoldedExpanded: true,
    },
  });
  assert.equal(actHtml.includes("collapseFoldedCardBtn"), false);
});

test("UT-7 (F8): Collapsible card builders emit standardized rotating chevron and Show/Hide toggle chrome", () => {
  const assess = makeSampleAssessment({ review_status: "not_reviewed" });
  const cardHtml = renderParcelSignificanceCardHtml({
    assessment: assess,
    role: "staff",
    contextMode: "agenda",
    agenda: { platItem: { _occKey: "2026-12-17::2026-2001", app: "2026-2001" }, review: {} },
  });
  assert.match(cardHtml, /class="drawer-chev"/);
  assert.match(cardHtml, /class="drawer-toggle-pill"/);

  const corrHtml = renderSourceConflictWritebackCardHtml({
    role: "staff",
    contextMode: "agenda",
    conflictReport: { hasActionableConflicts: false, actionableFields: [] },
  });
  assert.match(corrHtml, /class="drawer-chev"/);
  assert.match(corrHtml, /class="drawer-toggle-pill"/);

  const staffHtml = renderStaffOnlyStrategyCardHtml({
    parcelId: "0621100000014",
    strategyRecord: {},
    role: "staff",
  });
  assert.match(staffHtml, /class="drawer-chev"/);
  assert.match(staffHtml, /class="drawer-toggle-pill"/);
});

test("UT-8 (F7): renderCompactSpatialThumbnailHtml is non-interactive, CLS-safe, lazy-loaded, and returns '' for invalid Houston coords", () => {
  const compact = renderCompactSpatialThumbnailHtml({
    lat: 29.7945,
    lng: -95.3672,
    width: 56,
    height: 42,
    tone: "critical",
  });
  assert.match(compact, /data-spatial-thumb-compact="1"/);
  assert.match(compact, /width="56"/);
  assert.match(compact, /height="42"/);
  assert.match(compact, /loading="lazy"/);
  assert.match(compact, /decoding="async"/);
  assert.equal(compact.includes("<button"), false, "Compact thumbnail must never contain nested <button>");
  assert.equal(compact.includes("data-spatial-pip-toggle"), false, "Compact thumbnail must omit PiP popover");
  assert.equal(compact.includes("236"), false, "Compact thumbnail must omit 236px popover SVG");

  // Missing or out-of-bounds coords fall back cleanly to ""
  assert.equal(renderCompactSpatialThumbnailHtml({ lat: NaN, lng: -95.36 }), "");
  assert.equal(renderCompactSpatialThumbnailHtml({ lat: 40.7128, lng: -74.006 }), "");

  // Interactive detail thumbnail retains 610-Loop PiP toggle and explicit width/height on <img>
  const full = renderSpatialContextThumbnailHtml({
    lat: 29.7945,
    lng: -95.3672,
    width: 156,
    height: 98,
  });
  assert.match(full, /data-spatial-pip-toggle="1"/);
  assert.match(full, /width="156"/);
  assert.match(full, /height="98"/);
});

test("UT-9 (F0-B & F13): Apps Script v14 enforces fail-closed _Monitoring_Roles.active, multi-format Area Name resolution, native checkbox booleans, and email local-part display_label", () => {
  verifyPhase1AppsScriptSource();
  const h = createPhase1AppsScriptHarness();
  const exp = loadPhase1AppsScriptExports();

  // Fail-closed active helper
  assert.equal(exp.isRoleRowExplicitlyActive_(true), true);
  assert.equal(exp.isRoleRowExplicitlyActive_("true"), true);
  assert.equal(exp.isRoleRowExplicitlyActive_("TRUE"), true);
  assert.equal(exp.isRoleRowExplicitlyActive_("1"), true);
  assert.equal(exp.isRoleRowExplicitlyActive_("yes"), true);
  assert.equal(exp.isRoleRowExplicitlyActive_(""), false, "Blank active cell must fail closed");
  assert.equal(exp.isRoleRowExplicitlyActive_(null), false);
  assert.equal(exp.isRoleRowExplicitlyActive_(false), false);
  assert.equal(exp.isRoleRowExplicitlyActive_("false"), false);

  // Checkbox-aware formatCellForHeader_ preserves native booleans for 'active'
  assert.strictEqual(exp.formatCellForHeader_("active", true), true);
  assert.strictEqual(exp.formatCellForHeader_("active", "true"), true);
  assert.strictEqual(exp.formatCellForHeader_("active", false), false);
  assert.strictEqual(exp.formatCellForHeader_("active", "false"), false);

  // Display label local-part fallback + dash sanitization
  assert.equal(
    exp.resolveActorDisplayLabel_("", "volunteer.alpha@houston-building-atlas.local", "screener"),
    "volunteer.alpha"
  );
  assert.equal(
    exp.resolveActorDisplayLabel_("Area Screener", "volunteer.alpha@houston-building-atlas.local", "screener"),
    "Area Screener"
  );
  assert.equal(exp.resolveActorDisplayLabel_("", "", "staff"), "Preservation Staff");

  // Multi-format area token resolution + fail-closed UNRESOLVED sentinel
  const areaIdx = exp.buildAreaLookupIndex_([
    { area_id: "area:priority:fifth_ward", name: "Fifth Ward" },
    { area_id: "area:priority:third_ward", name: "Third Ward" },
    { area_id: "area:priority:independence_heights", name: "Independence Heights" },
    { area_id: "area:priority:acres_homes", name: "Acres Homes" },
  ]);
  const multiRes = exp.resolveAssignedAreaTokens_(
    "Fifth Ward, AREA:third_ward; area:priority:independence_heights | Acres Home",
    areaIdx
  );
  assert.deepEqual(multiRes.areaIds, [
    "area:priority:fifth_ward",
    "area:priority:third_ward",
    "area:priority:independence_heights",
    "area:priority:acres_homes",
  ]);
  assert.deepEqual(multiRes.unresolvedTokens, []);

  // Unrecognized non-empty token NEVER collapses to [] (all-areas escalation)
  const badRes = exp.resolveAssignedAreaTokens_("Typo Neighborhood Name", areaIdx);
  assert.deepEqual(badRes.areaIds, ["UNRESOLVED:Typo Neighborhood Name"]);
  assert.deepEqual(badRes.unresolvedTokens, ["Typo Neighborhood Name"]);

  // End-to-end verify_admin tests against live _Monitoring_Roles rows
  const rolesSheet = h.coreWb.getSheetByName("_Monitoring_Roles");
  const curRows = rolesSheet.getDataRange().getValues();
  curRows.push(
    ["screener.blanklabel@houston-building-atlas.local", "screener", "Fifth Ward, Acres Home", "", true, "2026-12-09T00:00:00Z"],
    ["blankactive@houston-building-atlas.local", "screener", "Fifth Ward", "Blank Active", "", "2026-12-09T00:00:00Z"],
    ["badarea@houston-building-atlas.local", "screener", "Nonexistent Ward", "Bad Area", true, "2026-12-09T00:00:00Z"]
  );
  rolesSheet.getRange(1, 1, curRows.length, curRows[0].length).setValues(curRows);

  const okScreener = h.callPost({
    action: "verify_admin",
    admin_email: "screener.blanklabel@houston-building-atlas.local",
    admin_passkey: "screener-passkey-phase1",
  });
  assert.equal(okScreener.ok, true);
  assert.equal(okScreener.authorized, true);
  assert.equal(okScreener.version, "14");
  assert.equal(okScreener.displayLabel, "screener.blanklabel");
  assert.deepEqual(okScreener.assignedAreas, [
    "area:priority:fifth_ward",
    "area:priority:acres_homes",
  ]);

  // Blank active cell fails closed
  const deniedBlank = h.callPost({
    action: "verify_admin",
    admin_email: "blankactive@houston-building-atlas.local",
    admin_passkey: "screener-passkey-phase1",
  });
  assert.equal(deniedBlank.authorized, false);

  // Unrecognized area token stays fail-closed (non-empty UNRESOLVED sentinel)
  const scopedBad = h.callPost({
    action: "verify_admin",
    admin_email: "badarea@houston-building-atlas.local",
    admin_passkey: "screener-passkey-phase1",
  });
  assert.equal(scopedBad.authorized, true);
  assert.deepEqual(scopedBad.assignedAreas, ["UNRESOLVED:Nonexistent Ward"]);
});

test("UT-10 (F12): Apps Script v14 Staff-only dismiss_screener_suggestion enforces RBAC, preserves confirmed review_status, checks concurrency, and supports Undo", () => {
  const h = createPhase1AppsScriptHarness();
  const staffCreds = { admin_email: "staff@preservation.example.org", admin_passkey: "staff-passkey-phase1" };
  const screenerCreds = { admin_email: "screener@preservation.example.org", admin_passkey: "screener-passkey-phase1" };
  const pipelineCreds = { pipeline_token: "pipeline-secret-token-phase1" };

  // Seed unconfirmed parcel with Screener recommendation
  const scrWrite = h.callPost({
    action: "upsert_parcel_decision",
    ...screenerCreds,
    parcel_id: "0621100000014",
    patch: {
      hcad_num: "0621100000014",
      primary_address: "1127 KEY ST",
      review_status: "screener_recommended",
      recommended_outcome: "act",
      recommended_significance: "high",
      screening_notes: "Screener verified 1925 bungalow",
    },
  });
  assert.equal(scrWrite.ok, true);

  // RBAC: Screener, pipeline, and anonymous callers are rejected
  for (const creds of [screenerCreds, pipelineCreds, {}]) {
    const denied = h.callPost({
      action: "dismiss_screener_suggestion",
      ...creds,
      parcel_id: "0621100000014",
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.authorized, false);
  }

  // Concurrency conflict detection
  const conflictRes = h.callPost({
    action: "dismiss_screener_suggestion",
    ...staffCreds,
    parcel_id: "0621100000014",
    expected_updated_at: "1999-01-01T00:00:00Z",
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.conflict, true);

  // Valid Staff dismissal on UNCONFIRMED parcel -> review_status becomes 'not_reviewed', notes preserved
  const disUnconf = h.callPost({
    action: "dismiss_screener_suggestion",
    ...staffCreds,
    parcel_id: "0621100000014",
    expected_updated_at: scrWrite.decision.decided_at,
  });
  assert.equal(disUnconf.ok, true);
  assert.equal(disUnconf.parcel.recommended_outcome, "");
  assert.equal(disUnconf.parcel.recommended_significance, "");
  assert.equal(disUnconf.parcel.review_status, "not_reviewed");
  assert.equal(disUnconf.decision.screening_notes, "Screener verified 1925 bungalow");
  assert.deepEqual(disUnconf.previousRecommendation, {
    recommended_outcome: "act",
    recommended_significance: "high",
    review_status: "screener_recommended",
  });
  const parsedHistAfterDismiss = JSON.parse(disUnconf.decision.history_json);
  const histAfterDismiss = Array.isArray(parsedHistAfterDismiss)
    ? parsedHistAfterDismiss
    : parsedHistAfterDismiss.entries;
  assert.equal(histAfterDismiss[histAfterDismiss.length - 1].action, "dismiss_screener_suggestion");
  // Also prove history-backed attribution still resolves the original Screener from Apps Script's { entries } format!
  assert.equal(
    resolveScreenerAttributionLabel({ parcel: disUnconf.parcel, decision: disUnconf.decision }),
    "Screener"
  );

  // Confirmed parcel (Staff previously confirmed significance_level: 'high') + new Screener suggestion:
  // Dismissing MUST preserve review_status === 'assessed' (never downgrade to 'not_reviewed')!
  const staffConf = h.callPost({
    action: "upsert_parcel_decision",
    ...staffCreds,
    parcel_id: "0621100000015",
    patch: {
      hcad_num: "0621100000015",
      primary_address: "1129 KEY ST",
      review_status: "assessed",
      significance_level: "high",
      advocacy_status: "active_advocacy",
    },
  });
  assert.equal(staffConf.ok, true);
  const newScrRec = h.callPost({
    action: "upsert_parcel_decision",
    ...screenerCreds,
    parcel_id: "0621100000015",
    patch: {
      review_status: "screener_recommended",
      recommended_outcome: "watch",
      recommended_significance: "moderate",
    },
  });
  assert.equal(newScrRec.ok, true);
  const disConfirmed = h.callPost({
    action: "dismiss_screener_suggestion",
    ...staffCreds,
    parcel_id: "0621100000015",
    expected_updated_at: newScrRec.decision.decided_at,
  });
  assert.equal(disConfirmed.ok, true);
  assert.equal(disConfirmed.parcel.recommended_outcome, "");
  assert.equal(disConfirmed.parcel.recommended_significance, "");
  assert.equal(
    disConfirmed.parcel.review_status,
    "assessed",
    "Dismissing a Screener suggestion on a Staff-confirmed parcel must preserve review_status='assessed'"
  );
  assert.equal(disConfirmed.parcel.significance_level, "high");

  // Also test attention_override alone counts as Staff confirmation
  const attnOverrideStaff = h.callPost({
    action: "upsert_parcel_decision",
    ...staffCreds,
    parcel_id: "0621100000016",
    patch: {
      hcad_num: "0621100000016",
      review_status: "assessed",
      attention_override: "act",
    },
  });
  assert.equal(attnOverrideStaff.ok, true);
  const scrOnAttn = h.callPost({
    action: "upsert_parcel_decision",
    ...screenerCreds,
    parcel_id: "0621100000016",
    patch: {
      review_status: "screener_recommended",
      recommended_outcome: "record",
    },
  });
  assert.equal(scrOnAttn.ok, true);
  const disAttn = h.callPost({
    action: "dismiss_screener_suggestion",
    ...staffCreds,
    parcel_id: "0621100000016",
  });
  assert.equal(disAttn.ok, true);
  assert.equal(disAttn.parcel.review_status, "assessed");
});

test("UT-11 (F0-B & REG-5): Apps Script v14 Staff-only format_human_sheets is two-phase, header-keyed, idempotent, preserves formulas, and sidebar escapes XSS", () => {
  const h = createPhase1AppsScriptHarness();
  const staffCreds = { admin_email: "staff@preservation.example.org", admin_passkey: "staff-passkey-phase1" };
  const screenerCreds = { admin_email: "screener@preservation.example.org", admin_passkey: "screener-passkey-phase1" };
  const pipelineCreds = { pipeline_token: "pipeline-secret-token-phase1" };

  // Seed human & machine tabs (intentionally start human tabs hidden and columns reordered on _Monitoring_Roles)
  h.coreWb._createSheet("Admin_Hub_&_Quick_Filter", [["Admin Hub"]], true);
  h.coreWb._createSheet(
    "Areas",
    [
      ["area_id", "name", "area_type", "priority_status", "assigned_screeners"],
      ["area:priority:fifth_ward", "Fifth Ward", "neighborhood", "priority", ""],
    ],
    true
  );
  // Seed machine tabs visible initially to prove Phase 1 reveals human tabs BEFORE Phase 2 hides machine tabs
  h.coreWb._createSheet("Parcels", [["parcel_id"]], false);
  h.coreWb._createSheet("Plat_&_Watchlist_Sync", [["key"]], false);
  h.coreWb._createSheet("_Staff_User_State", [["email"]], false);
  h.coreWb._createSheet("1927_Cutoff_Triage", [["hcad"]], true);

  // RBAC: non-Staff callers rejected
  for (const creds of [screenerCreds, pipelineCreds, {}]) {
    const denied = h.callPost({ action: "format_human_sheets", ...creds });
    assert.equal(denied.ok, false);
    assert.equal(denied.authorized, false);
  }

  // Staff invocation #1
  const res1 = h.callPost({ action: "format_human_sheets", ...staffCreds });
  assert.equal(res1.ok, true);
  assert.equal(res1.version, "14");
  assert.equal(h.coreWb.getSheetByName("Admin_Hub_&_Quick_Filter").isSheetHidden(), false);
  assert.equal(h.coreWb.getSheetByName("_Monitoring_Roles").isSheetHidden(), false);
  assert.equal(h.coreWb.getSheetByName("Areas").isSheetHidden(), false);
  assert.equal(h.coreWb.getSheetByName("1927_Cutoff_Triage").isSheetHidden(), false);
  assert.equal(h.coreWb.getSheetByName("Parcels").isSheetHidden(), true);
  assert.equal(h.coreWb.getSheetByName("Plat_&_Watchlist_Sync").isSheetHidden(), true);
  assert.equal(h.coreWb.getSheetByName("_Staff_User_State").isSheetHidden(), true);
  assert.equal(h.coreWb.getSheetByName("Approved_Edits").isSheetHidden(), true);
  assert.equal(h.coreWb.getSheetByName("Instructions_&_Apps_Script").isSheetHidden(), true);

  // Pending_Submissions ARRAYFORMULAs in S1:V1 remain completely intact
  const pendingSh = h.coreWb.getSheetByName("Pending_Submissions");
  assert.equal(pendingSh.getRange(1, 19).getFormula(), "=ARRAYFORMULA(S_TRIAGE_FORMULA)");
  assert.equal(pendingSh.getRange(1, 20).getFormula(), "=ARRAYFORMULA(T_MAP_FORMULA)");

  // _Monitoring_Roles legacy 'true'/'false' strings coerced to native booleans and checkbox validation starts at row 2
  const rolesSh = h.coreWb.getSheetByName("_Monitoring_Roles");
  assert.strictEqual(rolesSh.getRange(2, 5).getValue(), true);
  assert.strictEqual(rolesSh.getRange(4, 5).getValue(), false);
  const checkboxVal = rolesSh._validations.find((v) => v.rule.type === "checkbox");
  assert.ok(checkboxVal, "Expected native checkbox validation on _Monitoring_Roles.active");
  assert.equal(checkboxVal.r1, 2, "Validation must start at Row 2 (never Row 1 header)");
  assert.equal(rolesSh.getConditionalFormatRules().length, 4);

  // Staff invocation #2 proves strict idempotency (conditional format rule count does not double)
  const res2 = h.callPost({ action: "format_human_sheets", ...staffCreds });
  assert.equal(res2.ok, true);
  assert.equal(rolesSh.getConditionalFormatRules().length, 4);
  assert.equal(h.coreWb.getSheetByName("Areas").getConditionalFormatRules().length, 3);

  // Sidebar HTML builder escapes XSS payloads in email and area names
  const sidebarHtml = loadPhase1AppsScriptExports().buildAssignedAreasSidebarHtml_({
    rowNum: 3,
    userEmail: 'user<script>alert(1)</script>@example.org',
    areas: [{ area_id: "area:priority:fifth_ward", name: 'Fifth "Ward" <img src=x>', priority_status: "priority" }],
    selectedAreaIds: ["area:priority:fifth_ward"],
  });
  assert.equal(sidebarHtml.includes("<script>alert(1)</script>"), false);
  assert.match(sidebarHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(sidebarHtml, /Fifth &quot;Ward&quot; &lt;img src=x&gt;/);
});

test("TST-1 & UT-12: Pure ES helper modules import cleanly in bare Node with zero DOM globals", () => {
  const probeScript = [
    'import * as flow from "./app/js/platCardFlowHelpers.js";',
    'import * as ui from "./app/js/monitoringWorkbenchUi.js";',
    'import * as thumb from "./app/js/spatialContextThumbnails.js";',
    'if (typeof globalThis.window !== "undefined" || typeof globalThis.document !== "undefined") throw new Error("DOM global leaked");',
    'if (typeof flow.formatPlatHeadlineAddress !== "function") throw new Error("Missing formatPlatHeadlineAddress");',
    'if (typeof flow.resolvePreservedSelectionAcrossViewMode !== "function") throw new Error("Missing resolvePreservedSelectionAcrossViewMode");',
    'if (typeof flow.deriveMonitoringUiCapabilities !== "function") throw new Error("Missing deriveMonitoringUiCapabilities");',
    'if (typeof flow.buildScreenerSuggestionFingerprint !== "function") throw new Error("Missing buildScreenerSuggestionFingerprint");',
    'if (typeof flow.deriveScreenerSendState !== "function") throw new Error("Missing deriveScreenerSendState");',
    'if (typeof flow.computeStaffScreenerActionState !== "function") throw new Error("Missing computeStaffScreenerActionState");',
    'if (typeof thumb.renderCompactSpatialThumbnailHtml !== "function") throw new Error("Missing renderCompactSpatialThumbnailHtml");',
    'if (typeof ui.renderParcelSignificanceCardHtml !== "function") throw new Error("Missing renderParcelSignificanceCardHtml");',
    'console.log("BARE_NODE_OK");',
  ].join("\n");
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", probeScript], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  }).trim();
  assert.equal(out, "BARE_NODE_OK");
});

test("UT-13: parcelSyncCoordinator serializes immediate writes, returns real patchPayload on cancel, and aborts queued immediate calls on clearAll", async () => {
  let scheduledFn = null;
  let releaseInFlight;
  const inFlightGate = new Promise((r) => {
    releaseInFlight = r;
  });
  const callOrder = [];
  const coord = createParcelSyncCoordinator({
    debounceMs: 650,
    scheduleTimer: (fn) => {
      scheduledFn = fn;
      return 1;
    },
    cancelTimer: () => {
      scheduledFn = null;
    },
    sendDecisionRpc: async ({ parcelId, expectedUpdatedAt }) => {
      callOrder.push(`debounced:start:${expectedUpdatedAt}`);
      await inFlightGate;
      callOrder.push("debounced:end");
      return {
        ok: true,
        decision: { parcel_id: parcelId, decided_at: "2026-12-09T12:00:02.000Z" },
      };
    },
  });
  coord.recordHydratedTimestamp("0621100000014", "2026-12-09T12:00:01.000Z", { fromCloud: true });

  coord.enqueue("0621100000014", { story_check_json: '{"sanborn":{"checked":true}}' }, "2026-12-09T12:00:01.000Z");
  const cancelled = coord.cancelPendingDebounce("0621100000014");
  assert.deepEqual(cancelled, { story_check_json: '{"sanborn":{"checked":true}}' });

  coord.enqueue("0621100000014", { story_check_json: '{"sanborn":{"checked":true}}' }, "2026-12-09T12:00:01.000Z");
  const debouncedPromise = scheduledFn();
  const immediatePromise = coord.runSerializedImmediate("0621100000014", async ({ commitServerTimestamp }) => {
    const tsBeforeImmediate = coord.getServerTimestamp("0621100000014");
    callOrder.push(`immediate:${tsBeforeImmediate}`);
    commitServerTimestamp("0621100000014", "2026-12-09T12:00:03.000Z");
    return { ok: true, tsBeforeImmediate };
  });
  releaseInFlight();
  await debouncedPromise;
  const immRes = await immediatePromise;
  assert.equal(immRes.tsBeforeImmediate, "2026-12-09T12:00:02.000Z");
  assert.equal(coord.getServerTimestamp("0621100000014"), "2026-12-09T12:00:03.000Z");
  assert.deepEqual(callOrder, [
    "debounced:start:2026-12-09T12:00:01.000Z",
    "debounced:end",
    "immediate:2026-12-09T12:00:02.000Z",
  ]);

  // Sign-out clearAll cancels both in-flight (post-await) and queued immediate RPCs and blocks stale commitServerTimestamp
  let releaseSecond;
  const secondGate = new Promise((r) => {
    releaseSecond = r;
  });
  let cancelledFnInvoked = false;
  let midAwaitWasCancelled = false;
  const holdPromise = coord.runSerializedImmediate(
    "0621100000099",
    async ({ commitServerTimestamp, isCancelled }) => {
      await secondGate;
      midAwaitWasCancelled = isCancelled();
      commitServerTimestamp("0621100000099", "2026-12-09T12:99:99.000Z");
      return { ok: true };
    }
  );
  const queuedAfterHold = coord.runSerializedImmediate("0621100000099", async () => {
    cancelledFnInvoked = true;
    return { ok: true };
  });
  coord.clearAll();
  releaseSecond();
  const holdOut = await holdPromise;
  const queuedOut = await queuedAfterHold;
  assert.equal(midAwaitWasCancelled, true);
  assert.equal(holdOut.cancelled, true);
  assert.equal(queuedOut.cancelled, true);
  assert.equal(cancelledFnInvoked, false);
  assert.equal(coord.getServerTimestamp("0621100000099"), "");

  // Fresh coordinator: aliasParcelIds serializes an immediate promoted-key write behind an in-flight sourceParcelId write
  const aliasCoord = createParcelSyncCoordinator({
    debounceMs: 650,
    setTimerFn: (fn) => {
      scheduledFn = fn;
      return 2;
    },
    clearTimerFn: () => {},
    sendFn: async () => ({ ok: true }),
  });
  const aliasOrder = [];
  let releaseSource;
  const sourceGate = new Promise((r) => {
    releaseSource = r;
  });
  const srcHold = aliasCoord.runSerializedImmediate("PLAT:2026-9999", async () => {
    aliasOrder.push("source-start");
    await sourceGate;
    aliasOrder.push("source-end");
    return { ok: true };
  });
  const targetPromoted = aliasCoord.runSerializedImmediate(
    "0621100000123",
    async () => {
      aliasOrder.push("target-start");
      return { ok: true };
    },
    { aliasParcelIds: ["PLAT:2026-9999"] }
  );
  await Promise.resolve();
  assert.deepEqual(aliasOrder, ["source-start"]);
  releaseSource();
  await Promise.all([srcHold, targetPromoted]);
  assert.deepEqual(aliasOrder, ["source-start", "source-end", "target-start"]);
});

test("UT-14: resolveAgendaFormSnapshot prioritizes pending Screener recommendation, unifies baselines, and canonicalizes empty storyCheck", () => {
  // Previously Staff-assessed parcel (high) receives a fresh Screener suggestion (watch + moderate):
  // Approve Suggestion must start ENABLED on initial load with zero Staff edits.
  const previouslyAssessed = makeSampleAssessment({
    review_status: "screener_recommended",
    significance_level: "high",
    advocacy_status: "active_advocacy",
    recommended_outcome: "watch",
    recommended_significance: "moderate",
    significance_basis: "architecture",
    integrity: "good",
  });
  const cardHtml = renderParcelSignificanceCardHtml({
    assessment: previouslyAssessed,
    role: "staff",
    contextMode: "agenda",
    agenda: { platItem: { _occKey: "2026-12-17::2026-2002", app: "2026-2002" }, review: {} },
  });
  assert.equal(
    /\bdisabled\b/.test(getButtonOpenTag(cardHtml, "approveScreenerSigBtn")),
    false,
    "Approve Suggestion must stay enabled on initial load when a previously-assessed parcel receives a new Screener suggestion"
  );

  // Legacy review.tierConfirmed fallback + review.why screeningNotes baseline must not falsely disable Approve
  const legacySigOnly = makeSampleAssessment(
    {
      review_status: "screener_recommended",
      recommended_outcome: "",
      recommended_significance: "high",
    },
    { screening_notes: "" },
    { tier: "2", tierConfirmed: true, why: "Pre-1940 craftsman" }
  );
  const legacyHtml = renderParcelSignificanceCardHtml({
    assessment: legacySigOnly,
    role: "staff",
    contextMode: "agenda",
    agenda: {
      platItem: { _occKey: "2026-12-17::2026-2003", app: "2026-2003" },
      review: { tier: "2", tierConfirmed: true, why: "Pre-1940 craftsman" },
      draftState: { screeningNotesDraft: "Pre-1940 craftsman" },
    },
  });
  assert.equal(
    /\bdisabled\b/.test(getButtonOpenTag(legacyHtml, "approveScreenerSigBtn")),
    false,
    "Legacy review.tierConfirmed + reverted review.why notes must keep Approve Suggestion enabled"
  );

  // Sparse persisted storyCheck ({}) and dense unchecked DOM storyCheck must fingerprint identically
  const fpSparse = buildScreenerSuggestionFingerprint({
    decision: "watch",
    significance: "moderate",
    storyCheck: {},
  });
  const fpDenseEmpty = buildScreenerSuggestionFingerprint({
    decision: "watch",
    significance: "moderate",
    storyCheck: {
      sanborn: { checked: false, note: "" },
      directories: { checked: false, note: "" },
      architect: { checked: false, note: "" },
      blockface: { checked: false, note: "" },
    },
  });
  assert.equal(fpDenseEmpty, fpSparse);

  // Story Check entry with checked:false + non-empty note canonicalizes identically to checked:true + same note,
  // while distinct string notes remain distinct in the fingerprint.
  const fpNoteUnchecked = buildScreenerSuggestionFingerprint({
    decision: "watch",
    significance: "moderate",
    storyCheck: { city_directories_1866_1926: { checked: false, note: "1926 grocer" } },
  });
  const fpNoteChecked = buildScreenerSuggestionFingerprint({
    decision: "watch",
    significance: "moderate",
    storyCheck: { city_directories_1866_1926: { checked: true, note: "1926 grocer" } },
  });
  const fpStrA = buildScreenerSuggestionFingerprint({
    decision: "watch",
    significance: "moderate",
    storyCheck: { sanborn: "Note A" },
  });
  const fpStrB = buildScreenerSuggestionFingerprint({
    decision: "watch",
    significance: "moderate",
    storyCheck: { sanborn: "Note B" },
  });
  assert.equal(fpNoteUnchecked, fpNoteChecked);
  assert.notEqual(fpStrA, fpStrB);

  const snapFromDraft = resolveAgendaFormSnapshot({
    assessment: previouslyAssessed,
    role: "screener",
    draft: { basis: ["architecture", "community"], integrity: "fair" },
  });
  assert.deepEqual(snapFromDraft.basis, ["architecture", "community"]);
  assert.equal(snapFromDraft.integrity, "fair");

  const snapFromDom = resolveAgendaFormSnapshot({
    assessment: previouslyAssessed,
    role: "staff",
    draft: { basis: ["architecture"] },
    domValues: { basis: ["context"], integrity: "altered" },
  });
  assert.deepEqual(snapFromDom.basis, ["context"]);
  assert.equal(snapFromDom.integrity, "altered");
});

test("UT-15: Apps Script applyHumanSheetUxFormatting_ surfaces showSheet errors, guards 1-row sheets, and coerces numeric 1/0 booleans", () => {
  const exp = loadPhase1AppsScriptExports();
  const brokenSheet = {
    isSheetHidden: () => true,
    showSheet: () => {
      throw new Error("Simulated showSheet permission denial");
    },
    setTabColor: () => {},
    getDataRange: () => ({ getValues: () => [["email", "role", "active"]] }),
    getMaxRows: () => 50,
  };
  const headerOnlySheet = {
    isSheetHidden: () => false,
    showSheet: () => {},
    setTabColor: () => {},
    setFrozenRows: () => {
      throw new Error("Must not freeze row 1 on a 1-row sheet");
    },
    getDataRange: () => ({ getValues: () => [["area_id", "name", "area_type"]] }),
    getMaxRows: () => 1,
    getRange: (r1) => {
      if (r1 >= 2) throw new Error("Must not request Row 2 on a 1-row sheet");
      return { setBackground: () => {}, setFontColor: () => {}, setFontWeight: () => {}, setNote: () => {} };
    },
  };
  let coercedWritten = null;
  const numericBoolRolesSheet = {
    isSheetHidden: () => false,
    showSheet: () => {},
    setTabColor: () => {},
    setFrozenRows: () => {},
    getDataRange: () => ({
      getValues: () => [
        ["email", "role", "active"],
        ["a@example.org", "staff", 1],
        ["b@example.org", "screener", 0],
      ],
    }),
    getMaxRows: () => 10,
    getRange: (r1, c1) => ({
      setBackground: () => {},
      setFontColor: () => {},
      setFontWeight: () => {},
      setNote: () => {},
      setValues: (vals) => {
        if (r1 === 2 && c1 === 3) coercedWritten = vals;
      },
      setDataValidation: () => {},
    }),
  };
  const fakeSs = {
    getSheetByName: (name) =>
      name === "_Monitoring_Roles" ? brokenSheet : name === "Areas" ? headerOnlySheet : null,
  };
  const fmtReport = exp.applyHumanSheetUxFormatting_(fakeSs, {});
  assert.equal(fmtReport.revealedTabs.includes("_Monitoring_Roles"), false);
  assert.equal(fmtReport.revealedTabs.includes("Areas"), true);
  assert.ok(
    fmtReport.warnings.some((w) => w.includes("_Monitoring_Roles showSheet") && w.includes("permission denial"))
  );
  assert.equal(
    fmtReport.warnings.some((w) => w.includes("Areas")),
    false,
    `1-row sheet must not fail on freezeRows or row-2 ranges, got warnings: ${JSON.stringify(fmtReport.warnings)}`
  );

  const fakeSsNum = {
    getSheetByName: (name) => (name === "_Monitoring_Roles" ? numericBoolRolesSheet : null),
  };
  const fakeDvEnv = {
    spreadsheetApp: {
      newDataValidation: () => ({
        requireCheckbox: () => ({ setAllowInvalid: () => ({ build: () => ({ type: "CHECKBOX" }) }) }),
        requireValueInList: () => ({ setAllowInvalid: () => ({ build: () => ({ type: "LIST" }) }) }),
      }),
    },
  };
  const numReport = exp.applyHumanSheetUxFormatting_(fakeSsNum, fakeDvEnv);
  assert.deepEqual(numReport.warnings, []);
  assert.deepEqual(coercedWritten, [[true], [false]]);
});

test("UT-16: Pending Screener suggestion card rendering, optimistic dismiss state, and conflict classification", async (t) => {
  const confirmedWithPendingRec = resolveEffectiveParcelAssessment({
    platItem: { app: "2026-1776", hcad: "0731320000507", name: "Sample Lot", atlas: { earliestYearBuilt: 1948 } },
    review: { tier: "3", tierConfirmed: true },
    parcelsById: new Map([
      [
        "0731320000507",
        {
          parcel_id: "0731320000507",
          review_status: "assessed",
          advocacy_status: "recording_only",
          significance_level: "not_significant",
          recommended_outcome: "closed_not_relevant",
          recommended_significance: "",
        },
      ],
    ]),
    decisionsByParcelId: new Map([
      [
        "0731320000507",
        {
          parcel_id: "0731320000507",
          review_status: "assessed",
          advocacy_status: "recording_only",
          significance_level: "not_significant",
          recommended_outcome: "closed_not_relevant",
          recommended_significance: "",
          decided_by: "Screener Sample",
        },
      ],
    ]),
  });

  await t.test("unfolds previously confirmed Record card and renders inline dismissError", () => {
    const pendingHtml = renderParcelSignificanceCardHtml({
      assessment: confirmedWithPendingRec,
      role: "staff",
      contextMode: "agenda",
      dismissError: "Simulated cloud dismiss retry error",
      agenda: {
        platItem: { app: "2026-1776", _occKey: "2026-12-03::2026-1776" },
        review: { tier: "3", tierConfirmed: true },
        isFoldedExpanded: true,
      },
    });
    assert.equal(pendingHtml.includes("expandFoldedCardBtn"), false);
    assert.equal(pendingHtml.includes("collapseFoldedCardBtn"), false);
    assert.match(pendingHtml, /Screener suggestion ready for Staff review/);
    assert.match(pendingHtml, /data-dismiss-error="1"[^>]*>Simulated cloud dismiss retry error</);
    assert.equal(pendingHtml.includes('style="flex-basis:100%'), false);
  });

  const optConfirmed = buildOptimisticDismissedParcelDecision({
    parcelId: "0731320000507",
    previousParcel: confirmedWithPendingRec.parcel,
    previousDecision: confirmedWithPendingRec.decision,
    nowIso: "2026-12-10T04:10:00Z",
  });

  await t.test("optimistic dismiss preserves assessed on confirmed parcels and resets unconfirmed parcels", () => {
    assert.equal(optConfirmed.hasStaffConfirmation, true);
    assert.equal(optConfirmed.nextReviewStatus, "assessed");
    assert.equal(optConfirmed.parcel.review_status, "assessed");
    assert.equal(optConfirmed.parcel.recommended_outcome, "");
    assert.equal(optConfirmed.decision.recommended_significance, "");

    const optUnconfirmed = buildOptimisticDismissedParcelDecision({
      parcelId: "0731320000999",
      previousParcel: {
        parcel_id: "0731320000999",
        review_status: "screener_recommended",
        recommended_outcome: "act",
        recommended_significance: "high",
        advocacy_status: "monitoring",
      },
      previousDecision: {
        parcel_id: "0731320000999",
        review_status: "screener_recommended",
        recommended_outcome: "act",
        recommended_significance: "high",
        advocacy_status: "monitoring",
        decided_at: "2026-12-10T04:00:00Z",
      },
      nowIso: "2026-12-10T04:10:00Z",
    });
    assert.equal(optUnconfirmed.hasStaffConfirmation, false);
    assert.equal(optUnconfirmed.nextReviewStatus, "not_reviewed");
  });

  await t.test("conflict classifier distinguishes idempotent dismiss, peer Staff edit, and safe retry", () => {
    const idempRes = classifyDismissConflictResponse({
      currentParcel: { ...optConfirmed.parcel, updated_at: "2026-12-10T04:05:00Z" },
      currentDecision: { ...optConfirmed.decision, decided_at: "2026-12-10T04:05:00Z" },
      expectedDismissedOutcome: optConfirmed.expectedDismissedOutcome,
      expectedDismissedSig: optConfirmed.expectedDismissedSig,
      expectedStaffFields: optConfirmed.expectedStaffFields,
      sentExpectedTs: "2026-12-10T04:00:00Z",
    });
    assert.deepEqual(idempRes, { action: "idempotent_dismissed", serverTs: "2026-12-10T04:05:00Z" });

    // Peer Staff Confirmation that clears recommendation while mutating Staff fields -> conflict
    const peerConfirmRes = classifyDismissConflictResponse({
      currentParcel: {
        parcel_id: "0731320000507",
        review_status: "assessed",
        significance_level: "high",
        advocacy_status: "active_advocacy",
        recommended_outcome: "",
        recommended_significance: "",
        updated_at: "2026-12-10T04:06:00Z",
      },
      currentDecision: {
        parcel_id: "0731320000507",
        review_status: "assessed",
        significance_level: "high",
        advocacy_status: "active_advocacy",
        recommended_outcome: "",
        recommended_significance: "",
        decided_at: "2026-12-10T04:06:00Z",
      },
      expectedDismissedOutcome: optConfirmed.expectedDismissedOutcome,
      expectedDismissedSig: optConfirmed.expectedDismissedSig,
      expectedStaffFields: optConfirmed.expectedStaffFields,
      sentExpectedTs: "2026-12-10T04:00:00Z",
    });
    assert.deepEqual(peerConfirmRes, { action: "conflict", serverTs: "" });

    // Peer Staff edit that changes significance_level while leaving recommended_outcome intact -> MUST conflict (never retry!)
    const peerEditKeepingRecRes = classifyDismissConflictResponse({
      currentParcel: {
        ...confirmedWithPendingRec.parcel,
        significance_level: "high",
        updated_at: "2026-12-10T04:06:30Z",
      },
      currentDecision: {
        ...confirmedWithPendingRec.decision,
        significance_level: "high",
        decided_at: "2026-12-10T04:06:30Z",
      },
      expectedDismissedOutcome: optConfirmed.expectedDismissedOutcome,
      expectedDismissedSig: optConfirmed.expectedDismissedSig,
      expectedStaffFields: optConfirmed.expectedStaffFields,
      sentExpectedTs: "2026-12-10T04:00:00Z",
    });
    assert.deepEqual(peerEditKeepingRecRes, { action: "conflict", serverTs: "" });

    // Peer Staff edit setting review_status='needs_research' while keeping rec intact -> MUST conflict (never retry!)
    const peerNeedsResearchRes = classifyDismissConflictResponse({
      currentParcel: {
        ...confirmedWithPendingRec.parcel,
        review_status: "needs_research",
        updated_at: "2026-12-10T04:06:45Z",
      },
      currentDecision: {
        ...confirmedWithPendingRec.decision,
        review_status: "needs_research",
        decided_at: "2026-12-10T04:06:45Z",
      },
      expectedDismissedOutcome: optConfirmed.expectedDismissedOutcome,
      expectedDismissedSig: optConfirmed.expectedDismissedSig,
      expectedPreviousReviewStatus: optConfirmed.expectedPreviousReviewStatus,
      expectedStaffFields: optConfirmed.expectedStaffFields,
      sentExpectedTs: "2026-12-10T04:00:00Z",
    });
    assert.deepEqual(peerNeedsResearchRes, { action: "conflict", serverTs: "" });

    // Identical pending suggestion + unchanged Staff fields + unchanged prior review_status + shifted timestamp -> safe 1-time retry
    const retryRes = classifyDismissConflictResponse({
      currentParcel: { ...confirmedWithPendingRec.parcel, updated_at: "2026-12-10T04:07:00Z" },
      currentDecision: { ...confirmedWithPendingRec.decision, decided_at: "2026-12-10T04:07:00Z" },
      expectedDismissedOutcome: optConfirmed.expectedDismissedOutcome,
      expectedDismissedSig: optConfirmed.expectedDismissedSig,
      expectedPreviousReviewStatus: optConfirmed.expectedPreviousReviewStatus,
      expectedStaffFields: optConfirmed.expectedStaffFields,
      sentExpectedTs: "2026-12-10T04:00:00Z",
    });
    assert.deepEqual(retryRes, { action: "retry", serverTs: "2026-12-10T04:07:00Z" });
  });
});

test("UT-17: createParcelSyncCoordinator.hasAnyPendingOrInFlight tracks immediate, pending debounced, cancelled, and in-flight debounced RPCs", async () => {
  let scheduledCallback = null;
  let releaseDebouncedRpc = null;
  const coord = createParcelSyncCoordinator({
    debounceMs: 60000,
    scheduleTimer: (fn) => {
      scheduledCallback = fn;
      return 101;
    },
    cancelTimer: () => {
      scheduledCallback = null;
    },
    sendDecisionRpc: ({ parcelId }) =>
      new Promise((resolve) => {
        releaseDebouncedRpc = () =>
          resolve({
            ok: true,
            parcel: { parcel_id: parcelId },
            decision: { parcel_id: parcelId, decided_at: "2026-12-10T04:00:00Z" },
          });
      }),
  });
  assert.equal(coord.hasAnyPendingOrInFlight(), false);

  // Immediate serialized RPC tracking (verifies synchronous fast-path invocation)
  let releaseImmediate = null;
  const immPromise = coord.runSerializedImmediate(
    "0990000000001",
    () =>
      new Promise((resolve) => {
        releaseImmediate = () => resolve({ ok: true });
      })
  );
  assert.equal(coord.hasAnyPendingOrInFlight(), true);
  releaseImmediate();
  await immPromise;
  assert.equal(coord.hasAnyPendingOrInFlight(), false);

  // Pending debounced write + explicit cancel cleanup
  coord.enqueue("0990000000001", { screening_notes: "draft note" }, "");
  assert.equal(coord.hasAnyPendingOrInFlight(), true);
  coord.cancelPendingDebounce("0990000000001");
  assert.equal(coord.hasAnyPendingOrInFlight(), false);
  assert.equal(releaseDebouncedRpc, null);

  // Real in-flight debounced RPC stays tracked until network call resolves
  coord.enqueue("0990000000001", { screening_notes: "flushed note" }, "");
  assert.equal(coord.hasAnyPendingOrInFlight(), true);
  assert.equal(typeof scheduledCallback, "function");
  const flushPromise = scheduledCallback();
  assert.equal(coord.hasAnyPendingOrInFlight(), true);
  assert.equal(typeof releaseDebouncedRpc, "function");
  releaseDebouncedRpc();
  await flushPromise;
  assert.equal(coord.hasAnyPendingOrInFlight(), false);
});

test("UT-18: Apps Script applyHumanSheetUxFormatting_ repairs range dropdowns per row while preserving intact multi-select chips", async (t) => {
  const exp = loadPhase1AppsScriptExports();
  const makeRangeRule = (sheetName = "Areas", a1 = "B2:B", sheetMaxRows = 1000) => ({
    getCriteriaType: () => "VALUE_IN_RANGE",
    getCriteriaValues: () => [
      {
        getSheet: () => ({ getName: () => sheetName, getMaxRows: () => sheetMaxRows }),
        getA1Notation: () => a1,
      },
    ],
  });
  const makeFixture = (rowValidations, { singleCellFallback = false, totalRows = null } = {}) => {
    const setValidationCalls = [];
    const copyToCalls = [];
    const dataRows = totalRows ?? rowValidations.length;
    const sheet = {
      isSheetHidden: () => false,
      showSheet: () => {},
      setTabColor: () => {},
      setFrozenRows: () => {},
      getDataRange: () => ({
        getValues: () => [
          ["email", "role", "assigned_areas", "active"],
          ["screener@example.org", "screener", "Fifth Ward, Third Ward", true],
        ],
      }),
      getMaxRows: () => dataRows + 1,
      getRange: (r1, c1, numRows = 1, numCols = 1) => {
        const rangeObj = {
          _r1: r1,
          _c1: c1,
          _numRows: numRows,
          _numCols: numCols,
          setBackground: () => {},
          setFontColor: () => {},
          setFontWeight: () => {},
          setNote: () => {},
          copyTo: (destRange, copyPasteType, transposed) => {
            copyToCalls.push({
              fromRow: r1,
              fromCol: c1,
              destRow: destRange._r1,
              destCol: destRange._c1,
              destNumRows: destRange._numRows,
              copyPasteType,
              transposed,
            });
          },
          setDataValidation: (rule) => {
            setValidationCalls.push({ r1, c1, numRows, rule });
          },
        };
        if (singleCellFallback) {
          rangeObj.getDataValidation = () => (c1 === 3 ? rowValidations[0] || null : null);
        } else {
          rangeObj.getDataValidations = () =>
            c1 === 3
              ? rowValidations.slice(r1 - 2, r1 - 2 + numRows).map((dv) => [dv])
              : Array.from({ length: numRows }, () => [null]);
        }
        return rangeObj;
      },
    };
    return { sheet, setValidationCalls, copyToCalls };
  };
  const areasRefSheet = { getRange: () => ({ a1: "Areas!$B$2:$B" }) };
  const dvEnv = {
    spreadsheetApp: {
      CopyPasteType: { PASTE_DATA_VALIDATION: "PASTE_DATA_VALIDATION" },
      newDataValidation: () => ({
        requireCheckbox: () => ({ setAllowInvalid: () => ({ build: () => ({ type: "CHECKBOX" }) }) }),
        requireValueInList: () => ({ setAllowInvalid: () => ({ build: () => ({ type: "LIST" }) }) }),
        requireValueInRange: () => ({ setAllowInvalid: () => ({ build: () => ({ type: "RANGE" }) }) }),
      }),
    },
  };

  const cases = [
    {
      name: "all rows intact preserves chips without copyTo or setDataValidation",
      rows: [makeRangeRule(), makeRangeRule(), makeRangeRule()],
      expectedRangeSetVal: false,
      expectedCopyTo: [],
    },
    {
      name: "rows added past existing validation copy PASTE_DATA_VALIDATION onto trailing span only",
      rows: [makeRangeRule(), makeRangeRule(), makeRangeRule(), makeRangeRule(), null, null, null],
      expectedRangeSetVal: false,
      expectedCopyTo: [
        { fromRow: 2, fromCol: 3, destRow: 6, destCol: 3, destNumRows: 3, copyPasteType: "PASTE_DATA_VALIDATION", transposed: false },
      ],
    },
    {
      name: "cleared Row 2 and Row 6 repair from intact Row 3 without touching Rows 3..5",
      rows: [null, makeRangeRule(), makeRangeRule(), makeRangeRule(), null],
      expectedRangeSetVal: false,
      expectedCopyTo: [
        { fromRow: 3, fromCol: 3, destRow: 2, destCol: 3, destNumRows: 1, copyPasteType: "PASTE_DATA_VALIDATION", transposed: false },
        { fromRow: 3, fromCol: 3, destRow: 6, destCol: 3, destNumRows: 1, copyPasteType: "PASTE_DATA_VALIDATION", transposed: false },
      ],
    },
    {
      name: "brand-new tab with empty column builds standard requireValueInRange rule",
      rows: [null, null, null],
      expectedRangeSetVal: true,
      expectedCopyTo: [],
    },
    {
      name: "live Apps Script bounded B2:B1000 notation matching sheet.getMaxRows() preserves native chips",
      rows: [makeRangeRule("Areas", "B2:B1000", 1000), makeRangeRule("Areas", "B2:B1000", 1000)],
      expectedRangeSetVal: false,
      expectedCopyTo: [],
    },
    {
      name: "truncated B2:B5 notation below sheet.getMaxRows() is repaired rather than preserved",
      rows: [makeRangeRule("Areas", "B2:B5", 1000), makeRangeRule("Areas", "B2:B5", 1000)],
      expectedRangeSetVal: true,
      expectedCopyTo: [],
    },
    {
      name: "mis-targeted legacy VALUE_IN_RANGE formula is replaced rather than preserved",
      rows: [makeRangeRule("LegacyTab", "A2:A"), makeRangeRule("LegacyTab", "A2:A")],
      expectedRangeSetVal: true,
      expectedCopyTo: [],
    },
    {
      name: "single-cell getDataValidation fallback repairs trailing rows beyond Row 2",
      rows: [makeRangeRule()],
      opts: { singleCellFallback: true, totalRows: 4 },
      expectedRangeSetVal: false,
      expectedCopyTo: [
        { fromRow: 2, fromCol: 3, destRow: 3, destCol: 3, destNumRows: 3, copyPasteType: "PASTE_DATA_VALIDATION", transposed: false },
      ],
    },
  ];

  for (const tc of cases) {
    await t.test(tc.name, () => {
      const fx = makeFixture(tc.rows, tc.opts);
      const rep = exp.applyHumanSheetUxFormatting_(
        { getSheetByName: (n) => (n === "_Monitoring_Roles" ? fx.sheet : n === "Areas" ? areasRefSheet : null) },
        dvEnv
      );
      assert.deepEqual(rep.warnings, []);
      assert.equal(fx.setValidationCalls.some((c) => c.c1 === 3 && c.rule.type === "RANGE"), tc.expectedRangeSetVal);
      assert.deepEqual(fx.copyToCalls, tc.expectedCopyTo);
      assert.equal(fx.setValidationCalls.some((c) => c.c1 === 2 && c.rule.type === "LIST"), true);
    });
  }
});

test("UT-19: createMonitoringPullCoordinator deduplicates pulls, upgrades promptOnExpired, coalesces forceFresh, and cancels on reset", async () => {
  const calls = [];
  const coord = createMonitoringPullCoordinator({
    runPull: ({ shouldPromptOnExpired, isStale }) =>
      new Promise((resolve) => {
        calls.push({ shouldPromptOnExpired, isStale, resolve });
      }),
  });
  assert.equal(coord.isInFlight(), false);

  // Concurrent non-fresh pull deduplicates onto active promise and upgrades promptOnExpired
  const p1 = coord.pull({ promptOnExpired: false });
  const p2 = coord.pull({ promptOnExpired: true });
  assert.equal(p1, p2);
  assert.equal(calls.length, 1);
  assert.equal(coord.isInFlight(), true);
  assert.equal(calls[0].shouldPromptOnExpired(), true);

  // Multiple forceFresh callers during in-flight pull coalesce into ONE trailing pull
  const f1 = coord.pull({ forceFresh: true, promptOnExpired: false });
  const f2 = coord.pull({ forceFresh: true, promptOnExpired: true });
  assert.equal(f1, f2);
  assert.equal(calls.length, 1);

  // Calling coord.pull() immediately inside p1.then(...) must deduplicate onto the single
  // atomically-promoted trailing pull (zero microtask gap, calls.length stays 2).
  let joinedInThen = null;
  const p1Then = p1.then((val) => {
    joinedInThen = coord.pull({ promptOnExpired: false });
    return val;
  });
  calls[0].resolve("pull-1");
  assert.equal(await p1Then, "pull-1");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].shouldPromptOnExpired(), true);
  calls[1].resolve("pull-2");
  assert.equal(await f1, "pull-2");
  assert.equal(await joinedInThen, "pull-2");
  assert.equal(coord.isInFlight(), false);

  // Reset invalidates pre-reset pulls AND resolving the pre-reset pull AFTER a new post-reset
  // pull + forceFresh is queued MUST NOT clobber the new generation's trailing pull state.
  const p3 = coord.pull({ promptOnExpired: false });
  const f3 = coord.pull({ forceFresh: true });
  assert.equal(calls.length, 3);
  coord.reset();
  assert.equal(coord.isInFlight(), false);
  assert.equal(calls[2].isStale(), true);
  assert.equal(await f3, false);

  const p4 = coord.pull({ promptOnExpired: false });
  const f4 = coord.pull({ forceFresh: true, promptOnExpired: true });
  assert.equal(calls.length, 4);
  // Settle pre-reset pull p3 AFTER post-reset p4 + f4 have been queued
  calls[2].resolve(false);
  assert.equal(await p3, false);
  // Settle p4 -> must promote f4 cleanly with promptOnExpired=true
  calls[3].resolve("pull-4");
  assert.equal(await p4, "pull-4");
  assert.equal(calls.length, 5);
  assert.equal(calls[4].shouldPromptOnExpired(), true);
  calls[4].resolve("pull-5");
  assert.equal(await f4, "pull-5");
  assert.equal(coord.isInFlight(), false);
});
