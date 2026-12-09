import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import {
  createPhase1AppsScriptHarness,
  verifyPhase1AppsScriptSource,
} from "./_phase1_apps_script_harness.mjs";
import {
  MONITORING_SCHEMA_CONTRACT,
  TIER3_CLOSED_OUTCOMES_SET,
  deriveLegacyTierFromParcel,
  hasPendingScreenerRecommendation,
  legacyTierToUnifiedDecision,
  mapUnifiedDecisionToParcelFields,
  mergeParcelAndDecisionConcurrent,
  resolveConfirmedUnifiedOutcome,
} from "../../app/js/parcelMonitoringModel.js";
import { resolveEffectiveParcelAssessment } from "../../app/js/monitoringWorkbenchUi.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const requireCjs = createRequire(import.meta.url);

const PHASE0_ADDED_COLS = new Set([
  "recommended_outcome",
  "threat_categories",
  "no_historic_impact",
  "building_summary",
  "designation_note",
  "waiting_state_json",
]);

function buildSheetRow(headers, overrides = {}) {
  return headers.map((hdr) => (Object.prototype.hasOwnProperty.call(overrides, hdr) ? overrides[hdr] : ""));
}

function loadPhase0ContractAndAppsScript() {
  const contractJson = JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, "pipeline", "atlas_pipeline", "contracts", "monitoring_schema_contract.json"),
      "utf8"
    )
  );
  const codeExports = requireCjs(
    path.join(REPO_ROOT, "pipeline", "atlas_pipeline", "apps_script", "Code.cjs")
  );
  return { contractJson, codeExports };
}

function createV12SeededAppsScriptHarness(contractJson) {
  const h = createPhase1AppsScriptHarness();
  const v12ParcelHeaders = contractJson.tables.Parcels.headers.filter((col) => !PHASE0_ADDED_COLS.has(col));
  const v12DecisionHeaders = contractJson.tables.Decisions.headers.filter((col) => !PHASE0_ADDED_COLS.has(col));
  h.coreWb._createSheet("Parcels", [
    v12ParcelHeaders,
    buildSheetRow(v12ParcelHeaders, {
      parcel_id: "0665300000001",
      hcad_num: "0665300000001",
      primary_address: "6653 WINTON ST",
      review_status: "not_reviewed",
      advocacy_status: "monitoring",
    }),
  ]);
  h.coreWb._createSheet("Decisions", [v12DecisionHeaders]);
  return {
    h,
    v12ParcelHeaders,
    staffCreds: { admin_email: "staff@preservation.example.org", admin_passkey: "staff-passkey-phase1" },
    screenerCreds: { admin_email: "screener@preservation.example.org", admin_passkey: "screener-passkey-phase1" },
    pipelineCreds: { pipeline_token: "pipeline-secret-token-phase1" },
  };
}

test("Phase 0 contract parity: JSON contract, JS mirror, and Code.cjs v13 allowlists and enums match 1:1", () => {
  verifyPhase1AppsScriptSource();
  const { contractJson, codeExports } = loadPhase0ContractAndAppsScript();
  assert.deepEqual(MONITORING_SCHEMA_CONTRACT, contractJson);
  assert.equal(codeExports.APPS_SCRIPT_VERSION, contractJson.appsScriptVersion);
  assert.equal(contractJson.buildingSummaryMaxChars, 4000);
  assert.equal(contractJson.designationNoteMaxChars, 2000);
  assert.equal(codeExports.BUILDING_SUMMARY_MAX_CHARS, contractJson.buildingSummaryMaxChars);
  assert.equal(codeExports.DESIGNATION_NOTE_MAX_CHARS, contractJson.designationNoteMaxChars);
  assert.deepEqual(codeExports.TABLE_REGISTRY.Parcels.headers, contractJson.tables.Parcels.headers);
  assert.deepEqual(codeExports.TABLE_REGISTRY.Decisions.headers, contractJson.tables.Decisions.headers);
  for (const col of PHASE0_ADDED_COLS) {
    assert.ok(contractJson.tables.Parcels.headers.includes(col), `Parcels missing ${col}`);
    assert.ok(contractJson.tables.Decisions.headers.includes(col), `Decisions missing ${col}`);
  }
  assert.equal(
    contractJson.columnOwnership.staffOnlyParcelMetaCols.includes("designation_note"),
    false,
    "designation_note must live exclusively in staffOnlyDecisionCols"
  );
  assert.deepEqual(
    Object.keys(codeExports.SCREENER_WRITABLE_DECISION_COLS).sort(),
    [...contractJson.columnOwnership.screenerWritableDecisionCols].sort()
  );
  assert.deepEqual(
    Object.keys(codeExports.STAFF_ONLY_DECISION_COLS).sort(),
    [...contractJson.columnOwnership.staffOnlyDecisionCols].sort()
  );
  assert.deepEqual(
    Object.keys(codeExports.SCREENER_WRITABLE_PARCEL_META_COLS).sort(),
    [...contractJson.columnOwnership.screenerWritableParcelMetaCols].sort()
  );
  assert.deepEqual(
    Object.keys(codeExports.STAFF_ONLY_PARCEL_META_COLS).sort(),
    [...contractJson.columnOwnership.staffOnlyParcelMetaCols].sort()
  );
  assert.deepEqual(
    Object.keys(codeExports.SCREENER_ALLOWED_ROUTING_PATCH_KEYS).sort(),
    [...contractJson.columnOwnership.screenerAllowedRoutingPatchKeys].sort()
  );
  assert.deepEqual(
    [...codeExports.STAFF_ONLY_WATCHLIST_DOSSIER_KEYS].sort(),
    [...contractJson.columnOwnership.staffOnlyWatchlistDossierKeys].sort()
  );
  assert.deepEqual(
    Object.keys(codeExports.RECOMMENDED_OUTCOMES).sort(),
    [...contractJson.enums.recommendedOutcomes].sort()
  );
  assert.deepEqual(
    Object.keys(codeExports.VALID_THREAT_CATEGORY_KEYS).sort(),
    [...contractJson.enums.threatCategoryKeys].sort()
  );
  assert.deepEqual(
    codeExports.THREAT_CATEGORY_LEGACY_ALIASES,
    contractJson.enums.threatCategoryLegacyAliases
  );
  assert.deepEqual(
    Array.from(TIER3_CLOSED_OUTCOMES_SET).sort(),
    [...contractJson.enums.tier3ClosedOutcomes].sort()
  );
  assert.deepEqual(
    Object.keys(codeExports.ALLOWED_PREF_KEYS).sort(),
    [...contractJson.enums.allowedRoamingPrefKeys].sort()
  );
  assert.equal(legacyTierToUnifiedDecision("1"), "act");
  assert.equal(legacyTierToUnifiedDecision("2"), "watch");
  assert.equal(legacyTierToUnifiedDecision("3"), "record");
  assert.equal(legacyTierToUnifiedDecision("4"), "closed_not_relevant");
  assert.equal(legacyTierToUnifiedDecision(""), "");
});

