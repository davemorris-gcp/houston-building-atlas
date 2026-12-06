import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCampusParcelIndex,
  normalizeParcelRecord,
} from "../../app/js/parcelMonitoringModel.js";
import { reconcileReviewYearFromCloudParcel } from "../../app/js/yearBuiltStateHelpers.js";
import { resolveEffectiveParcelAssessment } from "../../app/js/monitoringWorkbenchUi.js";
import {
  planWatchlistOnlyCloudParcelPatch,
  resolveSafeAgendaCloudPatchYear,
  resolveSafeParcelCloudWriteFields,
} from "../../app/js/parcelCloudWritePolicy.js";
import {
  applyAgendaConfirmToReviewAndWatchProperty,
  applyAgendaDowngradeReviewState,
  applyAgendaFlushedYearToWatchProperty,
  applyAgendaPassiveEditToWatchProperty,
  applyOptimisticParcelCacheUpdate,
  applyPublishedOverrideYearSyncToStores,
  hasActiveConfirmedWatchlistLink,
  isOwnerMissingOrCopiedFromApplicant,
  mintUniqueWatchlistId,
  planCloudHydrationReviewHcad,
  planWatchlistHcadReassignment,
  reconcileParcelSyncSettlement,
  resolveOverridePublishWatchContext,
  shouldKeepLinkedWatchlistOnTier3,
  syncWatchlistPropertySaveToCycles,
  syncWatchlistTierOnlyToCycles,
} from "../../app/js/monitoringSyncOrchestrator.js";

function createTestAgendaContextResolver(
  cycles,
  { parcelsById = new Map(), campusIndex = null, watchProp = null, onLookup = null } = {}
) {
  return (ck, appNo, { allowMissingReview = false, includeWatchProp = false } = {}) => {
    if (typeof onLookup === "function") onLookup(ck, appNo);
    const it = cycles[ck]?.items.find((i) => i.app === appNo);
    const r = cycles[ck]?.reviews?.[appNo] || (allowMissingReview ? {} : null);
    if (!it || !r) return null;
    return {
      cyc: cycles[ck],
      it,
      r,
      assessment: resolveEffectiveParcelAssessment({
        platItem: it,
        review: r,
        watchProp: includeWatchProp ? watchProp : null,
        parcelsById,
        campusIndex,
      }),
    };
  };
}

test("isOwnerMissingOrCopiedFromApplicant detects blank, placeholder, and applicant-copied owners", () => {
  assert.equal(isOwnerMissingOrCopiedFromApplicant({ ownerOfRecord: "" }), true);
  assert.equal(isOwnerMissingOrCopiedFromApplicant({ ownerOfRecord: "See HCAD" }), true);
  assert.equal(isOwnerMissingOrCopiedFromApplicant({ ownerOfRecord: "Acme Dev, LLC", developer: "Acme Dev LLC" }), true);
  assert.equal(isOwnerMissingOrCopiedFromApplicant({ ownerOfRecord: "Smith Eng", designFirm: "Smith Eng Co" }), true);
  assert.equal(isOwnerMissingOrCopiedFromApplicant({ ownerOfRecord: "Historic Preservation Trust", developer: "Acme Dev LLC" }), false);
});

test("hasActiveConfirmedWatchlistLink and shouldKeepLinkedWatchlistOnTier3 enforce link and retention predicates", () => {
  assert.equal(hasActiveConfirmedWatchlistLink({}, { tierConfirmed: true, trackerStatus: "Monitoring" }), true);
  assert.equal(hasActiveConfirmedWatchlistLink({ reReviewReason: "New variance" }, { tierConfirmed: true, trackerStatus: "Monitoring" }), false);
  assert.equal(hasActiveConfirmedWatchlistLink({}, { tierConfirmed: true, trackerStatus: "Archived (Tier 4)" }), false);

  assert.equal(shouldKeepLinkedWatchlistOnTier3({ tier: "3" }, { tier: "3", trackerStatus: "Monitoring" }), true);
  assert.equal(shouldKeepLinkedWatchlistOnTier3({ tier: "3" }, { tier: "2", trackerStatus: "Monitoring" }), false);
  assert.equal(shouldKeepLinkedWatchlistOnTier3({ tier: "3" }, { tier: "3", trackerStatus: "Archived (Tier 3)" }), false);
});

test("planWatchlistHcadReassignment uses stored parcel identity without CAMPUS index lock-in or false detachment", () => {
  // Single-lot card (stored parcelId is 13-digit) replacing HCAD never locks onto CAMPUS:*
  assert.deepEqual(
    planWatchlistHcadReassignment({
      prevStoredParcelId: "1111111111111",
      prevHcads: ["1111111111111"],
      nextHcadIds: ["2222222222222"],
    }),
    { detachedSingleHcad: false, nextParcelId: "", nextParcelDetachedByHuman: false }
  );
  // Clearing HCAD on a single-lot card explicitly detaches
  assert.deepEqual(
    planWatchlistHcadReassignment({
      prevStoredParcelId: "1111111111111",
      prevHcads: ["1111111111111"],
      nextHcadIds: [],
    }),
    { detachedSingleHcad: true, nextParcelId: "", nextParcelDetachedByHuman: true }
  );
  // Saving an unrelated field on a pre-HCAD card whose HCAD was already blank never sets detachedSingleHcad
  assert.deepEqual(
    planWatchlistHcadReassignment({
      prevStoredParcelId: "1111111111111",
      prevHcads: [],
      nextHcadIds: [],
    }),
    { detachedSingleHcad: false, nextParcelId: "", nextParcelDetachedByHuman: undefined }
  );
  // Explicit CAMPUS:* card preserves its canonical campus ID
  assert.deepEqual(
    planWatchlistHcadReassignment({
      prevStoredParcelId: "CAMPUS:OLD",
      prevHcads: ["1111111111111"],
      nextHcadIds: ["2222222222222"],
    }),
    { detachedSingleHcad: false, nextParcelId: "CAMPUS:OLD", nextParcelDetachedByHuman: false }
  );
});

test("planCloudHydrationReviewHcad unions new cloud HCADs without shrinking multi-HCAD plats or leaking CAMPUS/sibling rows", () => {
  assert.equal(planCloudHydrationReviewHcad({ staticHcad: "", cloudHcadNum: "0111111111111" }), "0111111111111");
  assert.equal(planCloudHydrationReviewHcad({ staticHcad: "0999999000001", cloudHcadNum: "0999999000001", cloudRelatedHcads: "0999999000001; 0999999000099" }), "0999999000001; 0999999000099");
  assert.equal(planCloudHydrationReviewHcad({ staticHcad: "0999999000002, 0999999000099", cloudHcadNum: "0999999000002", cloudRelatedHcads: "0999999000002" }), "");
  assert.equal(planCloudHydrationReviewHcad({ parcelId: "CAMPUS:HEIGHTS_COMPLEX", staticHcad: "0111111111111", cloudHcadNum: "0111111111111", cloudRelatedHcads: "0111111111111; 0222222222222" }), "");
  // Unparceled CAMPUS:* and unparceled multi-HCAD rows never absorb sibling HCADs
  assert.equal(planCloudHydrationReviewHcad({ parcelId: "CAMPUS:RICE", staticHcad: "", cloudHcadNum: "0111111111111", cloudRelatedHcads: "0111111111111; 0222222222222" }), "");
  assert.equal(planCloudHydrationReviewHcad({ parcelId: "0111111111111", staticHcad: "", cloudHcadNum: "0111111111111", cloudRelatedHcads: "0111111111111; 0222222222222" }), "");
  // Human-edited year, carried year, cleared year, or distinct parcel blocks wider multi-HCAD sibling hydration
  assert.equal(
    planCloudHydrationReviewHcad({
      parcelId: "0111111111111",
      staticHcad: "0111111111111",
      cloudHcadNum: "0111111111111",
      cloudRelatedHcads: "0111111111111; 0222222222222",
      review: { yearBuilt: "1960", humanEditedFields: ["yearBuilt"] },
    }),
    ""
  );
  assert.equal(
    planCloudHydrationReviewHcad({
      parcelId: "0111111111111",
      staticHcad: "0111111111111",
      cloudHcadNum: "0111111111111",
      cloudRelatedHcads: "0111111111111; 0222222222222",
      isDistinctParcel: true,
    }),
    ""
  );
});

test("resolveSafeAgendaCloudPatchYear guards CAMPUS:* and multi-HCAD rows against single-lot wipes and newer-annex overwrites", () => {
  const campusAssess = {
    parcelId: "CAMPUS:ST_LUKE",
    rawCloudParcel: { parcel_id: "CAMPUS:ST_LUKE", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", year_built: 1925 },
  };
  const singlePlat = { app: "2026-9501", hcad: "0111111111111" };
  const unparceledPlat = { app: "2026-9509", hcad: "" };

  assert.equal(resolveSafeAgendaCloudPatchYear({ platItem: singlePlat, review: {}, assessment: campusAssess, patchYear: 0 }), 1925);
  assert.equal(resolveSafeAgendaCloudPatchYear({ platItem: singlePlat, review: {}, assessment: campusAssess, patchYear: "" }), 1925);
  assert.equal(resolveSafeAgendaCloudPatchYear({ platItem: unparceledPlat, review: {}, assessment: campusAssess, patchYear: 0 }), 1925);
  // Newer annex year on a single-lot plat preserves older 1925 campus year; older year (1920) or cleared-parcel restoration (1928 vs 0) succeeds
  assert.equal(resolveSafeAgendaCloudPatchYear({ platItem: singlePlat, review: {}, assessment: campusAssess, patchYear: 1985 }), 1925);
  assert.equal(resolveSafeAgendaCloudPatchYear({ platItem: singlePlat, review: {}, assessment: campusAssess, patchYear: 1920 }), 1920);
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: singlePlat,
      review: {},
      assessment: { ...campusAssess, rawCloudParcel: { ...campusAssess.rawCloudParcel, year_built: 0 } },
      patchYear: 1928,
    }),
    1928
  );
  assert.equal(resolveSafeAgendaCloudPatchYear({ platItem: { app: "2026-9502", hcad: "0111111111111, 0222222222222" }, review: {}, assessment: campusAssess, patchYear: 0 }), 0);

  const multiAssess = {
    parcelId: "0111111111111",
    rawCloudParcel: { parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", year_built: 1934 },
  };
  assert.equal(resolveSafeAgendaCloudPatchYear({ platItem: singlePlat, review: {}, assessment: multiAssess, patchYear: 0 }), 1934);
  assert.equal(resolveSafeAgendaCloudPatchYear({ platItem: singlePlat, review: {}, assessment: multiAssess, patchYear: 1985 }), 1934);
  assert.equal(resolveSafeAgendaCloudPatchYear({ platItem: unparceledPlat, review: {}, assessment: multiAssess, patchYear: 0 }), 1934);
  assert.equal(resolveSafeAgendaCloudPatchYear({ platItem: singlePlat, review: {}, assessment: multiAssess, patchYear: 1931 }), 1931);
});

test("applyAgendaPassiveEditToWatchProperty promotes pre-HCAD cards and handles clear/unset transitions", () => {
  const preHcad = { id: "plat-2026-3001", appNo: "2026-3001", parcelId: "UNPARCELED:APP_2026_3001", parcelDetachedByHuman: false, hcadAccount: "", address: "", propertyName: "Sample House", yearBuilt: "", yearClearedByHuman: false };
  assert.equal(
    applyAgendaPassiveEditToWatchProperty({
      existing: preHcad,
      platItem: { app: "2026-3001", hcad: "011 111 111 1111" },
      review: { hcad: "011 111 111 1111" },
      siteYearState: { yearSuppressed: false, effectiveYear: "1925" },
      resolvedAddress: "300 Main St",
      resolvedHcad: "011 111 111 1111",
      agendaOwnParcelId: "0111111111111",
      campusIndex: buildCampusParcelIndex([]),
    }),
    true
  );
  assert.equal(preHcad.parcelId, "0111111111111");
  assert.equal(preHcad.yearBuilt, "1925");

  assert.equal(applyAgendaPassiveEditToWatchProperty({ existing: preHcad, platItem: { app: "2026-3001", hcad: "0111111111111" }, review: { hcad: "0111111111111" }, siteYearState: { yearSuppressed: true }, agendaOwnParcelId: "0111111111111" }), true);
  assert.equal(preHcad.yearClearedByHuman, true);
  assert.equal(applyAgendaPassiveEditToWatchProperty({ existing: preHcad, platItem: { app: "2026-3001", hcad: "0111111111111" }, review: { hcad: "0111111111111" }, siteYearState: { yearSuppressed: false, effectiveYear: "", siteDemo: { anyDemolished: true } }, agendaOwnParcelId: "0111111111111" }), true);
  assert.equal(preHcad.yearClearedByHuman, false);
});

test("single-lot and unparceled Agenda edits, confirms, and flushed years preserve CAMPUS:* Watchlist year and member HCADs", () => {
  const campusWp = {
    id: "wl-campus-heights",
    parcelId: "CAMPUS:HEIGHTS_COMPLEX",
    hcadAccount: "0111111111111, 0222222222222",
    yearBuilt: "1920",
    yearClearedByHuman: false,
    tier: "1",
    tierConfirmed: true,
    trackerStatus: "Active / High Priority",
    ownerOfRecord: "Heights Holdings, LLC",
    developer: "Heights Holdings LLC",
  };
  const singlePlat = { app: "2026-7001", hcad: "0111111111111", name: "Outbuilding Replat" };
  const unparceledPlat = { app: "2026-7002", hcad: "", name: "Unparceled Campus Filing" };
  const review = { hcad: "0111111111111", tier: "1", yearBuilt: "", humanEditedFields: ["yearBuilt"] };

  applyAgendaPassiveEditToWatchProperty({ existing: campusWp, platItem: singlePlat, review, siteYearState: { yearSuppressed: true }, resolvedHcad: "0111111111111, 0333333333333", agendaOwnParcelId: "0111111111111" });
  applyAgendaPassiveEditToWatchProperty({ existing: campusWp, platItem: unparceledPlat, review: { tier: "1" }, siteYearState: { yearSuppressed: true }, agendaOwnParcelId: "UNPARCELED:APP_2026_7002" });
  assert.equal(campusWp.yearBuilt, "1920");
  assert.equal(campusWp.hcadAccount, "0111111111111, 0222222222222");

  const confirmRes = applyAgendaConfirmToReviewAndWatchProperty({
    review,
    platItem: singlePlat,
    existing: campusWp,
    tier: "1",
    explicitConfirm: true,
    siteYearState: { yearSuppressed: true },
    resolvedMeta: { resolvedAddress: "100 Campus Way", resolvedHcad: "0111111111111", cleanHcadOwner: "Historic Church Foundation" },
    agendaOwnParcelId: "0111111111111",
    nowIso: "2026-12-05T08:00:00Z",
    reviewerId: "Preservation Staff",
  });
  assert.ok(confirmRes.confirmFields.includes("tier"));
  assert.equal(campusWp.yearBuilt, "1920");
  // ownerOfRecord matched developer ("Heights Holdings LLC"), so real HCAD owner replaces it directly
  assert.equal(campusWp.ownerOfRecord, "Historic Church Foundation");

  assert.equal(applyAgendaFlushedYearToWatchProperty({ watchProp: campusWp, siteYearState: { yearSuppressed: true }, platItem: singlePlat, review, agendaOwnParcelId: "0111111111111" }), false);
  assert.equal(applyAgendaFlushedYearToWatchProperty({ watchProp: campusWp, siteYearState: { yearSuppressed: true }, platItem: unparceledPlat, review: {}, agendaOwnParcelId: "UNPARCELED:APP_2026_7002" }), false);
});

test("applyAgendaDowngradeReviewState clears derived flags and marks explicit tier confirmation", () => {
  const downRev = { tier: "4", tierConfirmed: false, derivedFromParcel: true, reReviewReason: "Changed", humanEditedFields: [] };
  applyAgendaDowngradeReviewState({ review: downRev, tier: "4", explicitConfirm: true, nowIso: "2026-12-05T08:05:00Z" });
  assert.equal(downRev.tierConfirmed, true);
  assert.equal("derivedFromParcel" in downRev, false);
  assert.equal("reReviewReason" in downRev, false);
  assert.ok(downRev.humanEditedFields.includes("tier"));
});