test("Code.cjs v13 Screener RBAC blocks Staff-only columns, unlisted keys, invalid outcomes, and Watchlist rollback", () => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const { h, screenerCreds } = createV12SeededAppsScriptHarness(contractJson);

  for (const [expectedForbidden, forbiddenPatch] of [
    ["designation_note", { parcel_id: "0665300000001", designation_note: "Trying to inject Staff note" }],
    ["watch_property_id", { parcel_id: "0665300000001", watch_property_id: "wl-hijack" }],
    ["protection_level", { parcel_id: "0665300000001", protection_level: "binding" }],
    ["designation_summary", { parcel_id: "0665300000001", designation_summary: "Protected Landmark" }],
    ["threat_stage", { parcel_id: "0665300000001", threat_stage: 5 }],
    ["arbitrary_unlisted_col", { parcel_id: "0665300000001", arbitrary_unlisted_col: "evil" }],
  ]) {
    const blocked = h.callPost({
      action: "upsert_parcel_decision",
      ...screenerCreds,
      patch: forbiddenPatch,
    });
    assert.equal(blocked.ok, false, `Expected Screener rejection for ${expectedForbidden}`);
    assert.equal(blocked.authorized, false);
    assert.equal(blocked.forbiddenField, expectedForbidden);
  }

  const badOutcome = h.callPost({
    action: "upsert_parcel_decision",
    ...screenerCreds,
    patch: { parcel_id: "0665300000001", recommended_outcome: "invalid_tier_99" },
  });
  assert.equal(badOutcome.ok, false);

  const screenerRollbackDenied = h.callPost({
    action: "rollback_watchlist_dossier",
    ...screenerCreds,
    watch_property_id: "plat-2026-1802",
  });
  assert.equal(screenerRollbackDenied.ok, false);
  assert.equal(screenerRollbackDenied.authorized, false);
});

test("Code.cjs v13 Screener CAMPUS RBAC blocks creation, dismantling, Decision re-keying, and avoids false 403 on stale HCAD row", () => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const { h, staffCreds, screenerCreds } = createV12SeededAppsScriptHarness(contractJson);

  const topLevelCampus = h.callPost({
    action: "upsert_parcel_decision",
    ...screenerCreds,
    parcel_id: "0665300000001",
    campus_group_id: "CAMPUS:FORGED",
    patch: { parcel_id: "0665300000001", screening_notes: "ok" },
  });
  assert.equal(topLevelCampus.ok, false);
  assert.equal(topLevelCampus.forbiddenField, "campus_group_id");

  const rekeyCampus = h.callPost({
    action: "upsert_parcel_decision",
    ...screenerCreds,
    patch: {
      replace_parcel_id: "0665300000001",
      parcel_id: "CAMPUS:FORGED",
      screening_notes: "ok",
    },
  });
  assert.equal(rekeyCampus.ok, false);
  assert.equal(rekeyCampus.forbiddenField, "campus_group_id");

  // Seed a stale HCAD row (0665300000010) BEFORE CAMPUS:MIDTOWN_CHURCH
  assert.equal(
    h.callPost({
      action: "upsert_parcel_decision",
      ...staffCreds,
      patch: {
        parcel_id: "0665300000010",
        hcad_num: "0665300000010",
        primary_address: "100 OLD SINGLE LOT",
      },
    }).ok,
    true
  );
  assert.equal(
    h.callPost({
      action: "upsert_parcel_decision",
      ...staffCreds,
      patch: {
        parcel_id: "CAMPUS:MIDTOWN_CHURCH",
        campus_group_id: "CAMPUS:MIDTOWN_CHURCH",
        hcad_num: "0665300000010",
        related_hcads: "0665300000010; 0665300000011",
        primary_address: "100 CAMPUS WAY",
      },
    }).ok,
    true
  );

  // Valid same-campus Screener update must succeed (no false 403 from stale preceding HCAD row)
  const validCampusScreener = h.callPost({
    action: "upsert_parcel_decision",
    ...screenerCreds,
    patch: {
      parcel_id: "CAMPUS:MIDTOWN_CHURCH",
      review_status: "assessed",
      recommended_outcome: "watch",
      screening_notes: "Campus note from screener",
    },
  });
  assert.equal(validCampusScreener.ok, true);

  // Dismantling CAMPUS -> single HCAD via replace_parcel_id must 403
  const dismantleCampus = h.callPost({
    action: "upsert_parcel_decision",
    ...screenerCreds,
    patch: {
      replace_parcel_id: "CAMPUS:MIDTOWN_CHURCH",
      parcel_id: "0665300000010",
      screening_notes: "trying to dismantle",
    },
  });
  assert.equal(dismantleCampus.ok, false);
  assert.equal(dismantleCampus.authorized, false);
  assert.equal(dismantleCampus.forbiddenField, "campus_group_id");
});

test("Code.cjs v13 Screener Watchlist RBAC locks parcel_id and blocks payload.parcel_id and campus_group_id injection even when existing parcel_id is blank", async (t) => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const wlHeaders = contractJson.tables.Watchlist_Dossiers.headers;

  function makeSeededLockedWatchHarness() {
    const { h, staffCreds, screenerCreds } = createV12SeededAppsScriptHarness(contractJson);
    assert.equal(
      h.callPost({
        action: "upsert_watchlist_dossier",
        ...staffCreds,
        dossier: {
          id: "wl-locked-pid",
          hcadAccount: "0665300000001",
          address: "6653 WINTON ST",
          tier: "2",
        },
      }).ok,
      true
    );
    return { h, staffCreds, screenerCreds };
  }

  function makeBlankAndCampusWatchHarness() {
    const { h, staffCreds, screenerCreds } = createV12SeededAppsScriptHarness(contractJson);
    h.coreWb._createSheet("Watchlist_Dossiers", [
      wlHeaders,
      buildSheetRow(wlHeaders, {
        watch_property_id: "wl-blank-pid",
        dossier_json: JSON.stringify({ id: "wl-blank-pid", address: "123 MAIN ST" }),
      }),
      buildSheetRow(wlHeaders, {
        watch_property_id: "wl-campus-existing",
        parcel_id: "CAMPUS:UNIVERSITY_PLACE",
        dossier_json: JSON.stringify({
          id: "wl-campus-existing",
          parcelId: "CAMPUS:UNIVERSITY_PLACE",
          address: "100 CAMPUS PLAZA",
        }),
      }),
    ]);
    return { h, staffCreds, screenerCreds };
  }

  await t.test("blocks campusGroupId hijack in dossier payload", () => {
    const { h, screenerCreds } = makeSeededLockedWatchHarness();
    const res = h.callPost({
      action: "upsert_watchlist_dossier",
      ...screenerCreds,
      dossier: { id: "wl-locked-pid", campusGroupId: "CAMPUS:HIJACKED", address: "6653 WINTON ST" },
    });
    assert.equal(res.ok, false);
    assert.equal(res.forbiddenField, "campusGroupId");
  });

  await t.test("blocks CAMPUS:* injection through hcadAccount", () => {
    const { h, screenerCreds } = makeSeededLockedWatchHarness();
    const res = h.callPost({
      action: "upsert_watchlist_dossier",
      ...screenerCreds,
      dossier: { id: "wl-locked-pid", hcadAccount: "CAMPUS:FORGED_WL", address: "6653 WINTON ST" },
    });
    assert.equal(res.ok, false);
    assert.equal(res.authorized, false);
    assert.equal(res.forbiddenField, "campusGroupId");
  });

  await t.test("blocks top-level payload.parcel_id tampering on existing dossier", () => {
    const { h, screenerCreds } = makeSeededLockedWatchHarness();
    const res = h.callPost({
      action: "upsert_watchlist_dossier",
      ...screenerCreds,
      parcel_id: "0999999999999",
      dossier: { id: "wl-locked-pid", notes: "Attempted top-level parcel_id override" },
    });
    assert.equal(res.ok, false);
    assert.equal(res.forbiddenField, "parcelId");
  });

  await t.test("blocks top-level payload.parcel_id CAMPUS injection when existing parcel_id is blank", () => {
    const { h, screenerCreds } = makeBlankAndCampusWatchHarness();
    const res = h.callPost({
      action: "upsert_watchlist_dossier",
      ...screenerCreds,
      parcel_id: "CAMPUS:INJECTED",
      dossier: { id: "wl-blank-pid", address: "123 MAIN ST" },
    });
    assert.equal(res.ok, false);
    assert.equal(res.authorized, false);
    assert.equal(res.forbiddenField, "parcelId");
  });

  await t.test("blocks top-level payload.campus_group_id injection when existing parcel_id is blank", () => {
    const { h, screenerCreds } = makeBlankAndCampusWatchHarness();
    const res = h.callPost({
      action: "upsert_watchlist_dossier",
      ...screenerCreds,
      campus_group_id: "CAMPUS:INJECTED",
      dossier: { id: "wl-blank-pid", address: "123 MAIN ST" },
    });
    assert.equal(res.ok, false);
    assert.equal(res.forbiddenField, "campusGroupId");
  });

  await t.test("allows echoing unchanged existing top-level CAMPUS:* parcel_id", () => {
    const { h, screenerCreds } = makeBlankAndCampusWatchHarness();
    const res = h.callPost({
      action: "upsert_watchlist_dossier",
      ...screenerCreds,
      parcel_id: "CAMPUS:UNIVERSITY_PLACE",
      dossier: {
        id: "wl-campus-existing",
        parcelId: "CAMPUS:UNIVERSITY_PLACE",
        address: "100 CAMPUS PLAZA",
        notes: "Screener checklist note",
      },
    });
    assert.equal(res.ok, true);
  });

  await t.test("keeps blank parcel_id intact during benign Screener hcadAccount edit", () => {
    const { h, screenerCreds } = makeBlankAndCampusWatchHarness();
    const res = h.callPost({
      action: "upsert_watchlist_dossier",
      ...screenerCreds,
      dossier: { id: "wl-blank-pid", hcadAccount: "0999999999999", notes: "Observed site" },
    });
    assert.equal(res.ok, true);
    const wlRows = h.coreWb.getSheetByName("Watchlist_Dossiers").getDataRange().getValues();
    const rowBlank = wlRows.find((row) => row[wlHeaders.indexOf("watch_property_id")] === "wl-blank-pid");
    assert.equal(String(rowBlank[wlHeaders.indexOf("parcel_id")] || ""), "");
  });
});

test("Code.cjs v13 Screener submission upgrades legacy v12 headers append-only and supports role-scoped Undo", () => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const { h, v12ParcelHeaders, screenerCreds } = createV12SeededAppsScriptHarness(contractJson);
  const holdJson = JSON.stringify({
    waitingForDocs: true,
    waitingSinceIso: "2026-12-08T18:00:00Z",
    waitingDocSnapshot: { hasPlatPdf: false, hasNoticePdf: false },
  });

  const scrSubmit = h.callPost({
    action: "upsert_parcel_decision",
    ...screenerCreds,
    patch: {
      parcel_id: "0665300000001",
      latest_app_no: "2026-1802",
      latest_cycle_key: "2026-12-17",
      review_status: "assessed",
      recommended_significance: "not_significant",
      recommended_outcome: "closed_not_relevant",
      threat_categories: "lot_split",
      no_historic_impact: true,
      building_summary: "Confirmed vacant corner lot.",
      screening_notes: "[12/08/2026 · Screener · re: 2026-1802] Vacant lot.",
      waiting_state_json: holdJson,
    },
  });
  assert.equal(scrSubmit.ok, true);
  assert.equal(scrSubmit.parcel.recommended_outcome, "closed_not_relevant");
  assert.equal(scrSubmit.parcel.no_historic_impact, true);
  assert.equal(scrSubmit.parcel.threat_categories, "");
  assert.equal(deriveLegacyTierFromParcel(scrSubmit.parcel), "");

  const upgradedHdrs = h.coreWb.getSheetByName("Parcels").getDataRange().getValues()[0];
  assert.deepEqual(upgradedHdrs.slice(0, v12ParcelHeaders.length), v12ParcelHeaders);
  assert.deepEqual(upgradedHdrs, contractJson.tables.Parcels.headers);

  const scrUndo = h.callPost({
    action: "upsert_parcel_decision",
    ...screenerCreds,
    expected_updated_at: scrSubmit.decision.decided_at,
    patch: {
      parcel_id: "0665300000001",
      review_status: "not_reviewed",
      recommended_significance: "",
      recommended_outcome: "",
      threat_categories: "",
      no_historic_impact: false,
      building_summary: "",
      screening_notes: "",
      waiting_state_json: "",
    },
  });
  assert.equal(scrUndo.ok, true);
  assert.equal(scrUndo.parcel.review_status, "not_reviewed");
  assert.equal(scrUndo.parcel.recommended_outcome, "");
});