test("syncWatchlistPropertySaveToCycles isolates unrelated plats on mistyped old HCADs and propagates new year on reassignment", () => {
  const parcelsById = new Map([
    ["0111111111111", normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111", primary_address: "500 Fannin St", year_built: 1920 })],
    ["0222222222222", normalizeParcelRecord({ parcel_id: "0222222222222", hcad_num: "0222222222222", primary_address: "100 Main St", year_built: 1925 })],
  ]);
  const campusIndex = buildCampusParcelIndex(Array.from(parcelsById.values()));
  const cycles = {
    "2026-10-15": {
      items: [
        { app: "2026-1001", name: "Main Street Replat", hcad: "0111111111111", atlas: { primaryAddress: "100 Main St" } },
        { app: "2026-9999", name: "Unrelated Fannin Plat", hcad: "0111111111111", atlas: { primaryAddress: "500 Fannin St" } },
      ],
      reviews: { "2026-1001": { parcelId: "0111111111111", hcad: "0111111111111", tier: "1", tierConfirmed: true, yearBuilt: "1925" } },
    },
  };
  const res = syncWatchlistPropertySaveToCycles({
    saved: { id: "wl-main", appNo: "2026-1001", sourceCycleKey: "2026-10-15", address: "100 Main St", hcadAccount: "0222222222222", parcelId: "0222222222222", tier: "1", yearBuilt: "1940" },
    yearPlan: { watchYearInputChanged: true, transitionArgs: { mode: "set", yearText: "1940" }, nextParcelYear: 1940 },
    watchOwnParcelId: "0222222222222",
    prevParcelId: "0111111111111",
    cycles,
    cycleOrder: ["2026-10-15"],
    campusIndex,
    resolveAgendaContext: createTestAgendaContextResolver(cycles, { parcelsById, campusIndex }),
  });
  assert.equal("2026-9999" in cycles["2026-10-15"].reviews, false);
  assert.equal(cycles["2026-10-15"].reviews["2026-1001"].parcelId, "0222222222222");
  assert.equal(cycles["2026-10-15"].reviews["2026-1001"].yearBuilt, "1940");
  assert.deepEqual(res.resolveReviewSyncOptions({ cycleKey: "2026-10-15", appNo: "2026-1001" }), { includeWatchProp: true, overridePatchYear: 1940 });
});

test("single-HCAD Watchlist save isolates multi-HCAD non-campus plats across standalone and shared cloud rows", () => {
  const multiCloud = normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", year_built: 1934 });
  const sharedParcels = new Map([["0111111111111", multiCloud]]);
  const sharedIndex = buildCampusParcelIndex([multiCloud]);
  const sharedCycles = {
    "2026-10-15": {
      items: [{ app: "2026-4002", name: "Shared Cloud Assemblage", hcad: "0111111111111, 0222222222222", atlas: { primaryAddress: "400 Main St" } }],
      reviews: { "2026-4002": { hcad: "0111111111111, 0222222222222", tier: "2", tierConfirmed: true, yearBuilt: "1934" } },
    },
  };
  const saveRes = syncWatchlistPropertySaveToCycles({
    saved: { id: "wl-narrow", parcelId: "0111111111111", hcadAccount: "0111111111111", address: "400 Main St", tier: "1", yearBuilt: "", yearClearedByHuman: true },
    yearPlan: { watchYearInputChanged: true, transitionArgs: { mode: "clear" }, nextParcelYear: 0 },
    watchOwnParcelId: "0111111111111",
    prevParcelId: "0111111111111",
    cycles: sharedCycles,
    cycleOrder: ["2026-10-15"],
    campusIndex: sharedIndex,
    resolveAgendaContext: createTestAgendaContextResolver(sharedCycles, {
      parcelsById: sharedParcels,
      campusIndex: sharedIndex,
    }),
  });
  assert.equal(sharedCycles["2026-10-15"].reviews["2026-4002"].yearBuilt, "1934");
  assert.deepEqual(saveRes.resolveReviewSyncOptions({ cycleKey: "2026-10-15", appNo: "2026-4002" }), { includeWatchProp: false, overridePatchYear: 1934 });
});

test("planWatchlistOnlyCloudParcelPatch persists year edits on CAMPUS:* and full multi-HCAD rows synced via narrower Agenda plats", () => {
  // 1. CAMPUS:* dossier editing year 1930 -> 1925 while linked to single-lot Agenda must persist 1925
  const campusCloud = normalizeParcelRecord({ parcel_id: "CAMPUS:MAIN", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", primary_address: "500 MAIN ST", year_built: 1930 });
  const campusPlan = planWatchlistOnlyCloudParcelPatch({
    saved: { parcelId: "CAMPUS:MAIN", hcadAccount: "0111111111111, 0222222222222", address: "502 MAIN ST", yearBuilt: "1925" },
    yearPlan: { shouldSyncParcel: true, nextParcelYear: 1925 },
    watchParcelAssess: { parcelId: "CAMPUS:MAIN", rawCloudParcel: campusCloud, parcel: campusCloud },
    syncedParcelIds: new Set(["CAMPUS:MAIN"]),
    narrowerAgendaSyncedParcelIds: new Set(["CAMPUS:MAIN"]),
  });
  assert.ok(campusPlan);
  assert.equal(campusPlan.shouldUpdateYearCache, true);
  assert.equal(campusPlan.patch.year_built, 1925);
  assert.equal(campusPlan.patch.primary_address, "502 MAIN ST");

  // 2. Non-campus cloud row ALREADY covering both Watchlist HCADs persists year 1925 too
  const fullMultiCloud = normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", primary_address: "500 MAIN ST", year_built: 1930 });
  const fullMultiPlan = planWatchlistOnlyCloudParcelPatch({
    saved: { parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222", address: "500 MAIN ST", yearBuilt: "1925" },
    yearPlan: { shouldSyncParcel: true, nextParcelYear: 1925 },
    watchParcelAssess: { parcelId: "0111111111111", rawCloudParcel: fullMultiCloud, parcel: fullMultiCloud },
    syncedParcelIds: new Set(["0111111111111"]),
    narrowerAgendaSyncedParcelIds: new Set(["0111111111111"]),
  });
  assert.ok(fullMultiPlan);
  assert.equal(fullMultiPlan.shouldUpdateYearCache, true);
  assert.equal(fullMultiPlan.patch.year_built, 1925);
});

test("planWatchlistOnlyCloudParcelPatch guards narrower cloud rows, expansions, and multi-HCAD clears", async (t) => {
  await t.test("preserves narrower single-lot cloud standing year while expanding related_hcads", () => {
    const singleCloud = normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "0111111111111", primary_address: "400 Main St", year_built: 1930 });
    const watchOnlyPlan = planWatchlistOnlyCloudParcelPatch({
      saved: { parcelId: "0111111111111", hcadAccount: "0111111111111, 0999999000099", address: "400 Main St", yearBuilt: "", yearClearedByHuman: true },
      yearPlan: { shouldSyncParcel: true, nextParcelYear: 0 },
      watchParcelAssess: { parcelId: "0111111111111", rawCloudParcel: singleCloud, parcel: singleCloud },
      syncedParcelIds: new Set(["0111111111111"]),
      narrowerAgendaSyncedParcelIds: new Set(["0111111111111"]),
      cachedParcelYear: 1930,
    });
    assert.ok(watchOnlyPlan);
    assert.equal(watchOnlyPlan.shouldUpdateYearCache, false);
    assert.equal(watchOnlyPlan.patch.related_hcads, "0111111111111; 0999999000099");
    assert.equal(watchOnlyPlan.patch.year_built, 1930);
  });

  await t.test("omits year_built on unseeded narrower-Agenda syncs before cache hydration", () => {
    const unseededPlan = planWatchlistOnlyCloudParcelPatch({
      saved: { parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222", address: "400 Main St", yearBuilt: "1920" },
      yearPlan: { shouldSyncParcel: true, nextParcelYear: 1920 },
      watchParcelAssess: { parcelId: "0111111111111", rawCloudParcel: null, parcel: { hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", primary_address: "400 Main St" } },
      syncedParcelIds: new Set(["0111111111111"]),
      narrowerAgendaSyncedParcelIds: new Set(["0111111111111"]),
      cachedParcelYear: undefined,
    });
    assert.ok(unseededPlan);
    assert.equal(unseededPlan.shouldUpdateYearCache, false);
    assert.equal(unseededPlan.patch.related_hcads, "0111111111111; 0222222222222");
    assert.equal("year_built" in unseededPlan.patch, false);
  });

  await t.test("drops stale single-lot 0 sentinel when expanding to multi-HCAD across exact, circa, decade, and blank years", () => {
    const clearedSingleCloud = normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "0111111111111", primary_address: "400 Main St", year_built: 0 });
    for (const [label, expectedYear] of [["1925", 1925], ["c. 1925", 1925], ["1920s", ""], ["", ""]]) {
      const plan = planWatchlistOnlyCloudParcelPatch({
        saved: { parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222", address: "400 Main St", yearBuilt: label, yearClearedByHuman: false },
        yearPlan: { shouldSyncParcel: false, nextParcelYear: expectedYear },
        watchParcelAssess: { parcelId: "0111111111111", rawCloudParcel: clearedSingleCloud, parcel: { ...clearedSingleCloud, year_built: expectedYear } },
      });
      assert.ok(plan, `expected patch for yearBuilt=${JSON.stringify(label)}`);
      assert.equal(plan.patch.related_hcads, "0111111111111; 0222222222222", `label=${label}`);
      assert.equal(plan.patch.year_built, expectedYear, `label=${label}`);
      assert.equal(plan.shouldUpdateYearCache, true, `label=${label}`);
    }

    const blockedPlan = planWatchlistOnlyCloudParcelPatch({
      saved: { parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222", address: "400 Main St", yearBuilt: "1925", yearClearedByHuman: false },
      yearPlan: { shouldSyncParcel: false, nextParcelYear: 1925 },
      watchParcelAssess: { parcelId: "0111111111111", rawCloudParcel: clearedSingleCloud, parcel: { ...clearedSingleCloud, year_built: 1925 } },
      syncedParcelIds: new Set(["0111111111111"]),
      narrowerAgendaSyncedParcelIds: new Set(["0111111111111"]),
    });
    assert.ok(blockedPlan);
    assert.equal(blockedPlan.patch.year_built, "");

    const explicitClearPlan = planWatchlistOnlyCloudParcelPatch({
      saved: { parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222", address: "400 Main St", yearBuilt: "", yearClearedByHuman: true },
      yearPlan: { shouldSyncParcel: false, nextParcelYear: 0 },
      watchParcelAssess: { parcelId: "0111111111111", rawCloudParcel: clearedSingleCloud, parcel: { ...clearedSingleCloud, year_built: 0 } },
    });
    assert.ok(explicitClearPlan);
    assert.equal(explicitClearPlan.patch.year_built, 0);
    assert.equal(explicitClearPlan.shouldUpdateYearCache, false);
  });

  await t.test("persists explicit human Watchlist year edit alongside expanded related_hcads even after narrower Agenda sync", () => {
    const singleCloud = normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "", primary_address: "400 Main St", year_built: 1955 });
    const explicitEditPlan = planWatchlistOnlyCloudParcelPatch({
      saved: { parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222", address: "400 Main St", yearBuilt: "1928" },
      yearPlan: { watchYearInputChanged: true, shouldSyncParcel: true, nextParcelYear: 1928 },
      watchParcelAssess: { parcelId: "0111111111111", rawCloudParcel: singleCloud, parcel: singleCloud },
      syncedParcelIds: new Set(["0111111111111"]),
      narrowerAgendaSyncedParcelIds: new Set(["0111111111111"]),
    });
    assert.ok(explicitEditPlan);
    assert.equal(explicitEditPlan.shouldUpdateYearCache, true);
    assert.equal(explicitEditPlan.patch.related_hcads, "0111111111111; 0222222222222");
    assert.equal(explicitEditPlan.patch.year_built, 1928);

    const unseededEditPlan = planWatchlistOnlyCloudParcelPatch({
      saved: { parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222", address: "400 Main St", yearBuilt: "1928" },
      yearPlan: { watchYearInputChanged: true, shouldSyncParcel: true, nextParcelYear: 1928 },
      watchParcelAssess: { parcelId: "0111111111111", rawCloudParcel: null, parcel: { hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", primary_address: "400 Main St" } },
      syncedParcelIds: new Set(["0111111111111"]),
      narrowerAgendaSyncedParcelIds: new Set(["0111111111111"]),
      cachedParcelYear: undefined,
    });
    assert.ok(unseededEditPlan);
    assert.equal(unseededEditPlan.patch.year_built, 1928);
  });

  await t.test("returns null for narrow single-lot Watchlist clear against multi-HCAD cloud row", () => {
    const multiCloud = normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", primary_address: "400 Main St", year_built: 1934 });
    assert.equal(
      planWatchlistOnlyCloudParcelPatch({
        saved: { hcadAccount: "0111111111111", address: "400 Main St" },
        yearPlan: { shouldSyncParcel: true, nextParcelYear: 0 },
        watchParcelAssess: { parcelId: "0111111111111", rawCloudParcel: multiCloud, parcel: multiCloud },
      }),
      null
    );
  });
});

test("syncWatchlistTierOnlyToCycles memoizes classification, isolates distinct relations, and preserves cloud blank year", () => {
  const parcelsById = new Map([
    ["0111111111111", normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111", year_built: "" })],
    ["0222222222222", normalizeParcelRecord({ parcel_id: "0222222222222", hcad_num: "0222222222222", year_built: 1938 })],
  ]);
  const campusIndex = buildCampusParcelIndex(Array.from(parcelsById.values()));
  const cycles = {
    "2026-10-15": {
      items: [
        { app: "2026-5001", hcad: "0111111111111" },
        { app: "2026-5002", hcad: "0111111111111, 0222222222222" },
      ],
      reviews: { "2026-5001": { tier: "2", hcad: "0111111111111" }, "2026-5002": { tier: "2", hcad: "0111111111111, 0222222222222" } },
    },
  };
  let lookups = 0;
  const wpSame = { parcelId: "0111111111111", hcadAccount: "0111111111111", yearBuilt: "" };
  const syncSame = syncWatchlistTierOnlyToCycles({
    prop: wpSame,
    newTier: "1",
    cycles,
    cycleOrder: ["2026-10-15"],
    campusIndex,
    resolveAgendaContext: createTestAgendaContextResolver(cycles, {
      parcelsById,
      campusIndex,
      watchProp: wpSame,
      onLookup: () => {
        lookups++;
      },
    }),
  });
  assert.deepEqual(syncSame.resolveReviewSyncOptions({ cycleKey: "2026-10-15", appNo: "2026-5001" }), { includeWatchProp: true, overridePatchYear: "" });
  const beforeDistinct = lookups;
  assert.deepEqual(syncSame.resolveReviewSyncOptions({ cycleKey: "2026-10-15", appNo: "2026-5002" }), { includeWatchProp: false, overridePatchYear: "" });
  assert.equal(lookups, beforeDistinct);
});

test("mintUniqueWatchlistId disambiguates duplicate base IDs with parcel suffixes and counters", () => {
  assert.equal(mintUniqueWatchlistId({ baseId: "plat-2026-1001", parcelId: "0111111111111", existingIds: [] }), "plat-2026-1001");
  assert.equal(mintUniqueWatchlistId({ baseId: "plat-2026-1001", parcelId: "CAMPUS:OAKDALE", existingIds: new Set(["plat-2026-1001"]) }), "plat-2026-1001-CAMPUS_OAKDALE");
  assert.equal(mintUniqueWatchlistId({ baseId: "plat-2026-1001", parcelId: "CAMPUS:OAKDALE", existingIds: new Set(["plat-2026-1001", "plat-2026-1001-CAMPUS_OAKDALE"]) }), "plat-2026-1001-CAMPUS_OAKDALE-2");
});

test("resolveOverridePublishWatchContext separates CAMPUS:* compatibility from site-demo HCAD inclusion", () => {
  const campusWp = { id: "wl-st-luke", parcelId: "CAMPUS:ST_LUKE", hcadAccount: "0111111111111, 0222222222222" };
  const ctx = resolveOverridePublishWatchContext({
    capturedIt: { app: "2026-9501", hcad: "0111111111111" },
    activeRev: {},
    targetWp: campusWp,
    targetAssess: { compatibleWatchProp: campusWp },
    agendaOwnParcelId: "0111111111111",
  });
  assert.equal(ctx.targetWpCompatible, true);
  assert.equal(ctx.includeWatchHcadsInSiteDemo, false);
  assert.equal(ctx.parcelRelation.relation, "campus_contains_agenda");
});

test("applyPublishedOverrideYearSyncToStores propagates peer cycles in memory and isolates unreviewed distinct parcels", () => {
  const unrevParcels = new Map([
    ["0111111111111", normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111", year_built: 1949 })],
    ["0222222222222", normalizeParcelRecord({ parcel_id: "0222222222222", hcad_num: "0222222222222", year_built: 1938 })],
  ]);
  const unrevIndex = buildCampusParcelIndex(Array.from(unrevParcels.values()));
  const unrevCycles = {
    "2026-10-15": {
      items: [{ app: "2026-2002", name: "Distinct Unreviewed Parcel B", hcad: "0222222222222", atlas: { primaryAddress: "100 Main St" } }],
      reviews: {},
    },
  };
  const isoPlan = applyPublishedOverrideYearSyncToStores({
    override: { hcadNum: "0111111111111", isVacant: true, publishNowIso: "2026-12-05T07:00:00Z" },
    store: {
      targetWp: { id: "wl-a", parcelId: "0111111111111", hcadAccount: "0111111111111", address: "100 Main St", yearBuilt: "1949" },
      cycles: unrevCycles,
      cycleOrder: ["2026-10-15"],
    },
    parcelContext: {
      targetWpCompatible: true,
      watchAssessParcelId: "0111111111111",
      campusIndex: unrevIndex,
      resolveAgendaContext: createTestAgendaContextResolver(unrevCycles, {
        parcelsById: unrevParcels,
        campusIndex: unrevIndex,
      }),
    },
  });
  assert.equal(isoPlan.touchedPeerReviews.length, 0);
  assert.equal("2026-2002" in unrevCycles["2026-10-15"].reviews, false);

  const agendaCycles = {
    "2026-10-15": { items: [{ app: "2026-1001", name: "Sample Reserve", hcad: "0111111111111", _cycleKey: "2026-10-15" }], reviews: { "2026-1001": { yearBuilt: "1949", humanEditedFields: [] } } },
    "2026-10-01": { items: [{ app: "2026-1001", name: "Sample Reserve", hcad: "0111111111111", _cycleKey: "2026-10-01" }], reviews: { "2026-1001": { yearBuilt: "1949", humanEditedFields: [] } } },
  };
  const targetWp = { id: "wl-1", parcelId: "0111111111111", hcadAccount: "0111111111111", yearBuilt: "1949" };
  const agendaPlan = applyPublishedOverrideYearSyncToStores({
    override: { hcadNum: "0111111111111", isVacant: true, publishNowIso: "2026-12-05T07:10:00Z" },
    store: { capturedIt: agendaCycles["2026-10-15"].items[0], activeRev: agendaCycles["2026-10-15"].reviews["2026-1001"], targetWp, cycles: agendaCycles, cycleOrder: ["2026-10-15", "2026-10-01"], sourceCycleKey: "2026-10-15", reviewerId: "Preservation Staff" },
    parcelContext: { targetWpCompatible: true, agendaOwnParcelId: "0111111111111", targetParcelId: "0111111111111" },
  });
  assert.equal(agendaPlan.publishedParcelYear, 0);
  assert.equal(agendaCycles["2026-10-01"].reviews["2026-1001"].cloudYearCleared, true);
  assert.deepEqual(Array.from(agendaPlan.touchedCycles), ["2026-10-01"]);
  assert.equal(targetWp.yearClearedByHuman, true);
});

test("applyPublishedOverrideYearSyncToStores protects CAMPUS:* Watchlist and cloud years on Agenda single-lot publishes", async (t) => {
  const campusCloud = normalizeParcelRecord({ parcel_id: "CAMPUS:ST_LUKE", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", year_built: 1925 });
  const campusIndex = buildCampusParcelIndex([campusCloud]);
  const singlePlat = { app: "2026-9501", hcad: "0111111111111", _cycleKey: "2026-10-15" };
  const makeCampusWp = () => ({ id: "wl-campus", parcelId: "CAMPUS:ST_LUKE", hcadAccount: "0111111111111, 0222222222222", yearBuilt: "1925", yearClearedByHuman: false });

  await t.test("single-lot vacant publish preserves CAMPUS:* cloud and Watchlist year 1925", () => {
    const campusWp = makeCampusWp();
    const vacantPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: true },
      store: { capturedIt: singlePlat, activeRev: { yearBuilt: "1949", humanEditedFields: [] }, targetWp: campusWp },
      parcelContext: { targetWpCompatible: true, agendaOwnParcelId: "0111111111111", targetParcelId: "CAMPUS:ST_LUKE", rawCloudParcel: campusCloud, campusIndex },
    });
    assert.equal(vacantPlan.allowWatchYearSync, false);
    assert.equal(vacantPlan.patchPayload.year_built, 1925);
    assert.equal(campusWp.yearBuilt, "1925");
  });

  await t.test("single-lot newer annex publish preserves CAMPUS:* cloud year 1925", () => {
    const campusWp = makeCampusWp();
    const annexPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: false, suggestedYearBuilt: "1962" },
      store: { capturedIt: singlePlat, activeRev: { yearBuilt: "1949", humanEditedFields: [] }, targetWp: campusWp },
      parcelContext: { targetWpCompatible: true, agendaOwnParcelId: "0111111111111", targetParcelId: "CAMPUS:ST_LUKE", rawCloudParcel: campusCloud, campusIndex },
    });
    assert.equal(annexPlan.patchPayload.year_built, 1925);
    assert.equal(campusWp.yearBuilt, "1925");
  });

  await t.test("single-lot older standing year (1910) updates CAMPUS:* cloud year", () => {
    const campusWp = makeCampusWp();
    const olderPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: false, suggestedYearBuilt: "1910" },
      store: { capturedIt: singlePlat, activeRev: { yearBuilt: "1925", humanEditedFields: [] }, targetWp: campusWp },
      parcelContext: { targetWpCompatible: true, agendaOwnParcelId: "0111111111111", targetParcelId: "CAMPUS:ST_LUKE", rawCloudParcel: campusCloud, campusIndex },
    });
    assert.equal(olderPlan.patchPayload.year_built, 1910);
  });
});

test("applyPublishedOverrideYearSyncToStores protects Watchlist CAMPUS:* and shared multi-HCAD rows on single-lot publishes", async (t) => {
  const campusCloud = normalizeParcelRecord({ parcel_id: "CAMPUS:MAIN", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", year_built: 1920 });
  const makeCampusWp = () => ({ id: "wl-campus-main", parcelId: "CAMPUS:MAIN", hcadAccount: "0111111111111, 0222222222222", yearBuilt: "1920", yearClearedByHuman: false });

  await t.test("Watchlist-mode single-HCAD newer annex preserves CAMPUS:MAIN 1920", () => {
    const campusWp = makeCampusWp();
    const annexPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: false, suggestedYearBuilt: "1965", postSiteDemo: { hcadIds: ["0111111111111", "0222222222222"], allDemolished: false, oldestRemainingYear: 1965 } },
      store: { targetWp: campusWp },
      parcelContext: { targetWpCompatible: true, watchAssessParcelId: "CAMPUS:MAIN", targetParcelId: "CAMPUS:MAIN", rawCloudParcel: campusCloud },
    });
    assert.equal(annexPlan.patchPayload.year_built, 1920);
    assert.equal(campusWp.yearBuilt, "1920");
    assert.equal(annexPlan.watchChanged, false);
  });

  await t.test("Watchlist-mode single-HCAD vacant publish preserves CAMPUS:MAIN 1920", () => {
    const campusWp = makeCampusWp();
    const singleVacantPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: true, postSiteDemo: { hcadIds: ["0111111111111", "0222222222222"], allDemolished: false, anyDemolished: true, oldestRemainingYear: 0 } },
      store: { targetWp: campusWp },
      parcelContext: { targetWpCompatible: true, watchAssessParcelId: "CAMPUS:MAIN", targetParcelId: "CAMPUS:MAIN", rawCloudParcel: campusCloud },
    });
    assert.equal(singleVacantPlan.patchPayload.year_built, 1920);
    assert.equal(campusWp.yearBuilt, "1920");
  });

  await t.test("full campus demolition (allDemolished: true) clears both cloud and Watchlist to 0", () => {
    const campusWp = makeCampusWp();
    const fullDemoPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0222222222222", isVacant: true, postSiteDemo: { hcadIds: ["0111111111111", "0222222222222"], demolishedIds: ["0111111111111", "0222222222222"], allDemolished: true, oldestRemainingYear: 0 } },
      store: { targetWp: campusWp },
      parcelContext: { targetWpCompatible: true, watchAssessParcelId: "CAMPUS:MAIN", targetParcelId: "CAMPUS:MAIN", rawCloudParcel: campusCloud },
    });
    assert.equal(fullDemoPlan.patchPayload.year_built, 0);
    assert.equal(campusWp.yearClearedByHuman, true);
  });
});