test("Code.cjs v13 Staff Confirm enforces 409 conflict checks and restores threat_stage after Closed -> Undo", () => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const { h, staffCreds } = createV12SeededAppsScriptHarness(contractJson);

  const initialAct = h.callPost({
    action: "upsert_parcel_decision",
    ...staffCreds,
    patch: {
      parcel_id: "0665300000001",
      review_status: "assessed",
      significance_level: "high",
      advocacy_status: "monitoring",
      threat_stage: 4,
      designation_note: "Staff-only internal note",
      building_summary: "1924 brick store",
      threat_categories: "building_threatened; lot_split",
      no_historic_impact: false,
    },
  });
  assert.equal(initialAct.ok, true);
  assert.equal(Number(initialAct.parcel.threat_stage), 4);
  assert.equal(initialAct.parcel.attention_level, "act");

  const stale409 = h.callPost({
    action: "upsert_parcel_decision",
    ...staffCreds,
    expected_updated_at: "2020-01-01T00:00:00.000Z",
    patch: { parcel_id: "0665300000001", screening_notes: "Stale edit" },
  });
  assert.equal(stale409.ok, false);
  assert.equal(stale409.conflict, true);

  const closedStep = h.callPost({
    action: "upsert_parcel_decision",
    ...staffCreds,
    expected_updated_at: initialAct.decision.decided_at,
    patch: {
      parcel_id: "0665300000001",
      review_status: "assessed",
      advocacy_status: "closed",
      outcome: "not_relevant",
    },
  });
  assert.equal(closedStep.ok, true);
  assert.equal(Number(closedStep.parcel.threat_stage), 6);

  const undoClosed = h.callPost({
    action: "upsert_parcel_decision",
    ...staffCreds,
    expected_updated_at: closedStep.decision.decided_at,
    patch: {
      parcel_id: "0665300000001",
      review_status: "assessed",
      significance_level: "high",
      advocacy_status: "monitoring",
      outcome: "",
      threat_stage: 4,
    },
  });
  assert.equal(undoClosed.ok, true);
  assert.equal(Number(undoClosed.parcel.threat_stage), 4);
  assert.equal(undoClosed.parcel.attention_level, "act");
});

test("Code.cjs v13 rollback_watchlist_dossier enforces expected_updated_at conflict guard before deleting newly created row", () => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const { h, staffCreds } = createV12SeededAppsScriptHarness(contractJson);

  const wlUpsert = h.callPost({
    action: "upsert_watchlist_dossier",
    ...staffCreds,
    dossier: {
      id: "plat-2026-1802",
      parcelId: "0665300000001",
      address: "6653 WINTON ST",
      tier: "1",
      tierConfirmed: true,
    },
  });
  assert.equal(wlUpsert.ok, true);

  const wlRollbackConflict = h.callPost({
    action: "rollback_watchlist_dossier",
    ...staffCreds,
    watch_property_id: "plat-2026-1802",
    expected_updated_at: "2020-01-01T00:00:00.000Z",
  });
  assert.equal(wlRollbackConflict.ok, false);
  assert.equal(wlRollbackConflict.conflict, true);

  const wlRollbackOk = h.callPost({
    action: "rollback_watchlist_dossier",
    ...staffCreds,
    watch_property_id: "plat-2026-1802",
    expected_updated_at: wlUpsert.updated_at,
  });
  assert.equal(wlRollbackOk.ok, true);
  assert.equal(wlRollbackOk.deleted, true);
  assert.equal(h.coreWb.getSheetByName("Watchlist_Dossiers").getDataRange().getValues().length, 1);
});

test("Code.cjs v13 blank-string Decisions cells fall back to non-empty Parcels across both Phase 0 and pre-existing Staff columns", () => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const { h, staffCreds } = createV12SeededAppsScriptHarness(contractJson);
  const pHdrs = contractJson.tables.Parcels.headers;
  const dHdrs = contractJson.tables.Decisions.headers;
  const holdJson = JSON.stringify({
    waitingForDocs: true,
    waitingSinceIso: "2026-12-08T18:00:00Z",
    waitingDocSnapshot: { hasPlatPdf: false, hasNoticePdf: false },
  });
  h.coreWb._createSheet("Parcels", [
    pHdrs,
    buildSheetRow(pHdrs, {
      parcel_id: "0665300000055",
      hcad_num: "0665300000055",
      review_status: "assessed",
      significance_level: "high",
      significance_basis: "architecture",
      contributing_override: "contributing",
      integrity: "good",
      advocacy_status: "active_advocacy",
      outcome: "saved",
      attention_override: "act",
      building_summary: "1929 stucco bungalow",
      designation_note: "Internal landmark lead",
      threat_categories: "building_threatened; lot_split",
      waiting_state_json: holdJson,
      recommended_outcome: "watch",
    }),
  ]);
  h.coreWb._createSheet("Decisions", [
    dHdrs,
    buildSheetRow(dHdrs, { decision_id: "DEC:0665300000055", parcel_id: "0665300000055" }),
  ]);

  const partialPatch = h.callPost({
    action: "upsert_parcel_decision",
    ...staffCreds,
    patch: { parcel_id: "0665300000055", screening_notes: "Partial update without Phase 0 keys" },
  });
  assert.equal(partialPatch.ok, true);
  assert.equal(partialPatch.parcel.review_status, "assessed");
  assert.equal(partialPatch.parcel.significance_level, "high");
  assert.equal(partialPatch.parcel.significance_basis, "architecture");
  assert.equal(partialPatch.parcel.contributing_override, "contributing");
  assert.equal(partialPatch.parcel.integrity, "good");
  assert.equal(partialPatch.parcel.advocacy_status, "active_advocacy");
  assert.equal(partialPatch.parcel.outcome, "saved");
  assert.equal(partialPatch.parcel.attention_override, "act");
  assert.equal(partialPatch.parcel.building_summary, "1929 stucco bungalow");
  assert.equal(partialPatch.parcel.designation_note, "Internal landmark lead");
  assert.equal(partialPatch.parcel.threat_categories, "building_threatened; lot_split");
  assert.equal(partialPatch.parcel.waiting_state_json, holdJson);
  assert.equal(partialPatch.parcel.recommended_outcome, "watch");
});