test("applyPublishedOverrideYearSyncToStores advances 2-HCAD Watchlist and cloud year when oldest lot is proven demolished", () => {
  const twoLotCloud = normalizeParcelRecord({
    parcel_id: "0111111111111",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    year_built: 1925,
  });
  const twoLotWp = {
    id: "wl-two-lot",
    parcelId: "0111111111111",
    hcadAccount: "0111111111111, 0222222222222",
    yearBuilt: "1925",
    yearClearedByHuman: false,
  };
  const cycles = {
    "2026-10-15": {
      items: [{ app: "2026-8801", name: "Two-Lot Plat", hcad: "0111111111111, 0222222222222" }],
      reviews: { "2026-8801": { hcad: "0111111111111, 0222222222222", yearBuilt: "1925" } },
    },
  };
  const parcelsById = new Map([["0111111111111", twoLotCloud]]);
  const campusIndex = buildCampusParcelIndex([twoLotCloud]);
  const demoPlan = applyPublishedOverrideYearSyncToStores({
    override: {
      hcadNum: "0111111111111",
      isVacant: true,
      publishNowIso: "2026-12-05T10:00:00Z",
      postSiteDemo: {
        hcadIds: ["0111111111111", "0222222222222"],
        demolishedIds: ["0111111111111"],
        demolishedYears: [1925],
        allDemolished: false,
        anyDemolished: true,
        oldestRemainingYear: 1950,
      },
    },
    store: { targetWp: twoLotWp, cycles, cycleOrder: ["2026-10-15"] },
    parcelContext: {
      targetWpCompatible: true,
      watchAssessParcelId: "0111111111111",
      targetParcelId: "0111111111111",
      rawCloudParcel: twoLotCloud,
      campusIndex,
      resolveAgendaContext: createTestAgendaContextResolver(cycles, { parcelsById, campusIndex }),
    },
  });
  assert.equal(demoPlan.patchPayload.year_built, 1950);
  assert.equal(twoLotWp.yearBuilt, "1950");
  assert.equal(cycles["2026-10-15"].reviews["2026-8801"].yearBuilt, "1950");
});

test("applyPublishedOverrideYearSyncToStores protects unhydrated non-campus multi-HCAD Watchlist dossiers, decades, and null bags", async (t) => {
  await t.test("preserves exact and circa standing years without a hydrated cloud row", () => {
    const unhydratedMultiWp = {
      id: "wl-unhydrated-multi",
      parcelId: "0111111000001",
      hcadAccount: "0111111000001, 0111111000002",
      yearBuilt: "1920",
      yearClearedByHuman: false,
    };
    const annexPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111000002", isVacant: false, suggestedYearBuilt: "1965", postSiteDemo: null },
      store: { capturedIt: null, targetWp: unhydratedMultiWp },
      parcelContext: { targetWpCompatible: true, watchAssessParcelId: "0111111000001", rawCloudParcel: null },
    });
    assert.equal(unhydratedMultiWp.yearBuilt, "1920");
    assert.equal(annexPlan.watchChanged, false);
    assert.equal(annexPlan.patchPayload.year_built, 1920);

    const circaMultiWp = {
      id: "wl-circa-multi",
      parcelId: "0111111000001",
      hcadAccount: "0111111000001, 0111111000002",
      yearBuilt: "c. 1920",
      yearClearedByHuman: false,
    };
    const vacantPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111000002", isVacant: true, postSiteDemo: null },
      store: { capturedIt: null, targetWp: circaMultiWp },
      parcelContext: {
        targetWpCompatible: true,
        watchAssessParcelId: "0111111000001",
        rawCloudParcel: { parcel_id: "0111111000001", hcad_num: "0111111000001", year_built: "" },
      },
    });
    assert.equal(circaMultiWp.yearBuilt, "c. 1920");
    assert.equal(vacantPlan.watchChanged, false);
    assert.equal(vacantPlan.patchPayload.year_built, "");
  });

  await t.test("preserves standing decade labels ('1920s') against single-lot annex and vacant publishes while allowing older years", () => {
    const unsetMultiCloud = normalizeParcelRecord({
      parcel_id: "0111111111111",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222",
      year_built: "",
    });
    const makeDecadeWp = () => ({
      id: "wl-decade",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111, 0222222222222",
      yearBuilt: "1920s",
      yearClearedByHuman: false,
    });

    const annexWp = makeDecadeWp();
    const annexPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: false, suggestedYearBuilt: "1965" },
      store: { targetWp: annexWp },
      parcelContext: { targetWpCompatible: true, watchAssessParcelId: "0111111111111", targetParcelId: "0111111111111", rawCloudParcel: unsetMultiCloud },
    });
    assert.equal(annexWp.yearBuilt, "1920s");
    assert.equal(annexPlan.watchChanged, false);
    assert.equal(annexPlan.patchPayload.year_built, "");

    const vacantWp = makeDecadeWp();
    const vacantPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: true },
      store: { targetWp: vacantWp },
      parcelContext: { targetWpCompatible: true, watchAssessParcelId: "0111111111111", targetParcelId: "0111111111111", rawCloudParcel: unsetMultiCloud },
    });
    assert.equal(vacantWp.yearBuilt, "1920s");
    assert.equal(vacantPlan.patchPayload.year_built, "");

    const olderWp = makeDecadeWp();
    const olderPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: false, suggestedYearBuilt: "1910" },
      store: { targetWp: olderWp },
      parcelContext: { targetWpCompatible: true, watchAssessParcelId: "0111111111111", targetParcelId: "0111111111111", rawCloudParcel: unsetMultiCloud },
    });
    assert.equal(olderWp.yearBuilt, "1910");
    assert.equal(olderPlan.patchPayload.year_built, 1910);
  });

  await t.test("preserves Agenda decade ('1920s') without overwriting unset cloud Parcels row and ignores incompatible Watchlist targets", () => {
    const unsetMultiCloud = normalizeParcelRecord({
      parcel_id: "0011111111111",
      hcad_num: "0011111111111",
      related_hcads: "0011111111111; 0022222222222",
      year_built: "",
    });
    const agendaRev = { yearBuilt: "1920s", humanEditedFields: ["yearBuilt"] };
    const agendaDecadePlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0022222222222", isVacant: false, suggestedYearBuilt: "1985" },
      store: {
        capturedIt: { app: "2026-400", hcad: "0011111111111; 0022222222222" },
        activeRev: agendaRev,
        targetWp: null,
      },
      parcelContext: {
        targetWpCompatible: false,
        agendaOwnParcelId: "0011111111111",
        targetParcelId: "0011111111111",
        rawCloudParcel: unsetMultiCloud,
      },
    });
    assert.equal(agendaRev.yearBuilt, "1920s");
    assert.equal(agendaDecadePlan.reviewChanged, false);
    assert.equal(agendaDecadePlan.patchPayload.year_built, "");

    const incompatWp = { parcelId: "0099999999999", hcadAccount: "0099999999999", yearBuilt: "1910" };
    const incompatPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0011111111111", isVacant: false, suggestedYearBuilt: "1950" },
      store: {
        capturedIt: { app: "2026-401", hcad: "0011111111111" },
        activeRev: { yearBuilt: "" },
        targetWp: incompatWp,
      },
      parcelContext: {
        targetWpCompatible: false,
        agendaOwnParcelId: "0011111111111",
        targetParcelId: "0011111111111",
        rawCloudParcel: unsetMultiCloud,
      },
    });
    assert.equal(incompatPlan.patchPayload.year_built, 1950);
    assert.equal(incompatWp.yearBuilt, "1910");
  });

  await t.test("handles null override, store, and parcelContext bags without throwing", () => {
    const nullBagsPlan = applyPublishedOverrideYearSyncToStores({
      override: null,
      store: null,
      parcelContext: null,
    });
    assert.equal(nullBagsPlan.reviewChanged, false);
    assert.equal(nullBagsPlan.watchChanged, false);
    assert.equal(nullBagsPlan.touchedCycles.size, 0);
  });
});

test("applyAgendaConfirmToReviewAndWatchProperty handles resolvedMeta: null safely", () => {
  const revNullMeta = { tier: "1", tierConfirmed: false };
  const wpNullMeta = { id: "wl-null-meta", parcelId: "0111111111111", hcadAccount: "0111111111111", tier: "2" };
  const confirmNullRes = applyAgendaConfirmToReviewAndWatchProperty({
    review: revNullMeta,
    platItem: { app: "2026-9901", hcad: "0111111111111" },
    existing: wpNullMeta,
    tier: "1",
    explicitConfirm: true,
    resolvedMeta: null,
    agendaOwnParcelId: "0111111111111",
  });
  assert.equal(confirmNullRes.tierConfirmedFlipped, true);
  assert.equal(wpNullMeta.tier, "1");
});