test("JS mergeParcelAndDecisionConcurrent preserves all pre-existing Parcels columns when Decisions cells are empty strings", () => {
  const holdJson = JSON.stringify({
    waitingForDocs: true,
    waitingSinceIso: "2026-12-08T18:00:00Z",
    waitingDocSnapshot: { hasPlatPdf: false, hasNoticePdf: false },
  });
  const jsMerge = mergeParcelAndDecisionConcurrent({
    existingParcel: {
      parcel_id: "0665300000055",
      review_status: "assessed",
      significance_level: "high",
      significance_basis: "architecture",
      contributing_override: "contributing",
      integrity: "good",
      advocacy_status: "active_advocacy",
      outcome: "saved",
      attention_override: "act",
      building_summary: "1929 stucco bungalow",
      designation_note: "Internal landmark lead",
      threat_categories: "building_threatened",
      waiting_state_json: holdJson,
      recommended_outcome: "watch",
    },
    existingDecision: {
      decision_id: "DEC:0665300000055",
      parcel_id: "0665300000055",
      review_status: "",
      significance_level: "",
      significance_basis: "",
      contributing_override: "",
      integrity: "",
      advocacy_status: "",
      outcome: "",
      attention_override: "",
      building_summary: "",
      designation_note: "",
      threat_categories: "",
      waiting_state_json: "",
      recommended_outcome: "",
      no_historic_impact: "",
    },
    patch: { parcel_id: "0665300000055", screening_notes: "Partial JS update" },
    actorRole: "staff",
  });
  assert.equal(jsMerge.ok, true);
  assert.equal(jsMerge.parcel.review_status, "assessed");
  assert.equal(jsMerge.parcel.significance_level, "high");
  assert.equal(jsMerge.parcel.significance_basis, "architecture");
  assert.equal(jsMerge.parcel.contributing_override, "contributing");
  assert.equal(jsMerge.parcel.integrity, "good");
  assert.equal(jsMerge.parcel.advocacy_status, "active_advocacy");
  assert.equal(jsMerge.parcel.outcome, "saved");
  assert.equal(jsMerge.parcel.attention_override, "act");
  assert.equal(jsMerge.parcel.building_summary, "1929 stucco bungalow");
  assert.equal(jsMerge.parcel.designation_note, "Internal landmark lead");
  assert.equal(jsMerge.parcel.threat_categories, "building_threatened");
  assert.equal(jsMerge.parcel.waiting_state_json, holdJson);
  assert.equal(jsMerge.parcel.recommended_outcome, "watch");
});

test("resolveEffectiveParcelAssessment falls back past empty-string Decisions cells to Parcels and legacy review threatCategory", () => {
  const holdJson = JSON.stringify({
    waitingForDocs: true,
    waitingSinceIso: "2026-12-08T18:00:00Z",
    waitingDocSnapshot: { hasPlatPdf: false, hasNoticePdf: false },
  });
  const uiResolved = resolveEffectiveParcelAssessment({
    platItem: { app: "2026-1805", hcad: "0665300000055" },
    review: { threatCategory: "lot_split" },
    parcelsById: {
      "0665300000055": {
        parcel_id: "0665300000055",
        building_summary: "1929 stucco bungalow",
        designation_note: "Internal landmark lead",
        threat_categories: "",
        waiting_state_json: holdJson,
        recommended_outcome: "watch",
      },
    },
    decisionsByParcelId: {
      "0665300000055": {
        parcel_id: "0665300000055",
        building_summary: "",
        designation_note: "",
        threat_categories: "",
        waiting_state_json: "",
        recommended_outcome: "",
        no_historic_impact: "",
      },
    },
  });
  assert.equal(uiResolved.parcel.building_summary, "1929 stucco bungalow");
  assert.equal(uiResolved.parcel.designation_note, "Internal landmark lead");
  assert.equal(uiResolved.parcel.threat_categories, "lot_split");
  assert.equal(uiResolved.parcel.waiting_state_json, holdJson);
  assert.equal(uiResolved.parcel.recommended_outcome, "watch");
});

test("Code.cjs v13 preserves newline boundaries and Staff fields across nightly pipeline_push_sweep_results", () => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const { h, staffCreds, pipelineCreds } = createV12SeededAppsScriptHarness(contractJson);
  const multiLineNotes =
    "[12/08/2026 · Staff · re: 2026-1102] Revised plat\n[10/15/2026 · Staff · re: 2026-1001] Bungalow";
  const holdJson = JSON.stringify({
    waitingForDocs: true,
    waitingSinceIso: "2026-12-08T18:00:00Z",
    waitingDocSnapshot: { hasPlatPdf: false, hasNoticePdf: false },
  });
  assert.equal(
    h.callPost({
      action: "upsert_parcel_decision",
      ...staffCreds,
      patch: {
        parcel_id: "0665300000001",
        screening_notes: multiLineNotes,
        building_summary: "Line 1\nLine 2",
        designation_note: "Staff-only internal note for sweep test",
        threat_categories: "building_threatened; lot_split",
        waiting_state_json: holdJson,
      },
    }).ok,
    true
  );

  const sweepRes = h.callPost({
    action: "pipeline_push_sweep_results",
    ...pipelineCreds,
    parcels: [
      {
        parcel_id: "0665300000001",
        owner_of_record: "UPDATED SWEEP OWNER LLC",
        designation_summary: "City Landmark",
        designation_note: "SHOULD NOT OVERWRITE STAFF NOTE",
        building_summary: "SHOULD NOT OVERWRITE SUMMARY",
        threat_stage: 4,
      },
    ],
  });
  assert.equal(sweepRes.ok, true);
  const pulled = h.callPost({ action: "pull_monitoring_state", ...staffCreds });
  const dec = pulled.decisions.find((d) => d.parcel_id === "0665300000001");
  const pcl = pulled.parcels.find((p) => p.parcel_id === "0665300000001");
  assert.equal(dec.screening_notes, multiLineNotes);
  assert.equal(pcl.building_summary, "Line 1\nLine 2");
  assert.equal(pcl.owner_of_record, "UPDATED SWEEP OWNER LLC");
  assert.equal(pcl.designation_summary, "City Landmark");
  assert.equal(pcl.designation_note, "Staff-only internal note for sweep test");
  assert.equal(pcl.threat_categories, "building_threatened; lot_split");
  assert.equal(pcl.waiting_state_json, holdJson);
});