test("applyPublishedOverrideYearSyncToStores enforces single-HCAD Agenda/Watchlist symmetry and allDemolished hcadIds coverage", async (t) => {
  const campusCloud = normalizeParcelRecord({
    parcel_id: "CAMPUS:ST_LUKE",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    year_built: 1920,
  });
  const multiCloud = normalizeParcelRecord({
    parcel_id: "0111111111111",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    year_built: 1920,
  });

  await t.test("unparceled Agenda plat publishing single-HCAD vacant override preserves CAMPUS:ST_LUKE 1920", () => {
    const unparceledPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: true },
      store: {
        capturedIt: { app: "2026-500", _cycleKey: "2026-12-03", hcad: "" },
        activeRev: { parcelId: "CAMPUS:ST_LUKE", hcad: "" },
        targetWp: null,
      },
      parcelContext: { targetParcelId: "CAMPUS:ST_LUKE", rawCloudParcel: campusCloud },
    });
    assert.equal(unparceledPlan.patchPayload.year_built, 1920);
  });

  await t.test("multi-HCAD Agenda plat single-HCAD annex publish preserves cloud, activeRev, and linked targetWp at 1920", () => {
    const activeRev = { hcad: "0111111111111, 0222222222222", yearBuilt: "1920" };
    const linkedWp = { id: "wl-multi-linked", parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222", yearBuilt: "1920", yearClearedByHuman: false };
    const annexPlan = applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0111111111111",
        isVacant: false,
        suggestedYearBuilt: "1965",
        postSiteDemo: { hcadIds: ["0111111111111", "0222222222222"], demolishedIds: [], allDemolished: false, oldestRemainingYear: 0 },
        publishNowIso: "2026-12-05T10:00:00Z",
      },
      store: {
        capturedIt: { app: "2026-501", _cycleKey: "2026-12-03", hcad: "0111111111111, 0222222222222" },
        activeRev,
        targetWp: linkedWp,
      },
      parcelContext: { targetWpCompatible: true, agendaOwnParcelId: "0111111111111", targetParcelId: "0111111111111", rawCloudParcel: multiCloud },
    });
    assert.equal(annexPlan.patchPayload.year_built, 1920);
    assert.equal(annexPlan.reviewChanged, false);
    assert.equal(annexPlan.watchChanged, false);
    assert.equal(activeRev.yearBuilt, "1920");
    assert.equal(linkedWp.yearBuilt, "1920");
  });

  await t.test("multi-HCAD Agenda plat single-HCAD vacant publish preserves cloud, activeRev, and linked targetWp at 1920", () => {
    const activeRev = { hcad: "0111111111111, 0222222222222", yearBuilt: "1920" };
    const linkedWp = { id: "wl-multi-linked", parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222", yearBuilt: "1920", yearClearedByHuman: false };
    const vacantPlan = applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0111111111111",
        isVacant: true,
        postSiteDemo: { hcadIds: ["0111111111111", "0222222222222"], demolishedIds: ["0111111111111"], allDemolished: false, oldestRemainingYear: 0 },
        publishNowIso: "2026-12-05T10:01:00Z",
      },
      store: {
        capturedIt: { app: "2026-501", _cycleKey: "2026-12-03", hcad: "0111111111111, 0222222222222" },
        activeRev,
        targetWp: linkedWp,
      },
      parcelContext: { targetWpCompatible: true, agendaOwnParcelId: "0111111111111", targetParcelId: "0111111111111", rawCloudParcel: multiCloud },
    });
    assert.equal(vacantPlan.patchPayload.year_built, 1920);
    assert.equal(activeRev.yearBuilt, "1920");
    assert.equal(linkedWp.yearBuilt, "1920");
  });

  await t.test("proven demolition of oldest lot with unknown sibling year unsets cloud, activeRev, and linkedWp to ''", () => {
    const activeRev = { hcad: "0111111111111, 0222222222222", yearBuilt: "1920" };
    const linkedWp = { id: "wl-multi-linked", parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222", yearBuilt: "1920", yearClearedByHuman: false };
    const provenDemoPlan = applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0111111111111",
        isVacant: true,
        postSiteDemo: {
          hcadIds: ["0111111111111", "0222222222222"],
          demolishedIds: ["0111111111111"],
          demolishedYears: [1920],
          allDemolished: false,
          oldestRemainingYear: 0,
        },
        publishNowIso: "2026-12-05T10:02:00Z",
      },
      store: {
        capturedIt: { app: "2026-501", _cycleKey: "2026-12-03", hcad: "0111111111111, 0222222222222" },
        activeRev,
        targetWp: linkedWp,
      },
      parcelContext: { targetWpCompatible: true, agendaOwnParcelId: "0111111111111", targetParcelId: "0111111111111", rawCloudParcel: multiCloud },
    });
    assert.equal(provenDemoPlan.patchPayload.year_built, "");
    assert.equal(activeRev.yearBuilt, "");
    assert.equal(linkedWp.yearBuilt, "");
  });

  await t.test("Watchlist allDemolished with second lot vacant via parcelBreakdown clears cloud and Watchlist to 0", () => {
    const breakdownWp = {
      id: "wl-breakdown-demo",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111, 0222222222222",
      yearBuilt: "1920",
      yearClearedByHuman: false,
    };
    const allDemoBreakdownPlan = applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0111111111111",
        isVacant: true,
        postSiteDemo: {
          hcadIds: ["0111111111111", "0222222222222"],
          demolishedIds: ["0111111111111"],
          allDemolished: true,
          oldestRemainingYear: 0,
        },
      },
      store: { targetWp: breakdownWp },
      parcelContext: { targetWpCompatible: true, watchAssessParcelId: "0111111111111", targetParcelId: "0111111111111", rawCloudParcel: multiCloud },
    });
    assert.equal(allDemoBreakdownPlan.patchPayload.year_built, 0);
    assert.equal(breakdownWp.yearClearedByHuman, true);
  });
});

test("resolveSafeAgendaCloudPatchYear preserves narrower cloud years on HCAD expansion and decade-backed CAMPUS:* rows", async (t) => {
  await t.test("preserves narrower standing cloud year against blank or newer unverified Atlas fallbacks on HCAD expansion", () => {
    const narrowerCloud = normalizeParcelRecord({
      parcel_id: "0111111111111",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111",
      year_built: 1920,
    });
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-900", hcad: "" },
        review: { hcad: "0111111111111, 0222222222222" },
        assessment: { parcelId: "0111111111111", rawCloudParcel: narrowerCloud },
        patchYear: "",
      }),
      1920
    );
    // Newer unverified Atlas fallback (1985) preserves verified narrower cloud year 1920
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-900", hcad: "0111111111111", atlas: { earliestYearBuilt: 1985 } },
        review: { hcad: "0111111111111, 0222222222222", yearBuilt: "", humanEditedFields: ["hcad"] },
        assessment: { parcelId: "0111111111111", rawCloudParcel: narrowerCloud },
        patchYear: 1985,
      }),
      1920
    );
    // Older sibling fallback (1910), explicit human year edit (1985), or demolition clear (0) still apply
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-900", hcad: "0111111111111" },
        review: { hcad: "0111111111111, 0222222222222", yearBuilt: "" },
        assessment: { parcelId: "0111111111111", rawCloudParcel: narrowerCloud },
        patchYear: 1910,
      }),
      1910
    );
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-900", hcad: "0111111111111" },
        review: { hcad: "0111111111111, 0222222222222", yearBuilt: "1985" },
        assessment: { parcelId: "0111111111111", rawCloudParcel: narrowerCloud },
        patchYear: 1985,
      }),
      1985
    );
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-900", hcad: "0111111111111" },
        review: { hcad: "0111111111111, 0222222222222", yearBuilt: "", humanEditedFields: ["yearBuilt"] },
        assessment: { parcelId: "0111111111111", rawCloudParcel: narrowerCloud },
        patchYear: 0,
      }),
      0
    );
    // Intentional unset ("") when cloud row already covers both HCADs stays ""
    const fullCloud = normalizeParcelRecord({
      parcel_id: "0111111111111",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222",
      year_built: 1925,
    });
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-900", hcad: "0111111111111, 0222222222222" },
        review: { hcad: "0111111111111, 0222222222222" },
        assessment: { parcelId: "0111111111111", rawCloudParcel: fullCloud },
        patchYear: "",
      }),
      ""
    );
  });

  await t.test("preserves unset CAMPUS:* cloud row backed by decade Watchlist dossier ('1920s') against newer single-lot Agenda year", () => {
    const unsetCampusCloud = normalizeParcelRecord({
      parcel_id: "CAMPUS:ST_THOMAS",
      hcad_num: "0011111111111",
      related_hcads: "0011111111111; 0022222222222",
      year_built: "",
    });
    const decadeCampusWp = {
      parcelId: "CAMPUS:ST_THOMAS",
      hcadAccount: "0011111111111, 0022222222222",
      yearBuilt: "1920s",
      yearClearedByHuman: false,
    };
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-601", hcad: "0022222222222" },
        review: { yearBuilt: "1985" },
        assessment: { parcelId: "CAMPUS:ST_THOMAS", rawCloudParcel: unsetCampusCloud },
        patchYear: 1985,
        linkedWatchProp: decadeCampusWp,
      }),
      ""
    );
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-601", hcad: "0022222222222" },
        review: { yearBuilt: "1910" },
        assessment: { parcelId: "CAMPUS:ST_THOMAS", rawCloudParcel: unsetCampusCloud },
        patchYear: 1910,
        linkedWatchProp: decadeCampusWp,
      }),
      1910
    );
    // Explicitly cleared CAMPUS:* cloud row (0) still allows standing-year restoration
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-601", hcad: "0022222222222" },
        review: { yearBuilt: "1985" },
        assessment: { parcelId: "CAMPUS:ST_THOMAS", rawCloudParcel: { ...unsetCampusCloud, year_built: 0 } },
        patchYear: 1985,
        linkedWatchProp: decadeCampusWp,
      }),
      1985
    );
  });

  await t.test("protects unseeded non-campus multi-HCAD Watchlist dossiers against zero-HCAD Agenda clears and newer years", () => {
    const multiNonCampusWp = {
      parcelId: "0111111111111",
      campusGroupId: "",
      hcadAccount: "0111111111111, 0222222222222",
      yearBuilt: "1925",
      yearClearedByHuman: false,
    };
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-300", hcad: "" },
        review: { yearBuilt: "", humanEditedFields: ["yearBuilt"] },
        assessment: { parcelId: "0111111111111", rawCloudParcel: null },
        patchYear: 0,
        linkedWatchProp: multiNonCampusWp,
      }),
      1925
    );
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-300", hcad: "" },
        review: { yearBuilt: "1960" },
        assessment: { parcelId: "0111111111111", rawCloudParcel: null },
        patchYear: 1960,
        linkedWatchProp: multiNonCampusWp,
      }),
      1925
    );
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-300", hcad: "" },
        review: { yearBuilt: "1910" },
        assessment: { parcelId: "0111111111111", rawCloudParcel: null },
        patchYear: 1910,
        linkedWatchProp: multiNonCampusWp,
      }),
      1910
    );
    const decadeNonCampusWp = { ...multiNonCampusWp, yearBuilt: "1920s" };
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-300", hcad: "" },
        review: { yearBuilt: "1960" },
        assessment: { parcelId: "0111111111111", rawCloudParcel: null },
        patchYear: 1960,
        linkedWatchProp: decadeNonCampusWp,
      }),
      ""
    );
    // Hydrated unset non-campus multi-HCAD cloud row backed by decade Watchlist dossier also preserves ""
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-300", hcad: "" },
        review: { yearBuilt: "1985", humanEditedFields: ["yearBuilt"] },
        assessment: {
          parcelId: "0111111111111",
          rawCloudParcel: {
            parcel_id: "0111111111111",
            hcad_num: "0111111111111",
            related_hcads: "0111111111111; 0222222222222",
            year_built: "",
          },
        },
        patchYear: 1985,
        linkedWatchProp: decadeNonCampusWp,
      }),
      ""
    );
  });
});

test("non-campus single-lot Watchlist dossier indexed under CAMPUS:* cannot wipe or overwrite CAMPUS:*.year_built", async (t) => {
  const campusCloud = normalizeParcelRecord({
    parcel_id: "CAMPUS:ST_THOMAS",
    hcad_num: "0011111111111",
    related_hcads: "0011111111111; 0022222222222",
    primary_address: "100 Campus Way",
    year_built: 1920,
  });
  const parcelsById = new Map([["CAMPUS:ST_THOMAS", campusCloud]]);
  const campusIndex = buildCampusParcelIndex([campusCloud]);
  const nonCampusSingleWatch = {
    id: "plat-2026-500",
    parcelId: "0022222222222",
    campusGroupId: "",
    hcadAccount: "0022222222222",
    address: "200 Lot B St",
    tier: "1",
    yearBuilt: "",
    yearClearedByHuman: true,
  };

  await t.test("Watchlist-only cloud patch returns null instead of wiping CAMPUS:ST_THOMAS to 0", () => {
    const plan = planWatchlistOnlyCloudParcelPatch({
      saved: nonCampusSingleWatch,
      yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 0 },
      watchParcelAssess: { parcelId: "CAMPUS:ST_THOMAS", rawCloudParcel: campusCloud, parcel: campusCloud },
      campusIndex,
    });
    assert.equal(plan, null);
  });

  await t.test("linked single-lot Agenda review sync updates matching lot review while preserving CAMPUS:ST_THOMAS.year_built = 1920", () => {
    const cycles = {
      "2026-10-15": {
        items: [{ app: "2026-500", hcad: "0022222222222", atlas: { primaryAddress: "200 Lot B St" } }],
        reviews: { "2026-500": { hcad: "0022222222222", tier: "2", yearBuilt: "1995" } },
      },
    };
    const saveRes = syncWatchlistPropertySaveToCycles({
      saved: nonCampusSingleWatch,
      yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 0, transitionArgs: { mode: "clear" } },
      watchOwnParcelId: "CAMPUS:ST_THOMAS",
      prevParcelId: "CAMPUS:ST_THOMAS",
      cycles,
      cycleOrder: ["2026-10-15"],
      campusIndex,
      resolveAgendaContext: createTestAgendaContextResolver(cycles, { parcelsById, campusIndex }),
    });
    assert.equal(cycles["2026-10-15"].reviews["2026-500"].cloudYearCleared, true);
    assert.deepEqual(
      saveRes.resolveReviewSyncOptions({ cycleKey: "2026-10-15", appNo: "2026-500" }),
      { includeWatchProp: true, overridePatchYear: 1920 }
    );
  });
});

test("syncWatchlistPropertySaveToCycles tracks CAMPUS:* dossiers with empty hcadAccount in narrowerAgendaSyncedParcelIds", () => {
  const campusCloud = normalizeParcelRecord({
    parcel_id: "CAMPUS:ST_LUKE",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    primary_address: "100 OLD CAMPUS DR",
    year_built: 1920,
  });
  const parcelsById = new Map([["CAMPUS:ST_LUKE", campusCloud]]);
  const campusIndex = buildCampusParcelIndex([campusCloud]);
  const cycles = {
    "2026-10-15": {
      items: [{ app: "2026-300", hcad: "0111111111111", atlas: { primaryAddress: "100 LOT A ST" } }],
      reviews: { "2026-300": { hcad: "0111111111111", tier: "2" } },
    },
  };
  const saved = {
    id: "wl-campus-addr",
    parcelId: "CAMPUS:ST_LUKE",
    campusGroupId: "CAMPUS:ST_LUKE",
    hcadAccount: "",
    appNo: "2026-300",
    address: "200 NEW CAMPUS BLVD",
    tier: "1",
    yearBuilt: "1920",
  };
  const saveRes = syncWatchlistPropertySaveToCycles({
    saved,
    yearPlan: { watchYearInputChanged: false, shouldSyncParcel: false },
    watchOwnParcelId: "CAMPUS:ST_LUKE",
    cycles,
    cycleOrder: ["2026-10-15"],
    campusIndex,
    resolveAgendaContext: createTestAgendaContextResolver(cycles, { parcelsById, campusIndex }),
  });
  assert.equal(saveRes.narrowerAgendaSyncedParcelIds.has("CAMPUS:ST_LUKE"), true);
  const watchOnlyPlan = planWatchlistOnlyCloudParcelPatch({
    saved,
    yearPlan: { shouldSyncParcel: false },
    watchParcelAssess: { parcelId: "CAMPUS:ST_LUKE", rawCloudParcel: campusCloud, parcel: campusCloud },
    syncedParcelIds: new Set(["CAMPUS:ST_LUKE"]),
    narrowerAgendaSyncedParcelIds: saveRes.narrowerAgendaSyncedParcelIds,
    campusIndex,
  });
  assert.ok(watchOnlyPlan);
  assert.equal(watchOnlyPlan.patch.primary_address, "200 NEW CAMPUS BLVD");
});

test("applyOptimisticParcelCacheUpdate enforces timestamp monotonicity, HCAD expansion, undefined-year preservation, and atomic campusIndex rebuild", () => {
  const initialRow = normalizeParcelRecord({
    parcel_id: "CAMPUS:ALPHA",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111",
    primary_address: "100 Main St",
    year_built: 1955,
    updated_at: "2026-12-05T10:00:00Z",
  });
  const parcelsById = new Map([["CAMPUS:ALPHA", initialRow]]);
  const initialIndex = buildCampusParcelIndex([initialRow]);

  // No-op with older timestamp keeps existing index reference
  const noopRes = applyOptimisticParcelCacheUpdate({
    parcelsById,
    parcelId: "CAMPUS:ALPHA",
    patch: { hcad_num: "0111111111111", related_hcads: "0111111111111", primary_address: "100 Main St", year_built: 1955 },
    updateYear: true,
    updatedAt: "2026-12-01T00:00:00Z",
    currentCampusIndex: initialIndex,
  });
  assert.equal(noopRes.changed, false);
  assert.equal(noopRes.campusIndex, initialIndex);

  // updateYear: true with omitted patch.year_built preserves existing cached year_built
  const omitYearRes = applyOptimisticParcelCacheUpdate({
    parcelsById,
    parcelId: "CAMPUS:ALPHA",
    patch: { primary_address: "102 Main St" },
    updateYear: true,
    updatedAt: "2026-12-05T10:30:00Z",
    currentCampusIndex: initialIndex,
  });
  assert.equal(omitYearRes.changed, true);
  assert.equal(parcelsById.get("CAMPUS:ALPHA").year_built, 1955);

  // Expanding related_hcads updates cache and rebuilds campusIndex atomically
  const expandRes = applyOptimisticParcelCacheUpdate({
    parcelsById,
    parcelId: "CAMPUS:ALPHA",
    patch: { hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", primary_address: "100 Main St", year_built: 1920 },
    updateYear: true,
    updatedAt: "2026-12-05T11:00:00Z",
    currentCampusIndex: initialIndex,
  });
  assert.equal(expandRes.changed, true);
  assert.equal(expandRes.membershipChanged, true);
  assert.equal(parcelsById.get("CAMPUS:ALPHA").related_hcads, "0111111111111; 0222222222222");
  assert.equal(parcelsById.get("CAMPUS:ALPHA").year_built, 1920);
  assert.equal(parcelsById.get("CAMPUS:ALPHA").updated_at, "2026-12-05T11:00:00Z");
  assert.equal(expandRes.campusIndex.byMemberHcad.get("0222222222222"), "CAMPUS:ALPHA");
});

test("unhydrated CAMPUS:* circa standing year is preserved across resolveSafeAgendaCloudPatchYear and override publishes", () => {
  const circaCampusWp = {
    id: "wl-campus-circa",
    parcelId: "CAMPUS:ST_LUKE",
    hcadAccount: "0111111111111, 0222222222222",
    yearBuilt: "c. 1920",
    yearClearedByHuman: false,
  };
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: { app: "2026-502", hcad: "0111111111111" },
      review: { hcad: "0111111111111" },
      assessment: { parcelId: "CAMPUS:ST_LUKE", rawCloudParcel: null },
      patchYear: 1965,
      linkedWatchProp: circaCampusWp,
    }),
    1920
  );
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: { app: "2026-502", hcad: "0111111111111" },
      review: { hcad: "0111111111111" },
      assessment: { parcelId: "CAMPUS:ST_LUKE", rawCloudParcel: null },
      patchYear: 0,
      linkedWatchProp: circaCampusWp,
    }),
    1920
  );

  const unhydratedCircaPlan = applyPublishedOverrideYearSyncToStores({
    override: { hcadNum: "0111111111111", isVacant: false, suggestedYearBuilt: "1965" },
    store: { targetWp: circaCampusWp },
    parcelContext: { targetWpCompatible: true, watchAssessParcelId: "CAMPUS:ST_LUKE", targetParcelId: "CAMPUS:ST_LUKE", rawCloudParcel: null },
  });
  assert.equal(unhydratedCircaPlan.patchPayload.year_built, 1920);
  assert.equal(circaCampusWp.yearBuilt, "c. 1920");
});

test("override publishes isolate non-campus Watchlist dossiers, multi-HCAD Agenda reviews, and campusIndex-only campuses", async (t) => {
  await t.test("Watchlist-mode publish on non-campus single-lot card under CAMPUS:* updates targetWp without inheriting sibling year", () => {
    const campusCloud = normalizeParcelRecord({
      parcel_id: "CAMPUS:RICE",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222",
      year_built: 1912,
    });
    const nonCampusCard = {
      id: "wl-rice-lot-b",
      parcelId: "0222222222222",
      campusGroupId: "",
      hcadAccount: "0222222222222",
      yearBuilt: "1955",
      yearClearedByHuman: false,
    };
    const vacantPlan = applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0222222222222",
        isVacant: true,
        postSiteDemo: { hcadIds: ["0222222222222"], demolishedIds: ["0222222222222"], allDemolished: true, oldestRemainingYear: 0 },
      },
      store: { targetWp: nonCampusCard },
      parcelContext: { targetWpCompatible: true, watchAssessParcelId: "CAMPUS:RICE", targetParcelId: "CAMPUS:RICE", rawCloudParcel: campusCloud },
    });
    assert.equal(nonCampusCard.yearBuilt, "");
    assert.equal(nonCampusCard.yearClearedByHuman, true);
    assert.equal(vacantPlan.patchPayload.year_built, 1912);

    const twoLotCloud = normalizeParcelRecord({
      parcel_id: "0111111111111",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222; 0333333333333",
      year_built: 1910,
    });
    const twoLotWatch = {
      id: "wl-two-of-three",
      parcelId: "0111111111111",
      campusGroupId: "",
      hcadAccount: "0111111111111, 0222222222222",
      yearBuilt: "1955",
      yearClearedByHuman: false,
    };
    const standingPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0222222222222", isVacant: false, suggestedYearBuilt: "1940" },
      store: { targetWp: twoLotWatch },
      parcelContext: { targetWpCompatible: true, watchAssessParcelId: "0111111111111", targetParcelId: "0111111111111", rawCloudParcel: twoLotCloud },
    });
    assert.equal(twoLotWatch.yearBuilt, "1940");
    assert.equal(standingPlan.patchPayload.year_built, 1910);
  });

  await t.test("Agenda-mode publish on 2-lot plat inside 3-lot CAMPUS:* updates activeRev without being blocked by external Lot C", () => {
    const campusCloud = normalizeParcelRecord({
      parcel_id: "CAMPUS:C1",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222; 0333333333333",
      year_built: 1910,
    });
    const plat = { app: "2026-800", hcad: "0111111111111, 0222222222222", _cycleKey: "2026-10-15" };
    const revDemo = { hcad: "0111111111111, 0222222222222", yearBuilt: "1920" };
    const demoPlan = applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0111111111111",
        isVacant: true,
        postSiteDemo: {
          hcadIds: ["0111111111111", "0222222222222"],
          demolishedIds: ["0111111111111"],
          demolishedYears: [1920],
          allDemolished: false,
          oldestRemainingYear: 1955,
        },
      },
      store: { capturedIt: plat, activeRev: revDemo },
      parcelContext: { targetParcelId: "CAMPUS:C1", agendaOwnParcelId: "CAMPUS:C1", rawCloudParcel: campusCloud },
    });
    assert.equal(revDemo.yearBuilt, "1955");
    assert.equal(demoPlan.reviewChanged, true);
    assert.equal(demoPlan.patchPayload.year_built, 1910);

    const revOlder = { hcad: "0111111111111, 0222222222222", yearBuilt: "1955" };
    const olderPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0222222222222", isVacant: false, suggestedYearBuilt: "1940" },
      store: { capturedIt: plat, activeRev: revOlder },
      parcelContext: { targetParcelId: "CAMPUS:C1", agendaOwnParcelId: "CAMPUS:C1", rawCloudParcel: campusCloud },
    });
    assert.equal(revOlder.yearBuilt, "1940");
    assert.equal(olderPlan.reviewChanged, true);
    assert.equal(olderPlan.patchPayload.year_built, 1910);
  });

  await t.test("explicit CAMPUS:* Watchlist dossier with partial local hcadAccount uses campusIndex when rawCloudParcel is null", () => {
    const campusIndex = buildCampusParcelIndex([
      normalizeParcelRecord({
        parcel_id: "CAMPUS:CHURCH",
        hcad_num: "0111111111111",
        related_hcads: "0111111111111; 0222222222222",
      }),
    ]);
    const campusWp = {
      id: "wl-church",
      parcelId: "CAMPUS:CHURCH",
      campusGroupId: "CAMPUS:CHURCH",
      hcadAccount: "0111111111111",
      yearBuilt: "1920",
      yearClearedByHuman: false,
    };
    const plan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: false, suggestedYearBuilt: "1965" },
      store: { targetWp: campusWp },
      parcelContext: {
        targetWpCompatible: true,
        watchAssessParcelId: "CAMPUS:CHURCH",
        targetParcelId: "CAMPUS:CHURCH",
        rawCloudParcel: null,
        campusIndex,
      },
    });
    assert.equal(campusWp.yearBuilt, "1920");
    assert.equal(plan.watchChanged, false);
    assert.equal(plan.patchPayload.year_built, 1920);
  });

  await t.test("blank-year multi-HCAD Watchlist and Agenda records are not cleared to 0 on single-lot vacant publish", () => {
    const blankMultiWp = {
      id: "wl-blank-multi",
      parcelId: "0111111000001",
      hcadAccount: "0111111000001, 0111111000002",
      yearBuilt: "",
      yearClearedByHuman: false,
    };
    const blankWatchPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111000002", isVacant: true, postSiteDemo: null },
      store: { capturedIt: null, targetWp: blankMultiWp },
      parcelContext: {
        targetWpCompatible: true,
        watchAssessParcelId: "0111111000001",
        rawCloudParcel: { parcel_id: "0111111000001", hcad_num: "0111111000001", year_built: "" },
      },
    });
    assert.equal(blankWatchPlan.patchPayload.year_built, "");
    assert.equal(blankWatchPlan.watchChanged, false);
    assert.equal(blankMultiWp.yearClearedByHuman, false);

    const blankMultiRev = { yearBuilt: "", humanEditedFields: [] };
    const blankAgendaPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111000002", isVacant: true, postSiteDemo: null },
      store: {
        capturedIt: { app: "2026-8801", hcad: "0111111000001, 0111111000002" },
        activeRev: blankMultiRev,
      },
      parcelContext: {
        agendaOwnParcelId: "0111111000001",
        targetParcelId: "0111111000001",
        rawCloudParcel: { parcel_id: "0111111000001", hcad_num: "0111111000001", year_built: "" },
      },
    });
    assert.equal(blankAgendaPlan.patchPayload.year_built, "");
    assert.equal(blankAgendaPlan.reviewChanged, false);
    assert.equal(blankMultiRev.cloudYearCleared, undefined);
  });

  await t.test("unparceled Agenda publish respects compatible non-campus multi-HCAD Watchlist floor and explicit undefined keys", () => {
    const multiDecadeWp = {
      id: "wl-multi-unparceled",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111, 0222222222222",
      yearBuilt: "1920s",
      yearClearedByHuman: false,
    };
    const unparceledDecadePlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: false, suggestedYearBuilt: "1965", publishNowIso: undefined },
      store: { capturedIt: { app: "2026-9509", hcad: "" }, activeRev: {}, targetWp: multiDecadeWp },
      parcelContext: {
        targetWpCompatible: true,
        agendaOwnParcelId: "UNPARCELED:APP_2026_9509",
        targetParcelId: "0111111111111",
        rawCloudParcel: {
          parcel_id: "0111111111111",
          hcad_num: "0111111111111",
          related_hcads: "0111111111111; 0222222222222",
          year_built: "",
        },
      },
    });
    assert.equal(unparceledDecadePlan.allowWatchYearSync, false);
    assert.equal(unparceledDecadePlan.patchPayload.year_built, "");

    const unhydratedMultiWp = { ...multiDecadeWp, yearBuilt: "1920" };
    const unhydratedVacantPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: true },
      store: { capturedIt: { app: "2026-9509", hcad: "" }, activeRev: {}, targetWp: unhydratedMultiWp },
      parcelContext: {
        targetWpCompatible: true,
        agendaOwnParcelId: "UNPARCELED:APP_2026_9509",
        targetParcelId: "0111111111111",
        rawCloudParcel: null,
      },
    });
    assert.equal("year_built" in unhydratedVacantPlan.patchPayload, false);
  });
});

test("syncWatchlistPropertySaveToCycles routes synced Agenda review.parcelId through resolvePersistedParcelId without persisting CAMPUS:*", () => {
  const campusRow = normalizeParcelRecord({
    parcel_id: "CAMPUS:FOO",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111",
    year_built: 1930,
  });
  const parcelsById = new Map([["CAMPUS:FOO", campusRow]]);
  const campusIndex = buildCampusParcelIndex([campusRow]);
  const cycles = {
    "2026-10-15": {
      items: [{ app: "2026-700", hcad: "0111111111111", atlas: { primaryAddress: "100 Main St" } }],
      reviews: { "2026-700": { parcelId: "0111111111111", hcad: "0111111111111", tier: "2" } },
    },
  };
  syncWatchlistPropertySaveToCycles({
    saved: {
      id: "wl-foo",
      parcelId: "0111111111111",
      campusGroupId: "",
      hcadAccount: "0111111111111",
      address: "100 Main St",
      tier: "1",
      yearBuilt: "1930",
    },
    yearPlan: { watchYearInputChanged: false, shouldSyncParcel: false },
    watchOwnParcelId: "CAMPUS:FOO",
    cycles,
    cycleOrder: ["2026-10-15"],
    campusIndex,
    resolveAgendaContext: createTestAgendaContextResolver(cycles, { parcelsById, campusIndex }),
  });
  assert.equal(cycles["2026-10-15"].reviews["2026-700"].parcelId, "0111111111111");
});

test("resolveSafeAgendaCloudPatchYear advances past a demolished narrower cloud parcel when siteDemo proves all cloud members demolished", () => {
  const narrowerCloud = {
    parcel_id: "0111111111111",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111",
    year_built: 1920,
  };
  const multiPlat = { app: "2026-500", hcad: "0111111111111, 0222222222222" };
  const partialSiteDemo = {
    hcadIds: ["0111111111111", "0222222222222"],
    demolishedIds: ["0111111111111"],
    demolishedYears: [1920],
    anyDemolished: true,
    allDemolished: false,
    oldestRemainingYear: 1955,
  };
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: multiPlat,
      review: { tier: "2" },
      assessment: { parcelId: "0111111111111", rawCloudParcel: narrowerCloud },
      patchYear: 1955,
      siteDemo: partialSiteDemo,
    }),
    1955
  );
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: multiPlat,
      review: { tier: "2" },
      assessment: { parcelId: "0111111111111", rawCloudParcel: narrowerCloud },
      patchYear: "",
      siteDemo: { ...partialSiteDemo, oldestRemainingYear: 0 },
    }),
    ""
  );
  // Without demolition proof on the narrower lot, standing 1920 stays preserved (including against unverified 0)
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: multiPlat,
      review: { tier: "2" },
      assessment: { parcelId: "0111111111111", rawCloudParcel: narrowerCloud },
      patchYear: 1955,
      siteDemo: { anyDemolished: false, demolishedIds: [] },
    }),
    1920
  );
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: multiPlat,
      review: { tier: "2" },
      assessment: { parcelId: "0111111111111", rawCloudParcel: narrowerCloud },
      patchYear: 0,
      siteDemo: { anyDemolished: true, demolishedIds: ["0222222222222"] },
    }),
    1920
  );
  // Explicit human clear still writes 0
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: multiPlat,
      review: { tier: "2", cloudYearCleared: true },
      assessment: { parcelId: "0111111111111", rawCloudParcel: narrowerCloud },
      patchYear: 0,
      siteDemo: { anyDemolished: false, demolishedIds: [] },
    }),
    0
  );
});

test("resolveSafeParcelCloudWriteFields preserves shared CAMPUS/multi-HCAD cloud addresses and prefers cloud over unverified atlas", () => {
  const campusCloud = {
    parcel_id: "CAMPUS:ST_LUKE",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    primary_address: "3471 Westheimer Rd",
  };
  assert.equal(
    resolveSafeParcelCloudWriteFields({
      platItem: { app: "2026-9501", hcad: "0222222222222", atlas: { primaryAddress: "2100 Edloe St" } },
      review: { hcad: "0222222222222", address: "2100 Edloe St" },
      assessment: { parcelId: "CAMPUS:ST_LUKE", rawCloudParcel: campusCloud, parcel: { primary_address: "2100 Edloe St" } },
    }).patchFields.primary_address,
    "3471 Westheimer Rd"
  );
  // Single-lot parcel with blank review.address prefers established cloud address over atlas fallback
  const singleCloud = {
    parcel_id: "0111111111111",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111",
    primary_address: "100 Verified Main St",
  };
  assert.equal(
    resolveSafeParcelCloudWriteFields({
      platItem: { app: "2026-9502", hcad: "0111111111111", atlas: { primaryAddress: "100 Raw Atlas St" } },
      review: { hcad: "0111111111111", address: "" },
      assessment: { parcelId: "0111111111111", rawCloudParcel: singleCloud, parcel: { primary_address: "100 Raw Atlas St" } },
    }).patchFields.primary_address,
    "100 Verified Main St"
  );
  // Explicit single-lot review.address updates single-lot parcel address
  assert.equal(
    resolveSafeParcelCloudWriteFields({
      platItem: { app: "2026-9502", hcad: "0111111111111", atlas: { primaryAddress: "100 Raw Atlas St" } },
      review: { hcad: "0111111111111", address: "102 Edited Main St" },
      assessment: { parcelId: "0111111111111", rawCloudParcel: singleCloud, parcel: {} },
    }).patchFields.primary_address,
    "102 Edited Main St"
  );
});

test("planWatchlistOnlyCloudParcelPatch emits metadata-only patch for unseeded explicit CAMPUS:* after narrower Agenda sync", () => {
  const plan = planWatchlistOnlyCloudParcelPatch({
    saved: {
      id: "wl-campus-unseeded",
      parcelId: "CAMPUS:NEW",
      campusGroupId: "CAMPUS:NEW",
      hcadAccount: "0111111111111, 0222222222222",
      address: "200 Campus Blvd",
      yearBuilt: "1920s",
    },
    yearPlan: { shouldSyncParcel: false, watchYearInputChanged: false, nextParcelYear: "" },
    watchParcelAssess: {
      parcelId: "CAMPUS:NEW",
      rawCloudParcel: null,
      parcel: {
        hcad_num: "0111111111111",
        related_hcads: "0111111111111; 0222222222222",
        primary_address: "200 Campus Blvd",
      },
    },
    syncedParcelIds: new Set(["CAMPUS:NEW"]),
    narrowerAgendaSyncedParcelIds: new Set(["CAMPUS:NEW"]),
  });
  assert.ok(plan);
  assert.equal(plan.patch.related_hcads, "0111111111111; 0222222222222");
  assert.equal(plan.patch.primary_address, "200 Campus Blvd");
  assert.equal("year_built" in plan.patch, false);
});