test("Code.cjs v13 put_user_state persists allowlisted hideStaffNotes and strips unknown roaming preference keys", () => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const { h, staffCreds } = createV12SeededAppsScriptHarness(contractJson);
  const putPrefRes = h.callPost({
    action: "put_user_state",
    ...staffCreds,
    user_state: {
      v: 1,
      prefs: {
        hideStaffNotes: { v: true, t: 1795440001000 },
        disallowedKey: { v: "drop-me", t: 1795440001000 },
      },
    },
  });
  assert.equal(putPrefRes.ok, true);
  assert.equal(putPrefRes.userState.prefs.hideStaffNotes?.v, true);
  assert.equal(putPrefRes.userState.prefs.disallowedKey, undefined);
});

test("resolveConfirmedUnifiedOutcome classifies migrated Tier 2 parcels as watch and flags pending act recommendations", () => {
  const migratedTier2 = {
    review_status: "assessed",
    significance_level: "moderate",
    advocacy_status: "monitoring",
    outcome: "",
    attention_override: "",
    protection_level: "none",
    threat_stage: 3,
  };
  assert.equal(deriveLegacyTierFromParcel(migratedTier2), "2");
  assert.equal(resolveConfirmedUnifiedOutcome(migratedTier2), "watch");
  assert.equal(hasPendingScreenerRecommendation({ ...migratedTier2, recommended_outcome: "watch" }), false);
  assert.equal(hasPendingScreenerRecommendation({ ...migratedTier2, recommended_outcome: "act" }), true);
});

test("JS mergeParcelAndDecisionConcurrent re-keys parcel_id and decision_id to patch.parcel_id matching Code.cjs", () => {
  const rekeyed = mergeParcelAndDecisionConcurrent({
    existingParcel: { parcel_id: "UNPARCELED:2026-1001" },
    existingDecision: { decision_id: "DEC:UNPARCELED:2026-1001", parcel_id: "UNPARCELED:2026-1001" },
    patch: {
      parcel_id: "0123456789012",
      replace_parcel_id: "UNPARCELED:2026-1001",
      hcad_num: "0123456789012",
    },
    actorRole: "staff",
  });
  assert.equal(rekeyed.ok, true);
  assert.equal(rekeyed.parcel.parcel_id, "0123456789012");
  assert.equal(rekeyed.decision.parcel_id, "0123456789012");
  assert.equal(rekeyed.decision.decision_id, "DEC:0123456789012");
});

test("JS mergeParcelAndDecisionConcurrent enforces Screener allowlist, CAMPUS canonicalization, and baseDecision bool precedence", () => {
  const rejected = mergeParcelAndDecisionConcurrent({
    existingParcel: { parcel_id: "0665300000099", hcad_num: "0665300000099" },
    existingDecision: null,
    patch: { parcel_id: "0665300000099", undocumented_extra_col: "nope" },
    actorRole: "screener",
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.forbiddenField, "undocumented_extra_col");

  const campusCreateBlocked = mergeParcelAndDecisionConcurrent({
    existingParcel: null,
    existingDecision: null,
    patch: { parcel_id: "CAMPUS:NEW_FORGED", screening_notes: "nope" },
    actorRole: "screener",
  });
  assert.equal(campusCreateBlocked.ok, false);
  assert.equal(campusCreateBlocked.forbiddenField, "campus_group_id");

  const campusDecisionHijackBlocked = mergeParcelAndDecisionConcurrent({
    existingParcel: { parcel_id: "0665300000010", hcad_num: "0665300000010" },
    existingDecision: { parcel_id: "CAMPUS:STALE_TEST", decision_id: "DEC:CAMPUS:STALE_TEST" },
    patch: {
      parcel_id: "0665300000010",
      replace_parcel_id: "CAMPUS:STALE_TEST",
      screening_notes: "Trying to hijack campus decision",
    },
    actorRole: "screener",
  });
  assert.equal(campusDecisionHijackBlocked.ok, false);
  assert.equal(campusDecisionHijackBlocked.forbiddenField, "campus_group_id");

  // Valid Screener update omitting parcel_id when existingParcel carries campus_group_id must succeed
  const validCampusImplicit = mergeParcelAndDecisionConcurrent({
    existingParcel: {
      parcel_id: "0111111111111",
      campus_group_id: "CAMPUS:ST_JOHN",
      hcad_num: "0111111111111",
    },
    existingDecision: { parcel_id: "campus:st-john" },
    patch: { screening_notes: "Standing campus chapel" },
    actorRole: "screener",
  });
  assert.equal(validCampusImplicit.ok, true);

  // Valid Screener update with unnormalized case/hyphenated campus ID matching existing campus must succeed
  const validCampusCanonicalized = mergeParcelAndDecisionConcurrent({
    existingParcel: {
      parcel_id: "CAMPUS:ST_JOHN",
      campus_group_id: "CAMPUS:ST_JOHN",
      hcad_num: "0111111111111",
    },
    existingDecision: { parcel_id: "CAMPUS:ST_JOHN" },
    patch: {
      parcel_id: "campus:st-john",
      replace_parcel_id: "campus:st-john",
      screening_notes: "Canonicalized match",
    },
    actorRole: "screener",
  });
  assert.equal(validCampusCanonicalized.ok, true);

  const accepted = mergeParcelAndDecisionConcurrent({
    existingParcel: { parcel_id: "0665300000099", hcad_num: "0665300000099", year_built: 1930, no_historic_impact: true },
    existingDecision: { parcel_id: "0665300000099", no_historic_impact: false },
    patch: {
      parcel_id: "0665300000099",
      review_status: "assessed",
      recommended_significance: "high",
      super_neighborhood: "INDEPENDENCE HEIGHTS",
      next_hearing_date_cst: "2026-12-17",
    },
    actorRole: "screener",
    nowIso: "2026-12-08T18:00:00Z",
  });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.parcel.no_historic_impact, false);
  assert.match(accepted.parcel.area_ids, /area:priority:independence_heights/);
  assert.equal(deriveLegacyTierFromParcel(accepted.parcel), "");
});