test("planWatchlistOnlyCloudParcelPatch preserves rawCloud.primary_address when unioning onto a cloud row with uncovered siblings", () => {
  const rawCloud = {
    parcel_id: "0111111111111",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    primary_address: "100 Main St",
    year_built: 1920,
  };
  const plan = planWatchlistOnlyCloudParcelPatch({
    saved: {
      id: "wl-overlap-addr",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111, 0333333333333",
      address: "300 Oak Ave",
      yearBuilt: "1960",
    },
    yearPlan: { shouldSyncParcel: true, nextParcelYear: 1960, watchYearInputChanged: true },
    watchParcelAssess: {
      parcelId: "0111111111111",
      rawCloudParcel: rawCloud,
      parcel: { hcad_num: "0111111111111", related_hcads: rawCloud.related_hcads, primary_address: "100 Main St" },
    },
    syncedParcelIds: new Set(),
  });
  assert.ok(plan);
  assert.equal(plan.patch.primary_address, "100 Main St");
  assert.equal(plan.patch.year_built, 1920);
  assert.equal(plan.patch.related_hcads, "0111111111111; 0222222222222; 0333333333333");
});

test("single-lot Watchlist year edits and Watchlist-mode override publishes preserve humanEditedFields lock across wider cloud reloads", () => {
  const campusRow = normalizeParcelRecord({
    parcel_id: "CAMPUS:RICE",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    year_built: 1925,
    updated_at: "2026-12-01T00:00:00Z",
  });
  const parcelsById = new Map([["CAMPUS:RICE", campusRow]]);
  const campusIndex = buildCampusParcelIndex([campusRow]);
  const cycles = {
    "2026-10-15": {
      items: [{ app: "2026-100", hcad: "0111111111111", atlas: { primaryAddress: "100 Lot A St" } }],
      reviews: {
        "2026-100": {
          parcelId: "0111111111111",
          hcad: "0111111111111",
          tier: "2",
          yearBuilt: "1960",
          updated: "2026-12-02T00:00:00Z",
        },
      },
    },
  };
  const savedWp = {
    id: "wl-single-in-campus",
    parcelId: "0111111111111",
    campusGroupId: "",
    hcadAccount: "0111111111111",
    address: "100 Lot A St",
    tier: "2",
    yearBuilt: "1955",
  };
  syncWatchlistPropertySaveToCycles({
    saved: savedWp,
    yearPlan: {
      watchYearInputChanged: true,
      shouldSyncParcel: true,
      nextParcelYear: 1955,
      transitionArgs: { mode: "set", yearText: "1955" },
    },
    watchOwnParcelId: "CAMPUS:RICE",
    cycles,
    cycleOrder: ["2026-10-15"],
    nowIso: "2026-12-05T10:00:00Z",
    campusIndex,
    resolveAgendaContext: createTestAgendaContextResolver(cycles, { parcelsById, campusIndex }),
  });
  const rev = cycles["2026-10-15"].reviews["2026-100"];
  assert.equal(rev.yearBuilt, "1955");
  assert.ok(rev.humanEditedFields.includes("yearBuilt"));
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: rev,
      rawCloudParcel: campusRow,
      reviewHcads: ["0111111111111"],
    }),
    false
  );
  assert.equal(rev.yearBuilt, "1955");

  // Watchlist-mode Approved_Edits publish (clear) under wider multi-HCAD cloud row also keeps lock across reload
  const multiCloudRow = normalizeParcelRecord({
    parcel_id: "0111111111111",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    year_built: "",
    updated_at: "2026-12-01T00:00:00Z",
  });
  const multiParcels = new Map([["0111111111111", multiCloudRow]]);
  applyPublishedOverrideYearSyncToStores({
    override: { hcadNum: "0111111111111", isVacant: true, publishNowIso: "2026-12-05T11:00:00Z" },
    store: { capturedIt: null, activeRev: null, targetWp: savedWp, cycles, cycleOrder: ["2026-10-15"] },
    parcelContext: {
      targetWpCompatible: true,
      watchAssessParcelId: "0111111111111",
      targetParcelId: "0111111111111",
      rawCloudParcel: multiCloudRow,
      resolveAgendaContext: createTestAgendaContextResolver(cycles, { parcelsById: multiParcels }),
    },
  });
  const revAfterPublish = cycles["2026-10-15"].reviews["2026-100"];
  assert.equal(revAfterPublish.cloudYearCleared, true);
  assert.ok(revAfterPublish.humanEditedFields.includes("yearBuilt"));
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: revAfterPublish,
      rawCloudParcel: multiCloudRow,
      reviewHcads: ["0111111111111"],
    }),
    false
  );
  assert.equal(revAfterPublish.cloudYearCleared, true);
});

test("applyPublishedOverrideYearSyncToStores preserves year_built 0 on already-cleared CAMPUS/multi-HCAD cloud parcels during vacant publish", () => {
  const clearedCampus = {
    parcel_id: "CAMPUS:RICE",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    year_built: 0,
  };
  const vacantRes = applyPublishedOverrideYearSyncToStores({
    override: {
      hcadNum: "0111111111111",
      isVacant: true,
      suggestedYearBuilt: 0,
      postSiteDemo: {
        hcadIds: ["0111111111111"],
        demolishedIds: ["0111111111111"],
        allDemolished: true,
        oldestRemainingYear: 0,
      },
    },
    store: {
      capturedIt: { app: "2026-100", hcad: "0111111111111" },
      activeRev: { yearBuilt: "", cloudYearCleared: true },
    },
    parcelContext: {
      targetParcelId: "CAMPUS:RICE",
      rawCloudParcel: clearedCampus,
    },
  });
  assert.equal(vacantRes.patchPayload.year_built, 0);

  // Standing-year restore on the same cleared campus still restores 1928
  const restoreRes = applyPublishedOverrideYearSyncToStores({
    override: { hcadNum: "0111111111111", isVacant: false, suggestedYearBuilt: "1928" },
    store: {
      capturedIt: { app: "2026-100", hcad: "0111111111111" },
      activeRev: { yearBuilt: "", cloudYearCleared: true },
    },
    parcelContext: {
      targetParcelId: "CAMPUS:RICE",
      rawCloudParcel: clearedCampus,
    },
  });
  assert.equal(restoreRes.patchPayload.year_built, 1928);
});

test("planWatchlistOnlyCloudParcelPatch emits addressChanged even when needsNarrowerAgendaMetadataPatch filters owned extra HCADs", () => {
  const otherCampusIdx = buildCampusParcelIndex([
    normalizeParcelRecord({
      parcel_id: "CAMPUS:OTHER",
      hcad_num: "0222222222222",
      related_hcads: "0222222222222; 0333333333333",
    }),
  ]);
  const rawCloud = {
    parcel_id: "0111111111111",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111",
    primary_address: "100 Old St",
    year_built: 1925,
  };
  const plan = planWatchlistOnlyCloudParcelPatch({
    saved: {
      parcelId: "0111111111111",
      hcadAccount: "0111111111111, 0222222222222",
      address: "200 Updated Main St",
      yearBuilt: "1925",
    },
    yearPlan: { watchYearInputChanged: false, shouldSyncParcel: false, nextParcelYear: 1925 },
    watchParcelAssess: {
      parcelId: "0111111111111",
      rawCloudParcel: rawCloud,
      parcel: { hcad_num: "0111111111111", related_hcads: "0111111111111", primary_address: "100 Old St" },
    },
    syncedParcelIds: new Set(["0111111111111"]),
    narrowerAgendaSyncedParcelIds: new Set(["0111111111111"]),
    campusIndex: otherCampusIdx,
  });
  assert.ok(plan);
  assert.equal(plan.patch.primary_address, "200 Updated Main St");
  assert.equal(plan.patch.year_built, 1925);
});

test("syncWatchlistPropertySaveToCycles resolves post-reassignment wider cloud row for year lock and unlocks on standalone move", () => {
  const standaloneRow = normalizeParcelRecord({
    parcel_id: "0111111111111",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111",
    year_built: 1925,
  });
  const campusRow = normalizeParcelRecord({
    parcel_id: "CAMPUS:OAKDALE",
    campus_group_id: "OAKDALE",
    hcad_num: "0222222222222",
    related_hcads: "0222222222222; 0333333333333",
    year_built: 1915,
  });
  const parcelsById = new Map([
    ["0111111111111", standaloneRow],
    ["CAMPUS:OAKDALE", campusRow],
  ]);
  const campusIndex = buildCampusParcelIndex([standaloneRow, campusRow]);

  // Move non-campus dossier from standalone LOT_A onto LOT_B inside CAMPUS:OAKDALE with year edit
  const cyclesIntoCampus = {
    "2026-10-15": {
      items: [{ app: "2026-1000", hcad: "0111111111111", atlas: { primaryAddress: "100 Main St" } }],
      reviews: {
        "2026-1000": {
          tier: "1",
          hcad: "0111111111111",
          parcelId: "0111111111111",
          yearBuilt: "1925",
          humanEditedFields: ["yearBuilt"],
        },
      },
    },
  };
  syncWatchlistPropertySaveToCycles({
    saved: {
      id: "wl-into-campus",
      appNo: "2026-1000",
      sourceCycleKey: "2026-10-15",
      parcelId: "0222222222222",
      hcadAccount: "0222222222222",
      address: "100 Main St",
      tier: "1",
      yearBuilt: "1940",
    },
    yearPlan: {
      watchYearInputChanged: true,
      nextParcelYear: 1940,
      transitionArgs: { mode: "set", yearText: "1940" },
    },
    watchOwnParcelId: "CAMPUS:OAKDALE",
    prevParcelId: "0111111111111",
    prevHcads: ["0111111111111"],
    cycles: cyclesIntoCampus,
    cycleOrder: ["2026-10-15"],
    nowIso: "2026-12-05T14:00:00Z",
    resolveAgendaContext: createTestAgendaContextResolver(cyclesIntoCampus, {
      parcelsById,
      campusIndex,
    }),
    campusIndex,
  });
  const revOnCampus = cyclesIntoCampus["2026-10-15"].reviews["2026-1000"];
  assert.equal(revOnCampus.hcad, "0222222222222");
  assert.equal(revOnCampus.yearBuilt, "1940");
  assert.ok(revOnCampus.humanEditedFields.includes("yearBuilt"));
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: revOnCampus,
      rawCloudParcel: campusRow,
      reviewHcads: ["0222222222222"],
    }),
    false
  );
  assert.equal(revOnCampus.yearBuilt, "1940");

  // Symmetrically moving off CAMPUS:OAKDALE (LOT_B) back onto standalone LOT_A clears stale campus lock
  syncWatchlistPropertySaveToCycles({
    saved: {
      id: "wl-into-campus",
      appNo: "2026-1000",
      sourceCycleKey: "2026-10-15",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111",
      address: "100 Main St",
      tier: "1",
      yearBuilt: "1938",
    },
    yearPlan: {
      watchYearInputChanged: true,
      nextParcelYear: 1938,
      transitionArgs: { mode: "set", yearText: "1938" },
    },
    watchOwnParcelId: "0111111111111",
    prevParcelId: "CAMPUS:OAKDALE",
    prevHcads: ["0222222222222"],
    cycles: cyclesIntoCampus,
    cycleOrder: ["2026-10-15"],
    nowIso: "2026-12-05T14:01:00Z",
    resolveAgendaContext: createTestAgendaContextResolver(cyclesIntoCampus, {
      parcelsById,
      campusIndex,
    }),
    campusIndex,
  });
  const revBackStandalone = cyclesIntoCampus["2026-10-15"].reviews["2026-1000"];
  assert.equal(revBackStandalone.hcad, "0111111111111");
  assert.equal(revBackStandalone.yearBuilt, "1938");
  assert.equal(revBackStandalone.humanEditedFields.includes("yearBuilt"), false);
});

test("wider-cloud year lock marks unlocked matching reviews in one pass without churn on already-locked reviews", async (t) => {
  const campusRow = normalizeParcelRecord({
    parcel_id: "CAMPUS:OAKDALE",
    campus_group_id: "OAKDALE",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    year_built: 1920,
  });
  const parcelsById = new Map([["CAMPUS:OAKDALE", campusRow]]);
  const campusIndex = buildCampusParcelIndex([campusRow]);
  const makeWatchProp = () => ({
    id: "wl-1",
    appNo: "2026-100",
    sourceCycleKey: "2026-10-15",
    parcelId: "0111111111111",
    hcadAccount: "0111111111111",
    address: "100 Oak St",
    tier: "",
    yearBuilt: "1940",
  });

  await t.test("Watchlist save locks unlocked matching review and avoids churn on re-sync", () => {
    const cyclesSave = {
      "2026-10-15": {
        items: [{ app: "2026-100", hcad: "0111111111111", atlas: { primaryAddress: "100 Oak St" } }],
        reviews: {
          "2026-100": {
            hcad: "0111111111111",
            yearBuilt: "1940",
            humanEditedFields: [],
            carriedFields: [],
          },
        },
      },
    };
    const wp = makeWatchProp();
    const firstSave = syncWatchlistPropertySaveToCycles({
      saved: wp,
      yearPlan: {
        watchYearInputChanged: true,
        nextParcelYear: 1940,
        transitionArgs: { mode: "set", yearText: "1940" },
      },
      watchOwnParcelId: "CAMPUS:OAKDALE",
      cycles: cyclesSave,
      cycleOrder: ["2026-10-15"],
      nowIso: "2026-12-05T14:00:00Z",
      resolveAgendaContext: createTestAgendaContextResolver(cyclesSave, { parcelsById, campusIndex }),
      campusIndex,
    });
    assert.ok(firstSave.touchedCycles.has("2026-10-15"));
    assert.ok(cyclesSave["2026-10-15"].reviews["2026-100"].humanEditedFields.includes("yearBuilt"));

    const secondSave = syncWatchlistPropertySaveToCycles({
      saved: wp,
      yearPlan: {
        watchYearInputChanged: true,
        nextParcelYear: 1940,
        transitionArgs: { mode: "set", yearText: "1940" },
      },
      watchOwnParcelId: "CAMPUS:OAKDALE",
      cycles: cyclesSave,
      cycleOrder: ["2026-10-15"],
      nowIso: "2026-12-05T14:01:00Z",
      resolveAgendaContext: createTestAgendaContextResolver(cyclesSave, { parcelsById, campusIndex }),
      campusIndex,
    });
    assert.equal(secondSave.touchedCycles.size, 0);
  });

  await t.test("Watchlist-mode Approved_Edits publish locks already-cleared unlocked linked review", () => {
    const cyclesPub = {
      "2026-10-15": {
        items: [{ app: "2026-100", hcad: "0111111111111", atlas: { primaryAddress: "100 Oak St" } }],
        reviews: {
          "2026-100": {
            hcad: "0111111111111",
            yearBuilt: "",
            cloudYearCleared: true,
            humanEditedFields: [],
            carriedFields: [],
          },
        },
      },
    };
    const pubRes = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: true, suggestedYearBuilt: 0, publishNowIso: "2026-12-05T14:02:00Z" },
      store: { targetWp: { ...makeWatchProp(), yearBuilt: "1930" }, cycles: cyclesPub, cycleOrder: ["2026-10-15"] },
      parcelContext: {
        targetWpCompatible: true,
        targetParcelId: "CAMPUS:OAKDALE",
        watchAssessParcelId: "CAMPUS:OAKDALE",
        rawCloudParcel: campusRow,
        campusIndex,
        resolveAgendaContext: createTestAgendaContextResolver(cyclesPub, { parcelsById, campusIndex }),
      },
    });
    assert.ok(pubRes.touchedCycles.has("2026-10-15"));
    assert.ok(cyclesPub["2026-10-15"].reviews["2026-100"].humanEditedFields.includes("yearBuilt"));
  });
});

test("syncWatchlistPropertySaveToCycles propagates same-campus sibling HCAD reassignment without leaking to third sibling", () => {
  const campusRow = normalizeParcelRecord({
    parcel_id: "CAMPUS:OAKDALE",
    campus_group_id: "OAKDALE",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222; 0333333333333",
    year_built: 1915,
  });
  const parcelsById = new Map([["CAMPUS:OAKDALE", campusRow]]);
  const campusIndex = buildCampusParcelIndex([campusRow]);
  const cycles = {
    "2026-10-15": {
      items: [
        { app: "2026-1000", hcad: "0111111111111", atlas: { primaryAddress: "1200 Main St" } },
        { app: "2026-2000", hcad: "0333333333333", atlas: { primaryAddress: "1200 Main St" } },
      ],
      reviews: {
        "2026-1000": { tier: "1", hcad: "0111111111111", parcelId: "0111111111111", yearBuilt: "1925" },
        "2026-2000": { tier: "1", hcad: "0333333333333", parcelId: "0333333333333", yearBuilt: "1915" },
      },
    },
  };
  syncWatchlistPropertySaveToCycles({
    saved: {
      id: "wl-same-campus-reassign",
      appNo: "2026-1000",
      sourceCycleKey: "2026-10-15",
      parcelId: "0222222222222",
      hcadAccount: "0222222222222",
      address: "1200 Main St",
      tier: "2",
      yearBuilt: "1942",
    },
    yearPlan: {
      watchYearInputChanged: true,
      nextParcelYear: 1942,
      transitionArgs: { mode: "set", yearText: "1942" },
    },
    watchOwnParcelId: "CAMPUS:OAKDALE",
    prevParcelId: "CAMPUS:OAKDALE",
    prevHcads: ["0111111111111"],
    cycles,
    cycleOrder: ["2026-10-15"],
    nowIso: "2026-12-05T14:05:00Z",
    resolveAgendaContext: createTestAgendaContextResolver(cycles, { parcelsById, campusIndex }),
    campusIndex,
  });
  const revLinked = cycles["2026-10-15"].reviews["2026-1000"];
  const revSibling = cycles["2026-10-15"].reviews["2026-2000"];
  assert.equal(revLinked.tier, "2");
  assert.equal(revLinked.hcad, "0222222222222");
  assert.equal(revLinked.parcelId, "0222222222222");
  assert.equal(revLinked.yearBuilt, "1942");
  assert.ok(revLinked.humanEditedFields.includes("yearBuilt"));
  assert.equal(revSibling.tier, "1");
  assert.equal(revSibling.hcad, "0333333333333");
  assert.equal(revSibling.yearBuilt, "1915");
});

test("HCAD-only unparceled promotion and standalone-to-campus reassignment without year edit lock existing year/clear against wider cloud rows", async (t) => {
  const campusRow = normalizeParcelRecord({
    parcel_id: "CAMPUS:ST_THOMAS",
    campus_group_id: "ST_THOMAS",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    year_built: 1910,
  });
  const parcelsById = new Map([["CAMPUS:ST_THOMAS", campusRow]]);
  const campusIndex = buildCampusParcelIndex([campusRow]);

  await t.test("unparceled promotion onto CAMPUS member HCAD locks existing standing year", () => {
    const unparceledCycles = {
      "2026-10-15": {
        items: [{ app: "2026-1001", hcad: "", atlas: { primaryAddress: "1400 Sul Ross St" } }],
        reviews: {
          "2026-1001": {
            tier: "2",
            hcad: "",
            parcelId: "UNPARCELED:2026-1001",
            yearBuilt: "1945",
            humanEditedFields: ["tier"],
          },
        },
      },
    };
    syncWatchlistPropertySaveToCycles({
      saved: {
        id: "wl-promote",
        appNo: "2026-1001",
        sourceCycleKey: "2026-10-15",
        parcelId: "0111111111111",
        hcadAccount: "0111111111111",
        address: "1400 Sul Ross St",
        tier: "2",
        yearBuilt: "1945",
      },
      yearPlan: { watchYearInputChanged: false, transitionArgs: null },
      watchOwnParcelId: "CAMPUS:ST_THOMAS",
      prevParcelId: "UNPARCELED:2026-1001",
      prevHcads: [],
      cycles: unparceledCycles,
      cycleOrder: ["2026-10-15"],
      nowIso: "2026-12-05T14:30:00Z",
      resolveAgendaContext: createTestAgendaContextResolver(unparceledCycles, {
        parcelsById,
        campusIndex,
      }),
      campusIndex,
    });
    const revPromoted = unparceledCycles["2026-10-15"].reviews["2026-1001"];
    assert.equal(revPromoted.hcad, "0111111111111");
    assert.ok(revPromoted.humanEditedFields.includes("yearBuilt"));
    assert.equal(
      reconcileReviewYearFromCloudParcel({
        review: revPromoted,
        rawCloudParcel: campusRow,
        reviewHcads: ["0111111111111"],
      }),
      false
    );
    assert.equal(revPromoted.yearBuilt, "1945");
  });

  await t.test("standalone-to-campus reassignment on cleared review locks yearBuilt", () => {
    const clearedCycles = {
      "2026-10-15": {
        items: [{ app: "2026-1002", hcad: "0999999999999", atlas: { primaryAddress: "1402 Sul Ross St" } }],
        reviews: {
          "2026-1002": {
            tier: "2",
            hcad: "0999999999999",
            parcelId: "0999999999999",
            yearBuilt: "",
            cloudYearCleared: true,
            humanEditedFields: ["tier"],
          },
        },
      },
    };
    syncWatchlistPropertySaveToCycles({
      saved: {
        id: "wl-cleared-move",
        appNo: "2026-1002",
        sourceCycleKey: "2026-10-15",
        parcelId: "0111111111111",
        hcadAccount: "0111111111111",
        address: "1402 Sul Ross St",
        tier: "2",
        yearBuilt: "",
        yearClearedByHuman: true,
      },
      yearPlan: { watchYearInputChanged: false, transitionArgs: null },
      watchOwnParcelId: "CAMPUS:ST_THOMAS",
      prevParcelId: "0999999999999",
      prevHcads: ["0999999999999"],
      cycles: clearedCycles,
      cycleOrder: ["2026-10-15"],
      nowIso: "2026-12-05T14:31:00Z",
      resolveAgendaContext: createTestAgendaContextResolver(clearedCycles, {
        parcelsById,
        campusIndex,
      }),
      campusIndex,
    });
    const revClearedMoved = clearedCycles["2026-10-15"].reviews["2026-1002"];
    assert.ok(revClearedMoved.humanEditedFields.includes("yearBuilt"));
    assert.equal(
      reconcileReviewYearFromCloudParcel({
        review: revClearedMoved,
        rawCloudParcel: campusRow,
        reviewHcads: ["0111111111111"],
      }),
      false
    );
    assert.equal(revClearedMoved.cloudYearCleared, true);
  });

  await t.test("standalone-to-campus reassignment on blank non-cleared review leaves yearBuilt unlocked", () => {
    const blankCycles = {
      "2026-10-15": {
        items: [{ app: "2026-1003", hcad: "0888888888888", atlas: { primaryAddress: "1404 Sul Ross St" } }],
        reviews: {
          "2026-1003": {
            tier: "2",
            hcad: "0888888888888",
            parcelId: "0888888888888",
            yearBuilt: "",
            humanEditedFields: ["tier"],
          },
        },
      },
    };
    const blankMoveRes = syncWatchlistPropertySaveToCycles({
      saved: {
        id: "wl-blank-move",
        appNo: "2026-1003",
        sourceCycleKey: "2026-10-15",
        parcelId: "0111111111111",
        hcadAccount: "0111111111111",
        address: "1404 Sul Ross St",
        tier: "2",
        yearBuilt: "",
      },
      yearPlan: { watchYearInputChanged: false, transitionArgs: null },
      watchOwnParcelId: "CAMPUS:ST_THOMAS",
      prevParcelId: "0888888888888",
      prevHcads: ["0888888888888"],
      cycles: blankCycles,
      cycleOrder: ["2026-10-15"],
      nowIso: "2026-12-05T14:32:00Z",
      resolveAgendaContext: createTestAgendaContextResolver(blankCycles, {
        parcelsById,
        campusIndex,
      }),
      campusIndex,
    });
    const revBlankMoved = blankCycles["2026-10-15"].reviews["2026-1003"];
    assert.ok(blankMoveRes.touchedCycles.has("2026-10-15"));
    assert.equal(revBlankMoved.hcad, "0111111111111");
    assert.equal(revBlankMoved.parcelId, "0111111111111");
    assert.equal(revBlankMoved.humanEditedFields.includes("yearBuilt"), false);
  });

  await t.test("HCAD-only promotion onto older cleared (year_built: 0) wider CAMPUS advances review.updated and preserves standing year", () => {
    const clearedCampusRow = normalizeParcelRecord({
      parcel_id: "CAMPUS:ST_THOMAS",
      campus_group_id: "ST_THOMAS",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222",
      year_built: 0,
      updated_at: "2026-12-01T00:00:00Z",
    });
    const clearedParcelsById = new Map([["CAMPUS:ST_THOMAS", clearedCampusRow]]);
    const clearedCampusIndex = buildCampusParcelIndex([clearedCampusRow]);
    const cycles = {
      "2026-10-15": {
        items: [{ app: "2026-1006", hcad: "", atlas: { primaryAddress: "1408 Sul Ross St" } }],
        reviews: {
          "2026-1006": {
            tier: "2",
            hcad: "",
            parcelId: "UNPARCELED:2026-1006",
            yearBuilt: "1945",
            updated: "2026-11-15T00:00:00Z",
            humanEditedFields: ["tier"],
          },
        },
      },
    };
    syncWatchlistPropertySaveToCycles({
      saved: {
        id: "wl-promote-cleared-campus",
        appNo: "2026-1006",
        sourceCycleKey: "2026-10-15",
        parcelId: "0111111111111",
        hcadAccount: "0111111111111",
        address: "1408 Sul Ross St",
        tier: "2",
        yearBuilt: "1945",
      },
      yearPlan: { watchYearInputChanged: false, transitionArgs: null },
      watchOwnParcelId: "CAMPUS:ST_THOMAS",
      prevParcelId: "UNPARCELED:2026-1006",
      prevHcads: [],
      cycles,
      cycleOrder: ["2026-10-15"],
      nowIso: "2026-12-05T14:30:00Z",
      resolveAgendaContext: createTestAgendaContextResolver(cycles, {
        parcelsById: clearedParcelsById,
        campusIndex: clearedCampusIndex,
      }),
      campusIndex: clearedCampusIndex,
    });
    const rev = cycles["2026-10-15"].reviews["2026-1006"];
    assert.equal(rev.updated, "2026-12-05T14:30:00Z");
    assert.ok(rev.humanEditedFields.includes("yearBuilt"));
    assert.equal(
      reconcileReviewYearFromCloudParcel({
        review: rev,
        rawCloudParcel: clearedCampusRow,
        reviewHcads: ["0111111111111"],
      }),
      false
    );
    assert.equal(rev.yearBuilt, "1945");
    assert.equal(Boolean(rev.cloudYearCleared), false);
  });

  await t.test("HCAD-only promotion does not rewind an already-newer review.updated timestamp", () => {
    const clearedCampusRow = normalizeParcelRecord({
      parcel_id: "CAMPUS:ST_THOMAS",
      campus_group_id: "ST_THOMAS",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222",
      year_built: 0,
      updated_at: "2026-12-08T00:00:00Z",
    });
    const clearedParcelsById = new Map([["CAMPUS:ST_THOMAS", clearedCampusRow]]);
    const clearedCampusIndex = buildCampusParcelIndex([clearedCampusRow]);
    for (const tier of ["", "2"]) {
      const cycles = {
        "2026-10-15": {
          items: [{ app: "2026-1007", hcad: "", atlas: { primaryAddress: "1410 Sul Ross St" } }],
          reviews: {
            "2026-1007": {
              tier: "2",
              hcad: "",
              parcelId: "UNPARCELED:2026-1007",
              yearBuilt: "1945",
              updated: "2026-12-10T00:00:00Z",
              humanEditedFields: ["tier"],
            },
          },
        },
      };
      syncWatchlistPropertySaveToCycles({
        saved: {
          id: "wl-promote-monotonic",
          appNo: "2026-1007",
          sourceCycleKey: "2026-10-15",
          parcelId: "0111111111111",
          hcadAccount: "0111111111111",
          address: "1410 Sul Ross St",
          tier,
          yearBuilt: "1945",
        },
        yearPlan: { watchYearInputChanged: false, transitionArgs: null },
        watchOwnParcelId: "CAMPUS:ST_THOMAS",
        prevParcelId: "UNPARCELED:2026-1007",
        prevHcads: [],
        cycles,
        cycleOrder: ["2026-10-15"],
        nowIso: "2026-12-05T14:30:00Z",
        resolveAgendaContext: createTestAgendaContextResolver(cycles, {
          parcelsById: clearedParcelsById,
          campusIndex: clearedCampusIndex,
        }),
        campusIndex: clearedCampusIndex,
      });
      const rev = cycles["2026-10-15"].reviews["2026-1007"];
      assert.equal(rev.hcad, "0111111111111");
      assert.ok(rev.humanEditedFields.includes("yearBuilt"));
      assert.equal(rev.updated, "2026-12-10T00:00:00Z");
      assert.equal(
        reconcileReviewYearFromCloudParcel({
          review: rev,
          rawCloudParcel: clearedCampusRow,
          reviewHcads: ["0111111111111"],
        }),
        false
      );
      assert.equal(rev.yearBuilt, "1945");
      assert.equal(Boolean(rev.cloudYearCleared), false);
    }
  });

  await t.test("blank prevParcelId HCAD addition triggers hasAddedHcads without creating missing reviews", () => {
    const blankPrevCycles = {
      "2026-10-15": {
        items: [
          { app: "2026-1004", hcad: "", atlas: { primaryAddress: "1406 Sul Ross St" } },
          { app: "2026-1005", hcad: "0111111111111", atlas: { primaryAddress: "1406 Sul Ross St" } },
        ],
        reviews: {
          "2026-1004": {
            tier: "2",
            hcad: "",
            parcelId: "",
            yearBuilt: "1945",
            humanEditedFields: ["tier"],
          },
        },
      },
    };
    syncWatchlistPropertySaveToCycles({
      saved: {
        id: "wl-blank-prev",
        appNo: "2026-1004",
        sourceCycleKey: "2026-10-15",
        parcelId: "0111111111111",
        hcadAccount: "0111111111111",
        address: "1406 Sul Ross St",
        tier: "",
        yearBuilt: "1945",
      },
      yearPlan: { watchYearInputChanged: false, transitionArgs: null },
      watchOwnParcelId: "CAMPUS:ST_THOMAS",
      prevParcelId: "",
      prevHcads: [],
      cycles: blankPrevCycles,
      cycleOrder: ["2026-10-15"],
      nowIso: "2026-12-05T14:32:30Z",
      resolveAgendaContext: createTestAgendaContextResolver(blankPrevCycles, {
        parcelsById,
        campusIndex,
      }),
      campusIndex,
    });
    assert.equal(blankPrevCycles["2026-10-15"].reviews["2026-1004"].hcad, "0111111111111");
    assert.ok(blankPrevCycles["2026-10-15"].reviews["2026-1004"].humanEditedFields.includes("yearBuilt"));
    assert.equal("2026-1005" in blankPrevCycles["2026-10-15"].reviews, false);
  });
});