test("Code.cjs v13 normalizes Decisions hcad_num and sanitizes dashes in object story_check_json payloads", () => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const { h, staffCreds } = createV12SeededAppsScriptHarness(contractJson);
  const res = h.callPost({
    action: "upsert_parcel_decision",
    ...staffCreds,
    patch: {
      parcel_id: "0665300000001",
      hcad_num: "665300000001",
      story_check_json: {
        sanborn: { checked: true, note: "1924\u20141930 blockface intact \u2013 checked" },
      },
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.decision.hcad_num, "0665300000001");
  assert.equal(res.parcel.hcad_num, "0665300000001");
  assert.doesNotMatch(String(res.decision.story_check_json || ""), /[\u2013\u2014]/);
  assert.match(String(res.decision.story_check_json || ""), /1924-1930 blockface intact - checked/);
});

test("Code.cjs v13 Watchlist RBAC enforces tierConfirmed, handles null/empty alias round-trips, and falls back to sheet row columns", () => {
  const { contractJson } = loadPhase0ContractAndAppsScript();
  const { h, staffCreds, screenerCreds } = createV12SeededAppsScriptHarness(contractJson);
  const seed = h.callPost({
    action: "upsert_watchlist_dossier",
    ...staffCreds,
    dossier: {
      id: "wl-empty-alias-guard",
      parcelId: "0665300000001",
      parcel_id: "",
      address: "6653 WINTON ST",
      advocacyStatus: "active_advocacy",
      advocacy_status: "",
      attentionLevel: "act",
      attention_level: null,
      tier: "1",
      tierConfirmed: true,
    },
  });
  assert.equal(seed.ok, true);

  // 1. Verbatim Screener round-trip echoing stored empty-string/null aliases succeeds & preserves Staff fields
  const verbatimRoundTrip = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-empty-alias-guard",
      parcelId: "0665300000001",
      parcel_id: "",
      advocacyStatus: "active_advocacy",
      advocacy_status: "",
      attentionLevel: "act",
      attention_level: null,
      tier: "1",
      tierConfirmed: true,
      notes: "Screener verbatim round-trip note",
    },
  });
  const readStoredWatchDossier = (watchId) => {
    const vals = h.coreWb.getSheetByName("Watchlist_Dossiers").getDataRange().getValues();
    const hdrs = vals[0];
    const idCol = hdrs.indexOf("watch_property_id");
    const jsonCol = hdrs.indexOf("dossier_json");
    const row = vals.slice(1).find((r) => String(r[idCol]) === watchId);
    return row ? JSON.parse(String(row[jsonCol] || "{}")) : null;
  };
  assert.equal(verbatimRoundTrip.ok, true);
  const storedRoundTrip = readStoredWatchDossier("wl-empty-alias-guard");
  assert.equal(storedRoundTrip.notes, "Screener verbatim round-trip note");
  assert.equal(storedRoundTrip.advocacyStatus, "active_advocacy");
  assert.equal(storedRoundTrip.tierConfirmed, true);

  // 2. Screener blanking a populated canonical Staff field or flipping tierConfirmed is blocked
  const blankCanonicalBlocked = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-empty-alias-guard",
      advocacyStatus: "",
    },
  });
  assert.equal(blankCanonicalBlocked.ok, false);
  assert.equal(blankCanonicalBlocked.authorized, false);
  assert.equal(blankCanonicalBlocked.forbiddenField, "advocacyStatus");

  const tierConfirmedBlocked = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-empty-alias-guard",
      tierConfirmed: false,
    },
  });
  assert.equal(tierConfirmedBlocked.ok, false);
  assert.equal(tierConfirmedBlocked.authorized, false);
  assert.equal(tierConfirmedBlocked.forbiddenField, "tierConfirmed");

  const archivedAtBlocked = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-empty-alias-guard",
      archivedAt: "2026-12-09T09:00:00Z",
    },
  });
  assert.equal(archivedAtBlocked.ok, false);
  assert.equal(archivedAtBlocked.authorized, false);
  assert.equal(archivedAtBlocked.forbiddenField, "archivedAt");

  // Stringified boolean 'false' compares equal to false via parseMonitoringBoolServer_ (not truthy Boolean('false'))
  const stringifiedBoolRoundTrip = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-empty-alias-guard",
      tierConfirmed: "true",
      removedFromWatchlist: "false",
      notes: "Screener stringified boolean round-trip",
    },
  });
  assert.equal(stringifiedBoolRoundTrip.ok, true);

  // 3. Legacy row whose dossier_json omits advocacyStatus/advocacy_status/tierConfirmed falls back cleanly
  const wlSheet = h.coreWb.getSheetByName("Watchlist_Dossiers");
  const wlHdrs = contractJson.tables.Watchlist_Dossiers.headers;
  const legacyRow = buildSheetRow(wlHdrs, {
    watch_property_id: "wl-legacy-row-fallback",
    parcel_id: "0665300000001",
    advocacy_status: "active_advocacy",
    attention_level: "act",
    dossier_json: JSON.stringify({
      id: "wl-legacy-row-fallback",
      address: "6653 WINTON ST",
      notes: "Legacy dossier without advocacyStatus or tierConfirmed in JSON",
    }),
  });
  wlSheet.getRange(wlSheet.getLastRow() + 1, 1, 1, legacyRow.length).setValues([legacyRow]);
  const legacyBlocked = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-legacy-row-fallback",
      advocacy_status: "closed",
    },
  });
  assert.equal(legacyBlocked.ok, false);
  assert.equal(legacyBlocked.authorized, false);
  assert.equal(legacyBlocked.forbiddenField, "advocacy_status");

  // Manual legacy Watchlist dossier missing tierConfirmed normalizes to tierConfirmed=true on client and round-trips cleanly
  const legacyEchoRowColOk = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-legacy-row-fallback",
      advocacy_status: "active_advocacy",
      tierConfirmed: true,
      notes: "Screener updated legacy row safely",
    },
  });
  assert.equal(legacyEchoRowColOk.ok, true);
  assert.equal(readStoredWatchDossier("wl-legacy-row-fallback").notes, "Screener updated legacy row safely");

  // Plat-originated legacy Watchlist dossier missing tierConfirmed defaults to false and blocks Screener forging true
  const legacyPlatRow = buildSheetRow(wlHdrs, {
    watch_property_id: "plat-2026-9901",
    parcel_id: "0665300000001",
    advocacy_status: "monitoring",
    attention_level: "watch",
    dossier_json: JSON.stringify({
      id: "plat-2026-9901",
      appNo: "2026-9901",
      address: "6653 WINTON ST",
    }),
  });
  wlSheet.getRange(wlSheet.getLastRow() + 1, 1, 1, legacyPlatRow.length).setValues([legacyPlatRow]);
  const legacyPlatTierConfirmedBlocked = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "plat-2026-9901",
      tierConfirmed: true,
    },
  });
  assert.equal(legacyPlatTierConfirmedBlocked.ok, false);
  assert.equal(legacyPlatTierConfirmedBlocked.authorized, false);
  assert.equal(legacyPlatTierConfirmedBlocked.forbiddenField, "tierConfirmed");

  // Legacy tombstone row omitting tierConfirmed and removedFromWatchlist mirrors normalizeWatchProperty:
  // defaults tierConfirmed=false and removedFromWatchlist=true for 'Removed from Watchlist'
  const legacyTombstoneRow = buildSheetRow(wlHdrs, {
    watch_property_id: "wl-legacy-tombstone",
    parcel_id: "0665300000001",
    advocacy_status: "closed",
    attention_level: "record",
    dossier_json: JSON.stringify({
      id: "wl-legacy-tombstone",
      trackerStatus: "Removed from Watchlist",
      address: "6653 WINTON ST",
    }),
  });
  wlSheet.getRange(wlSheet.getLastRow() + 1, 1, 1, legacyTombstoneRow.length).setValues([legacyTombstoneRow]);

  const tombstoneTierBlocked = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-legacy-tombstone",
      tierConfirmed: true,
    },
  });
  assert.equal(tombstoneTierBlocked.ok, false);
  assert.equal(tombstoneTierBlocked.forbiddenField, "tierConfirmed");

  const tombstoneUnremoveBlocked = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-legacy-tombstone",
      removedFromWatchlist: false,
    },
  });
  assert.equal(tombstoneUnremoveBlocked.ok, false);
  assert.equal(tombstoneUnremoveBlocked.forbiddenField, "removedFromWatchlist");

  const tombstoneRoundTripOk = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-legacy-tombstone",
      tierConfirmed: false,
      removedFromWatchlist: true,
      notes: "Tombstone round-trip note",
    },
  });
  assert.equal(tombstoneRoundTripOk.ok, true);
  assert.equal(readStoredWatchDossier("wl-legacy-tombstone").notes, "Tombstone round-trip note");

  // Legacy 'Removed (Tier 3)' tombstone carrying conflicting raw booleans normalizes both to false
  const conflictingTier3Tombstone = buildSheetRow(wlHdrs, {
    watch_property_id: "wl-legacy-tombstone-t3",
    parcel_id: "0665300000001",
    advocacy_status: "closed",
    attention_level: "record",
    dossier_json: JSON.stringify({
      id: "wl-legacy-tombstone-t3",
      trackerStatus: "Removed (Tier 3)",
      removedFromWatchlist: true,
      tierConfirmed: true,
      address: "6653 WINTON ST",
    }),
  });
  wlSheet.getRange(wlSheet.getLastRow() + 1, 1, 1, conflictingTier3Tombstone.length).setValues([conflictingTier3Tombstone]);
  const conflictingT3RoundTrip = h.callPost({
    action: "upsert_watchlist_dossier",
    ...screenerCreds,
    dossier: {
      id: "wl-legacy-tombstone-t3",
      tierConfirmed: false,
      removedFromWatchlist: false,
      notes: "Normalized Tier 3 tombstone round-trip",
    },
  });
  assert.equal(conflictingT3RoundTrip.ok, true);
  assert.equal(readStoredWatchDossier("wl-legacy-tombstone-t3").notes, "Normalized Tier 3 tombstone round-trip");
});