test("syncWatchlistPropertySaveToCycles orders non-distinct reviews ahead of narrower distinct siblings and tracks CAMPUS fallback", async (t) => {
  await t.test("same-cycle reassigned full review precedes narrower sibling and clears narrowerAgendaSyncedParcelIds", () => {
    const parcelsById = new Map();
    const cycles = {
      "2026-10-15": {
        items: [
          { app: "2026-3002", hcad: "0222222222222", atlas: { primaryAddress: "300 Main St" } },
          { app: "2026-3001", hcad: "0111111111111", atlas: { primaryAddress: "300 Main St" } },
        ],
        reviews: {
          "2026-3002": { tier: "1", hcad: "0222222222222", parcelId: "0222222222222" },
          "2026-3001": { tier: "1", hcad: "0111111111111", parcelId: "0111111111111" },
        },
      },
    };
    const res = syncWatchlistPropertySaveToCycles({
      saved: {
        id: "wl-reassigned-full",
        appNo: "2026-3001",
        sourceCycleKey: "2026-10-15",
        parcelId: "0222222222222",
        hcadAccount: "0222222222222, 0333333333333",
        address: "300 Main St",
        tier: "2",
        yearBuilt: "1935",
      },
      yearPlan: { watchYearInputChanged: false, transitionArgs: null },
      watchOwnParcelId: "0222222222222",
      prevParcelId: "0111111111111",
      prevHcads: ["0111111111111"],
      cycles,
      cycleOrder: ["2026-10-15"],
      nowIso: "2026-12-05T14:33:00Z",
      resolveAgendaContext: createTestAgendaContextResolver(cycles, { parcelsById }),
    });
    assert.equal(cycles["2026-10-15"].reviews["2026-3001"].hcad, "0222222222222, 0333333333333");
    assert.equal(cycles["2026-10-15"].reviews["2026-3002"].tier, "2");
    assert.deepEqual(res.orderedSyncedReviews.map((e) => e.appNo), ["2026-3001", "2026-3002"]);
    assert.equal(res.narrowerAgendaSyncedParcelIds.has("0222222222222"), false);
  });

  await t.test("older-cycle reassigned full review still precedes newer-cycle narrower distinct sibling", () => {
    const cloudRow = normalizeParcelRecord({
      parcel_id: "0222222222222",
      hcad_num: "0222222222222",
      related_hcads: "0222222222222",
      year_built: 1920,
    });
    const parcelsById = new Map([["0222222222222", cloudRow]]);
    const cycles = {
      "2026-10-29": {
        items: [{ app: "2026-3002", hcad: "0222222222222", atlas: { primaryAddress: "300 Main St" } }],
        reviews: { "2026-3002": { tier: "1", hcad: "0222222222222", parcelId: "0222222222222" } },
      },
      "2026-10-15": {
        items: [{ app: "2026-3001", hcad: "0111111111111", atlas: { primaryAddress: "300 Main St" } }],
        reviews: { "2026-3001": { tier: "1", hcad: "0111111111111", parcelId: "0111111111111" } },
      },
    };
    const res = syncWatchlistPropertySaveToCycles({
      saved: {
        id: "wl-cross-cycle-order",
        appNo: "2026-3001",
        sourceCycleKey: "2026-10-15",
        parcelId: "0222222222222",
        hcadAccount: "0222222222222, 0333333333333",
        address: "300 Main St",
        tier: "2",
        yearBuilt: "1935",
      },
      yearPlan: {
        watchYearInputChanged: true,
        nextParcelYear: 1935,
        transitionArgs: { mode: "set", yearText: "1935" },
      },
      watchOwnParcelId: "0222222222222",
      prevParcelId: "0111111111111",
      prevHcads: ["0111111111111"],
      cycles,
      cycleOrder: ["2026-10-29", "2026-10-15"],
      nowIso: "2026-12-05T14:34:00Z",
      resolveAgendaContext: createTestAgendaContextResolver(cycles, { parcelsById }),
    });
    assert.deepEqual(
      res.orderedSyncedReviews.map((e) => `${e.cycleKey}::${e.appNo}`),
      ["2026-10-15::2026-3001", "2026-10-29::2026-3002"]
    );
    assert.deepEqual(res.resolveReviewSyncOptions(res.orderedSyncedReviews[0]), {
      includeWatchProp: true,
      overridePatchYear: 1935,
    });
    assert.equal(res.narrowerAgendaSyncedParcelIds.has("0222222222222"), false);
  });

  for (const [label, hcadAccount, itemHcad] of [
    ["partial HCAD unparceled_agenda", "0111111111111", ""],
    ["blank HCAD unparceled_agenda", "", ""],
    [
      "full campus HCAD same_parcel (agendaNarrowerThanWatch === false)",
      "0111111111111, 0222222222222",
      "0111111111111, 0222222222222",
    ],
    [
      "wider campus_contains_agenda distinct review",
      "0111111111111, 0222222222222",
      "0111111111111, 0222222222222, 0333333333333",
    ],
  ]) {
    await t.test(
      `explicit CAMPUS:* ${label} retains narrowerAgendaSyncedParcelIds for address fallback`,
      () => {
        const campusRow = normalizeParcelRecord({
          parcel_id: "CAMPUS:ST_LUKE",
          campus_group_id: "ST_LUKE",
          hcad_num: "0111111111111",
          related_hcads: "0111111111111; 0222222222222",
          primary_address: "100 OLD CAMPUS DR",
          year_built: 1920,
        });
        const parcelsById = new Map([["CAMPUS:ST_LUKE", campusRow]]);
        const campusIndex = buildCampusParcelIndex([campusRow]);
        const cycles = {
          "2026-10-15": {
            items: [{ app: "2026-301", hcad: itemHcad, atlas: { primaryAddress: "100 OLD CAMPUS DR" } }],
            reviews: { "2026-301": { tier: "2", hcad: itemHcad } },
          },
        };
        const saved = {
          id: "wl-campus",
          parcelId: "CAMPUS:ST_LUKE",
          campusGroupId: "ST_LUKE",
          hcadAccount,
          appNo: "2026-301",
          sourceCycleKey: "2026-10-15",
          address: "200 NEW CAMPUS BLVD",
          tier: "1",
          yearBuilt: "1920",
        };
        const res = syncWatchlistPropertySaveToCycles({
          saved,
          yearPlan: { watchYearInputChanged: false, transitionArgs: null },
          watchOwnParcelId: "CAMPUS:ST_LUKE",
          cycles,
          cycleOrder: ["2026-10-15"],
          nowIso: "2026-12-05T14:35:00Z",
          resolveAgendaContext: createTestAgendaContextResolver(cycles, {
            parcelsById,
            campusIndex,
            watchProp: saved,
          }),
          campusIndex,
        });
        assert.equal(res.narrowerAgendaSyncedParcelIds.has("CAMPUS:ST_LUKE"), true);
        const fallbackPlan = planWatchlistOnlyCloudParcelPatch({
          saved,
          yearPlan: { watchYearInputChanged: false, shouldSyncParcel: false, nextParcelYear: 1920 },
          watchParcelAssess: {
            parcelId: "CAMPUS:ST_LUKE",
            rawCloudParcel: campusRow,
            parcel: {
              hcad_num: "0111111111111",
              related_hcads: "0111111111111; 0222222222222",
              primary_address: "100 OLD CAMPUS DR",
            },
          },
          syncedParcelIds: new Set(["CAMPUS:ST_LUKE"]),
          narrowerAgendaSyncedParcelIds: res.narrowerAgendaSyncedParcelIds,
          campusIndex,
        });
        assert.ok(fallbackPlan);
        assert.equal(fallbackPlan.patch.primary_address, "200 NEW CAMPUS BLVD");
      }
    );
  }

  await t.test(
    "explicit CAMPUS:* with empty watchMembers preserves address fallback and includeWatchProp year sync options",
    () => {
      const unparceledCampusRow = normalizeParcelRecord({
        parcel_id: "CAMPUS:ST_LUKE",
        campus_group_id: "ST_LUKE",
        hcad_num: "",
        related_hcads: "",
        primary_address: "100 OLD CAMPUS DR",
        year_built: 1920,
      });
      const parcelsById = new Map([["CAMPUS:ST_LUKE", unparceledCampusRow]]);
      const cycles = {
        "2026-10-15": {
          items: [{ app: "2026-301", hcad: "", atlas: { primaryAddress: "100 OLD CAMPUS DR" } }],
          reviews: { "2026-301": { tier: "2", hcad: "" } },
        },
      };
      const saved = {
        id: "wl-campus-empty-members",
        parcelId: "CAMPUS:ST_LUKE",
        campusGroupId: "ST_LUKE",
        hcadAccount: "",
        appNo: "2026-301",
        sourceCycleKey: "2026-10-15",
        address: "200 NEW CAMPUS BLVD",
        tier: "1",
        yearBuilt: "1915",
      };
      const res = syncWatchlistPropertySaveToCycles({
        saved,
        yearPlan: {
          watchYearInputChanged: true,
          nextParcelYear: 1915,
          transitionArgs: { mode: "set", yearText: "1915" },
        },
        watchOwnParcelId: "CAMPUS:ST_LUKE",
        cycles,
        cycleOrder: ["2026-10-15"],
        nowIso: "2026-12-05T14:36:00Z",
        resolveAgendaContext: createTestAgendaContextResolver(cycles, {
          parcelsById,
          campusIndex: null,
          watchProp: saved,
        }),
        campusIndex: null,
      });
      assert.equal(res.narrowerAgendaSyncedParcelIds.has("CAMPUS:ST_LUKE"), true);
      assert.deepEqual(
        res.resolveReviewSyncOptions({ cycleKey: "2026-10-15", appNo: "2026-301" }),
        { includeWatchProp: true, overridePatchYear: 1915 }
      );
      const fallbackPlan = planWatchlistOnlyCloudParcelPatch({
        saved,
        yearPlan: { watchYearInputChanged: false, shouldSyncParcel: false, nextParcelYear: 1915 },
        watchParcelAssess: {
          parcelId: "CAMPUS:ST_LUKE",
          rawCloudParcel: unparceledCampusRow,
          parcel: { hcad_num: "", related_hcads: "", primary_address: "100 OLD CAMPUS DR" },
        },
        syncedParcelIds: new Set(["CAMPUS:ST_LUKE"]),
        narrowerAgendaSyncedParcelIds: res.narrowerAgendaSyncedParcelIds,
        campusIndex: null,
      });
      assert.ok(fallbackPlan);
      assert.equal(fallbackPlan.patch.primary_address, "200 NEW CAMPUS BLVD");
    }
  );
});

test("reconcileParcelSyncSettlement handles remapped unhydrated buffering, error recovery, conflict cleanup, and validation", async (t) => {
  await t.test("buffers server-remapped unhydrated parcel under parcelId and hydrates canonical parcel_id on follow-up error", () => {
    const parcelsById = new Map();
    const decisionsByParcelId = new Map();
    const committedUnhydratedById = new Map();
    const pendingThreatStageById = new Map([["0111111111111", 5]]);

    const batch1 = reconcileParcelSyncSettlement({
      outcome: "success",
      resp: {
        ok: true,
        parcel: {
          parcel_id: "CAMPUS:EXAMPLE",
          campus_group_id: "CAMPUS:EXAMPLE",
          hcad_num: "0111111111111",
          related_hcads: "0111111111111; 0222222222222",
          year_built: 1922,
          updated_at: "2026-12-06T17:00:00Z",
        },
        decision: { parcel_id: "CAMPUS:EXAMPLE", decided_at: "2026-12-06T17:00:00Z" },
      },
      meta: {
        parcelId: "0111111111111",
        hasNewerPendingEdit: true,
        supersededByParcelId: "",
      },
      parcelsById,
      decisionsByParcelId,
      committedUnhydratedById,
      pendingThreatStageById,
    });
    assert.equal(batch1.shouldPersistRoleCache, false);
    assert.equal(parcelsById.size, 0);
    assert.equal(committedUnhydratedById.has("0111111111111"), true);
    assert.equal(committedUnhydratedById.has("CAMPUS:EXAMPLE"), false);

    const batch2Err = reconcileParcelSyncSettlement({
      outcome: "error",
      resp: { ok: false, error: "500" },
      meta: {
        parcelId: "0111111111111",
        hasNewerPendingEdit: false,
        supersededByParcelId: "",
      },
      parcelsById,
      decisionsByParcelId,
      committedUnhydratedById,
      pendingThreatStageById,
    });
    assert.equal(batch2Err.shouldPrepareCycles, true);
    assert.equal(batch2Err.shouldPersistRoleCache, true);
    assert.equal(batch2Err.shouldRenderIfNotTyping, true);
    assert.equal(parcelsById.has("CAMPUS:EXAMPLE"), true);
    assert.equal(parcelsById.has("0111111111111"), false);
    assert.equal(parcelsById.get("CAMPUS:EXAMPLE").year_built, 1922);
    assert.equal(committedUnhydratedById.size, 0);
    assert.equal(pendingThreatStageById.size, 0);
    assert.equal(batch2Err.campusIndex.byMemberHcad.get("0111111111111"), "CAMPUS:EXAMPLE");
  });

  await t.test("clears remapped buffered entry on follow-up conflict without leaking stale keys", () => {
    const parcelsById = new Map();
    const committedUnhydratedById = new Map();
    const pendingThreatStageById = new Map([["0111111111111", 4]]);

    reconcileParcelSyncSettlement({
      outcome: "success",
      resp: {
        ok: true,
        parcel: { parcel_id: "CAMPUS:EXAMPLE", hcad_num: "0111111111111", year_built: 1925 },
      },
      meta: { parcelId: "0111111111111", hasNewerPendingEdit: true, supersededByParcelId: "" },
      parcelsById,
      committedUnhydratedById,
      pendingThreatStageById,
    });
    assert.equal(committedUnhydratedById.size, 1);

    const conflictRes = reconcileParcelSyncSettlement({
      outcome: "conflict",
      resp: { ok: false, conflict: true },
      meta: { parcelId: "0111111111111", hasNewerPendingEdit: false, supersededByParcelId: "" },
      parcelsById,
      committedUnhydratedById,
      pendingThreatStageById,
    });
    assert.equal(conflictRes.shouldPersistRoleCache, false);
    assert.equal(committedUnhydratedById.size, 0);
    assert.equal(pendingThreatStageById.size, 0);
  });

  await t.test("does not buffer superseded unhydrated parcel when supersededByParcelId is set", () => {
    const parcelsById = new Map();
    const committedUnhydratedById = new Map();
    const pendingThreatStageById = new Map();

    reconcileParcelSyncSettlement({
      outcome: "success",
      resp: {
        ok: true,
        parcel: { parcel_id: "UNPARCELED:ADDR_123", year_built: 1930 },
      },
      meta: {
        parcelId: "UNPARCELED:ADDR_123",
        hasNewerPendingEdit: true,
        supersededByParcelId: "0111111111111",
      },
      parcelsById,
      committedUnhydratedById,
      pendingThreatStageById,
    });
    assert.equal(committedUnhydratedById.size, 0);
  });

  await t.test("final outcome: success hydrates parcel and decision, updates campusIndex, and clears transient maps for both parcelId and remapped parcel_id", () => {
    const parcelsById = new Map();
    const decisionsByParcelId = new Map();
    const committedUnhydratedById = new Map([
      ["0111111111111", { parcel_id: "CAMPUS:EXAMPLE", year_built: 1920 }],
      ["CAMPUS:EXAMPLE", { parcel_id: "CAMPUS:EXAMPLE", year_built: 1920 }],
    ]);
    const pendingThreatStageById = new Map([
      ["0111111111111", 5],
      ["CAMPUS:EXAMPLE", 5],
    ]);

    const res = reconcileParcelSyncSettlement({
      outcome: "success",
      resp: {
        ok: true,
        parcel: {
          parcel_id: "CAMPUS:EXAMPLE",
          campus_group_id: "CAMPUS:EXAMPLE",
          hcad_num: "0111111111111",
          related_hcads: "0111111111111; 0222222222222",
          year_built: 1922,
          updated_at: "2026-12-06T17:10:00Z",
        },
        decision: { parcel_id: "CAMPUS:EXAMPLE", decided_at: "2026-12-06T17:10:00Z" },
      },
      meta: {
        parcelId: "0111111111111",
        hasNewerPendingEdit: false,
        supersededByParcelId: "",
      },
      parcelsById,
      decisionsByParcelId,
      committedUnhydratedById,
      pendingThreatStageById,
    });

    assert.equal(res.shouldPrepareCycles, true);
    assert.equal(res.shouldPersistRoleCache, true);
    assert.equal(res.shouldRenderIfNotTyping, false);
    assert.equal(parcelsById.get("CAMPUS:EXAMPLE")?.year_built, 1922);
    assert.equal(decisionsByParcelId.get("CAMPUS:EXAMPLE")?.decided_at, "2026-12-06T17:10:00Z");
    assert.equal(committedUnhydratedById.size, 0);
    assert.equal(pendingThreatStageById.size, 0);
    assert.equal(res.campusIndex.byMemberHcad.get("0111111111111"), "CAMPUS:EXAMPLE");
    assert.equal(res.campusIndex.byMemberHcad.get("0222222222222"), "CAMPUS:EXAMPLE");
  });

  await t.test("final outcome: success skips shouldPrepareCycles on unchanged parcel and tolerates non-Map decisionsByParcelId", () => {
    const existingParcel = {
      parcel_id: "0111111111111",
      hcad_num: "0111111111111",
      year_built: 1930,
      updated_at: "2026-12-06T17:15:00Z",
    };
    const parcelsById = new Map([["0111111111111", existingParcel]]);

    const res = reconcileParcelSyncSettlement({
      outcome: "success",
      resp: {
        ok: true,
        parcel: { ...existingParcel },
        decision: { parcel_id: "0111111111111", decided_at: "2026-12-06T17:15:00Z" },
      },
      meta: {
        parcelId: "0111111111111",
        hasNewerPendingEdit: false,
        supersededByParcelId: "",
      },
      parcelsById,
      decisionsByParcelId: {},
      committedUnhydratedById: new Map(),
      pendingThreatStageById: new Map(),
    });

    assert.equal(res.shouldPrepareCycles, false);
    assert.equal(res.shouldPersistRoleCache, true);
    assert.equal(res.shouldRenderIfNotTyping, false);
  });

  await t.test("outcome: error with only pendingThreatStageById clears pending stage and triggers re-render without persisting cache", () => {
    const parcelsById = new Map();
    const committedUnhydratedById = new Map();
    const pendingThreatStageById = new Map([["0111111111111", 5]]);

    const res = reconcileParcelSyncSettlement({
      outcome: "error",
      resp: { ok: false, error: "503" },
      meta: {
        parcelId: "0111111111111",
        hasNewerPendingEdit: false,
        supersededByParcelId: "",
      },
      parcelsById,
      decisionsByParcelId: new Map(),
      committedUnhydratedById,
      pendingThreatStageById,
    });

    assert.equal(res.shouldPrepareCycles, true);
    assert.equal(res.shouldPersistRoleCache, false);
    assert.equal(res.shouldRenderIfNotTyping, true);
    assert.equal(parcelsById.size, 0);
    assert.equal(pendingThreatStageById.size, 0);
  });

  await t.test("throws RangeError for unsupported settlement outcome", () => {
    assert.throws(
      () => reconcileParcelSyncSettlement({ outcome: "cancelled", parcelsById: new Map() }),
      RangeError
    );
  });

  await t.test("returns no-op when parcelsById is omitted or not a Map", () => {
    const sentinelIndex = { byMemberHcad: new Map() };
    assert.deepEqual(
      reconcileParcelSyncSettlement({ outcome: "success", currentCampusIndex: sentinelIndex }),
      {
        campusIndex: sentinelIndex,
        shouldPrepareCycles: false,
        shouldPersistRoleCache: false,
        shouldRenderIfNotTyping: false,
      }
    );
  });
});