test("mapUnifiedDecisionToParcelFields honors explicit closedOutcome variants and holds 84-cell round-trip parity", () => {
  for (const out of Array.from(TIER3_CLOSED_OUTCOMES_SET)) {
    const mapped = mapUnifiedDecisionToParcelFields({
      decision: "closed_not_relevant",
      closedOutcome: out,
      significance: "high",
    });
    assert.equal(mapped.outcome, out);
    assert.equal(mapped.legacyTier, "3");
    assert.equal(mapped.advocacy_status, "closed");
    assert.equal(deriveLegacyTierFromParcel(mapped), "3");
  }

  assert.equal(
    mapUnifiedDecisionToParcelFields({
      decision: "closed_lost",
      significance: "high",
      isWatchlist: true,
      closedOutcome: "lost_before_review",
    }).outcome,
    "lost_before_review"
  );
  assert.equal(
    mapUnifiedDecisionToParcelFields({
      decision: "closed_lost",
      significance: "high",
      isWatchlist: false,
      closedOutcome: "lost",
    }).outcome,
    "lost"
  );

  for (const prot of ["none", "limited", "binding"]) {
    for (let stage = 0; stage <= 6; stage++) {
      const ctxLabel = `prot=${prot}, stage=${stage}`;
      const actF = mapUnifiedDecisionToParcelFields({
        decision: "act",
        significance: "moderate",
        protectionLevel: prot,
        threatStage: stage,
      });
      assert.equal(
        deriveLegacyTierFromParcel({ ...actF, protection_level: prot, threat_stage: stage }),
        "1",
        `Act round-trip mismatch (${ctxLabel})`
      );
      const watchF = mapUnifiedDecisionToParcelFields({
        decision: "watch",
        significance: "high",
        protectionLevel: prot,
        threatStage: stage,
      });
      assert.equal(
        deriveLegacyTierFromParcel({ ...watchF, protection_level: prot, threat_stage: stage }),
        "2",
        `Watch round-trip mismatch (${ctxLabel})`
      );
      const recF = mapUnifiedDecisionToParcelFields({
        decision: "record",
        protectionLevel: prot,
        threatStage: stage,
      });
      assert.equal(
        deriveLegacyTierFromParcel({ ...recF, protection_level: prot, threat_stage: stage }),
        "3",
        `Record round-trip mismatch (${ctxLabel})`
      );
      const clF = mapUnifiedDecisionToParcelFields({
        decision: "closed_not_relevant",
        protectionLevel: prot,
        threatStage: stage,
      });
      assert.equal(
        deriveLegacyTierFromParcel({ ...clF, protection_level: prot, threat_stage: stage }),
        "4",
        `Closed round-trip mismatch (${ctxLabel})`
      );
    }
  }
});
