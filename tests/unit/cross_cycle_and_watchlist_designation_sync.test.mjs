import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCampusParcelIndex,
  normalizeParcelRecord,
} from "../../app/js/parcelMonitoringModel.js";
import {
  UNCHECKED_DESIGNATION,
  isUncheckedDesignation,
  resolveEffectiveDesignationAndProtection,
  resolveParcelDesignationState,
} from "../../app/js/parcelDesignationPolicy.js";
import { resolveEffectiveParcelAssessment } from "../../app/js/monitoringWorkbenchUi.js";
import { propagatePlatReviewFieldsAcrossCycles } from "../../app/js/platMonitorHelpers.js";
import {
  applyDesignationStateToWatchProperty,
  applyWatchlistDirectDesignationEdit,
  normalizeWatchProperty,
  reconcileWatchlistProperty,
  serializeWatchPropertyForSync,
} from "../../app/js/watchlistSyncHelpers.js";
import { planAgendaPassiveDesignationSync } from "../../app/js/parcelCloudWritePolicy.js";
import {
  applyAgendaConfirmToReviewAndWatchProperty,
  applyAgendaPassiveEditToWatchProperty,
  applyOptimisticParcelCacheUpdate,
  resolveMultiHcadLookupDesignation,
  syncWatchlistPropertySaveToCycles,
} from "../../app/js/monitoringSyncOrchestrator.js";

test("resolveMultiHcadLookupDesignation isolates CAMPUS:* dossiers and honors same-parcel human suppression", async (t) => {
  const campusIndex = buildCampusParcelIndex([
    {
      parcel_id: "CAMPUS:SAMPLE_UNIV",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222",
    },
  ]);

  await t.test("single-lot lookup ignores parent CAMPUS:* suppression flags", () => {
    const campusWatch = {
      id: "wl-campus-none",
      parcelId: "CAMPUS:SAMPLE_UNIV",
      campusGroupId: "SAMPLE_UNIV",
      hcadAccount: "0111111111111, 0222222222222",
      designationExplicitNone: true,
      historicDistrictClearedByHuman: true,
    };
    assert.equal(
      resolveMultiHcadLookupDesignation({
        platItem: { app: "2026-9920", hcad: "0111111111111" },
        review: { designation: "Not checked yet" },
        hcadIds: ["0111111111111"],
        agendaOwnParcelId: "0111111111111",
        evalDesignations: ["Protected Landmark (Sample Building)"],
        linkedWatch: campusWatch,
        campusIndex,
      }),
      "Protected Landmark"
    );
  });

  await t.test("same-parcel historicDistrictClearedByHuman strips HD while preserving non-district landmarks", () => {
    assert.equal(
      resolveMultiHcadLookupDesignation({
        platItem: { app: "2026-9922", hcad: "0530390000401", hd: "Old Sixth Ward" },
        review: { designation: "" },
        hcadIds: ["0530390000401"],
        agendaOwnParcelId: "0530390000401",
        evalDesignations: ["City Landmark; City historic district (Old Sixth Ward)"],
        linkedWatch: {
          id: "wl-same-stale",
          parcelId: "0530390000401",
          hcadAccount: "0530390000401",
          designation: "Good Brick Award",
          historicDistrictClearedByHuman: true,
        },
      }),
      "City Landmark"
    );
  });

  await t.test("same-parcel designationExplicitNone blocks auto-populating looked-up landmarks", () => {
    assert.equal(
      resolveMultiHcadLookupDesignation({
        platItem: { app: "2026-9923", hcad: "0530390000401" },
        review: { designation: "Not checked yet" },
        hcadIds: ["0530390000401"],
        agendaOwnParcelId: "0530390000401",
        evalDesignations: ["City Landmark"],
        linkedWatch: {
          id: "wl-same-none",
          parcelId: "0530390000401",
          hcadAccount: "0530390000401",
          designationExplicitNone: true,
        },
      }),
      ""
    );
  });
});

test("resolveMultiHcadLookupDesignation handles unchecked resets with filtered validOptions cleanly", () => {
  assert.equal(isUncheckedDesignation(UNCHECKED_DESIGNATION), true);
  assert.equal(isUncheckedDesignation("not checked yet"), true);
  assert.equal(isUncheckedDesignation("None found"), false);

  const filteredOpts = ["City Landmark", "Protected Landmark"];
  assert.equal(
    resolveMultiHcadLookupDesignation({
      platItem: { app: "2026-9970", hcad: "0530390000601", hd: "" },
      review: { designation: UNCHECKED_DESIGNATION, humanEditedFields: ["why"] },
      hcadIds: ["0530390000601"],
      agendaOwnParcelId: "0530390000601",
      evalDesignations: ["Protected Landmark (Sample House)"],
      validOptions: filteredOpts,
    }),
    "Protected Landmark"
  );
  assert.equal(
    resolveMultiHcadLookupDesignation({
      platItem: { app: "2026-9970", hcad: "0530390000601", hd: "" },
      review: { designation: "City Landmark", humanEditedFields: [] },
      hcadIds: ["0530390000601"],
      agendaOwnParcelId: "0530390000601",
      evalDesignations: ["Protected Landmark (Sample House)"],
      validOptions: filteredOpts,
    }),
    ""
  );
});

test("planAgendaPassiveDesignationSync emits cloudCachePatch for unlinked resets and downgrades while skipping shared CAMPUS:* rows", async (t) => {
  await t.test("unlinked reset clears cached Protected Landmark and protection_level", () => {
    const plan = planAgendaPassiveDesignationSync({
      platItem: { app: "2026-9971", hcad: "0530390000602", hd: "", atlas: { designations: [] } },
      review: { designation: UNCHECKED_DESIGNATION, hcad: "0530390000602" },
      assessment: {
        parcelId: "0530390000602",
        rawCloudParcel: {
          parcel_id: "0530390000602",
          hcad_num: "0530390000602",
          designation_summary: "Protected Landmark",
          protection_level: "binding",
        },
      },
      existingWatchProp: null,
      designationEdited: true,
    });
    assert.equal(plan.isExplicitResetToUnchecked, true);
    assert.equal(plan.shouldUpdateCloudCache, true);
    assert.deepEqual(plan.cloudCachePatch, {
      designation_summary: "",
      protection_level: "none",
    });
  });

  await t.test("shared CAMPUS:* row skips cloudCachePatch", () => {
    const plan = planAgendaPassiveDesignationSync({
      platItem: { app: "2026-9972", hcad: "0111111111111", hd: "" },
      review: { designation: UNCHECKED_DESIGNATION, hcad: "0111111111111" },
      assessment: { parcelId: "CAMPUS:SAMPLE_SCHOOL", rawCloudParcel: null },
      existingWatchProp: null,
      designationEdited: true,
    });
    assert.equal(plan.shouldUpdateCloudCache, false);
    assert.equal(plan.cloudCachePatch, null);
  });

  await t.test("unlinked downgrade from Protected Landmark to City Landmark updates cloudCachePatch", () => {
    const plan = planAgendaPassiveDesignationSync({
      platItem: { app: "2026-9984", hcad: "0530390000804", hd: "" },
      review: { hcad: "0530390000804", designation: "City Landmark" },
      assessment: {
        parcelId: "0530390000804",
        rawCloudParcel: {
          parcel_id: "0530390000804",
          hcad_num: "0530390000804",
          designation_summary: "Protected Landmark",
          protection_level: "binding",
        },
      },
      existingWatchProp: null,
      designationEdited: true,
    });
    assert.equal(plan.isExplicitResetToUnchecked, false);
    assert.equal(plan.shouldUpdateCloudCache, true);
    assert.deepEqual(plan.cloudCachePatch, {
      designation_summary: "City Landmark",
      protection_level: "limited",
    });
  });
});

test("planAgendaPassiveDesignationSync isolates distinct campus, pre_hcad_same_app, and multi-HCAD unparceled_agenda Watchlist flags", async (t) => {
  const assertIsolatedWatchlistRelation = (parcelRelation, watchParcelId) => {
    const plan = planAgendaPassiveDesignationSync({
      platItem: {
        app: "2026-9988",
        hcad: parcelRelation.relation === "unparceled_agenda" ? "" : "0530390000808",
        hd: "Old Sixth Ward",
        atlas: { designations: ["City historic district (Old Sixth Ward)"] },
      },
      review: {
        hcad: parcelRelation.relation === "unparceled_agenda" ? "" : "0530390000808",
        designation: "Good Brick Award",
      },
      assessment: {
        parcelId:
          parcelRelation.relation === "unparceled_agenda"
            ? "UNPARCELED:APP_2026_9988"
            : "0530390000808",
        rawCloudParcel: null,
        parcelRelation,
      },
      existingWatchProp: {
        id: `wl-${parcelRelation.relation}`,
        parcelId: watchParcelId,
        designation: "Protected Landmark (Campus Main Hall)",
        historicDistrict: "",
        protectionLevel: "binding",
        historicDistrictClearedByHuman: true,
      },
      designationEdited: true,
    });
    assert.equal(plan.shouldUpdateCloudCache, true);
    assert.equal(plan.designationState.protectionLevel, "binding");
    assert.equal(plan.designationState.designationSummary.includes("Old Sixth Ward"), true);
    assert.equal(plan.designationState.designationSummary.includes("Campus Main Hall"), false);
  };

  await t.test("campus_contains_agenda isolates Watchlist suppression and landmark refinement", () => {
    assertIsolatedWatchlistRelation(
      { relation: "campus_contains_agenda", isDistinct: true, allowMetadataAndYearSync: false },
      "CAMPUS:SAMPLE_SCHOOL"
    );
  });

  await t.test("pre_hcad_same_app isolates Watchlist suppression and landmark refinement", () => {
    assertIsolatedWatchlistRelation(
      { relation: "pre_hcad_same_app", isDistinct: true, allowMetadataAndYearSync: false },
      "UNPARCELED:2026-9988"
    );
  });

  await t.test("unparceled_agenda targeting multi-HCAD dossier isolates Watchlist suppression flags", () => {
    assertIsolatedWatchlistRelation(
      {
        relation: "unparceled_agenda",
        isDistinct: false,
        allowMetadataAndYearSync: true,
        allowAgendaToWatchYearSync: false,
      },
      "0530390000101"
    );
  });
});

test("planAgendaPassiveDesignationSync clears distinct peer parcel cache on Not checked yet reset", () => {
  const peerCloud = normalizeParcelRecord({
    parcel_id: "0222222222222",
    hcad_num: "0222222222222",
    designation_summary: "Protected Landmark",
    protection_level: "binding",
  });
  const peerPlan = planAgendaPassiveDesignationSync({
    platItem: { app: "2026-9601", hcad: "0222222222222", hd: "", atlas: { designations: [] } },
    review: { hcad: "0222222222222", designation: UNCHECKED_DESIGNATION },
    assessment: { parcelId: "0222222222222", rawCloudParcel: peerCloud, parcel: peerCloud },
    existingWatchProp: null,
    designationEdited: true,
  });
  assert.equal(peerPlan.shouldUpdateCloudCache, true);
  assert.equal(peerPlan.cloudCachePatch.designation_summary, "");
  assert.equal(peerPlan.cloudCachePatch.protection_level, "none");

  const parcelsById = new Map([["0222222222222", peerCloud]]);
  applyOptimisticParcelCacheUpdate({
    parcelsById,
    parcelId: "0222222222222",
    patch: peerPlan.cloudCachePatch,
    updateYear: false,
    updatedAt: "2026-12-06T12:20:00Z",
  });
  assert.equal(parcelsById.get("0222222222222").designation_summary, "");
  assert.equal(parcelsById.get("0222222222222").protection_level, "none");
});

test("applyAgendaPassiveEditToWatchProperty unlatches Watchlist suppression flags on Agenda #r-des reset to unchecked", async (t) => {
  const verifyResetUnlatches = (initialWatch) => {
    const platItem = { app: "2026-9983", hcad: "0530390000803", hd: "", atlas: { designations: [] } };
    const review = { hcad: "0530390000803", designation: UNCHECKED_DESIGNATION, humanEditedFields: [] };
    const resetPlan = planAgendaPassiveDesignationSync({
      platItem,
      review,
      assessment: { parcelId: "0530390000803", rawCloudParcel: null },
      existingWatchProp: initialWatch,
      designationEdited: true,
    });
    applyAgendaPassiveEditToWatchProperty({
      existing: initialWatch,
      platItem,
      review,
      designationState: resetPlan.designationState,
      designationEdited: true,
      clearHumanSuppression: resetPlan.isExplicitResetToUnchecked,
      agendaOwnParcelId: "0530390000803",
    });
    assert.equal(initialWatch.designationExplicitNone, false);
    assert.equal(initialWatch.historicDistrictClearedByHuman, false);
    assert.equal(
      resolveMultiHcadLookupDesignation({
        platItem,
        review,
        hcadIds: ["0530390000803"],
        agendaOwnParcelId: "0530390000803",
        evalDesignations: ["City historic district (Old Sixth Ward)"],
        linkedWatch: initialWatch,
      }),
      "City historic district"
    );
  };

  await t.test("unlatches when transitioning from None found", () => {
    verifyResetUnlatches({
      id: "wl-reset-from-none",
      parcelId: "0530390000803",
      hcadAccount: "0530390000803",
      designation: "None found",
      historicDistrict: "",
      protectionLevel: "none",
      designationExplicitNone: true,
      historicDistrictClearedByHuman: true,
    });
  });

  await t.test("unlatches when resetting a Historic District dossier to unchecked", () => {
    verifyResetUnlatches({
      id: "wl-reset-from-hd",
      parcelId: "0530390000803",
      hcadAccount: "0530390000803",
      designation: "City historic district (Old Sixth Ward)",
      historicDistrict: "Old Sixth Ward",
      protectionLevel: "binding",
      designationExplicitNone: false,
      historicDistrictClearedByHuman: false,
    });
  });
});

test("applyAgendaPassiveEditToWatchProperty isolates pre_hcad_same_app Watchlist dossiers from passive #r-des overwrites", () => {
  const preHcadWatch = {
    id: "wl-pre-passive",
    parcelId: "UNPARCELED:2026-9995",
    appNo: "2026-9995",
    hcadAccount: "",
    designation: "",
    historicDistrict: "",
    historicDistrictClearedByHuman: true,
    protectionLevel: "none",
  };
  applyAgendaPassiveEditToWatchProperty({
    existing: preHcadWatch,
    platItem: { app: "2026-9995", hcad: "0530390000895", hd: "Old Sixth Ward" },
    review: { hcad: "0530390000895", designation: "Good Brick Award" },
    resolvedHcad: "0530390000895",
    designationState: {
      designationSummary: "Good Brick Award; City historic district (Old Sixth Ward)",
      historicDistrict: "Old Sixth Ward",
      protectionLevel: "binding",
      isExplicitNone: false,
    },
    designationEdited: true,
    clearHumanSuppression: true,
    agendaOwnParcelId: "0530390000895",
  });
  assert.equal(preHcadWatch.designation, "");
  assert.equal(preHcadWatch.historicDistrict, "");
  assert.equal(preHcadWatch.historicDistrictClearedByHuman, true);
  assert.equal(preHcadWatch.protectionLevel, "none");
});

test("applyAgendaConfirmToReviewAndWatchProperty preserves human-cleared Watchlist neighborhood", () => {
  const clearedNbWatch = {
    id: "wl-cleared-nb",
    parcelId: "0530390000603",
    hcadAccount: "0530390000603",
    neighborhood: "",
    neighborhoodEditedByHuman: true,
    tier: "2",
    trackerStatus: "Monitoring",
  };
  applyAgendaConfirmToReviewAndWatchProperty({
    review: { tier: "1", hcad: "0530390000603" },
    platItem: {
      app: "2026-9973",
      name: "Sample Replat",
      hcad: "0530390000603",
      superN: "GREATER THIRD WARD",
    },
    existing: clearedNbWatch,
    tier: "1",
    explicitConfirm: true,
    resolvedMeta: { resolvedNb: "GREATER THIRD WARD" },
    agendaOwnParcelId: "0530390000603",
    nowIso: "2026-12-06T12:30:00Z",
    reviewerId: "Preservation Staff",
  });
  assert.equal(clearedNbWatch.neighborhood, "");
});

test("applyAgendaConfirmToReviewAndWatchProperty preserves existing Watchlist designations on pre_hcad_same_app and unchecked #r-des", async (t) => {
  const platItem = { app: "2026-9988", hcad: "0530390000808", hd: "", atlas: { designations: [] } };
  const uncheckedRev = { hcad: "0530390000808", tier: "1", designation: UNCHECKED_DESIGNATION };
  const defaultNoneMeta = {
    resolvedHcad: "0530390000808",
    designationState: {
      designationSummary: "None found",
      historicDistrict: "",
      protectionLevel: "none",
      isExplicitNone: false,
    },
  };

  await t.test("pre_hcad_same_app dossier keeps Protected Landmark and binding protection", () => {
    const preHcadWatch = {
      id: "wl-pre-hcad",
      parcelId: "UNPARCELED:2026-9988",
      appNo: "2026-9988",
      hcadAccount: "",
      designation: "Protected Landmark",
      protectionLevel: "binding",
      tier: "2",
      trackerStatus: "Monitoring",
    };
    applyAgendaConfirmToReviewAndWatchProperty({
      review: uncheckedRev,
      platItem,
      existing: preHcadWatch,
      tier: "1",
      explicitConfirm: true,
      agendaOwnParcelId: "0530390000808",
      resolvedMeta: defaultNoneMeta,
      nowIso: "2026-12-06T12:15:00Z",
      reviewerId: "Preservation Staff",
    });
    assert.equal(preHcadWatch.designation, "Protected Landmark");
    assert.equal(preHcadWatch.protectionLevel, "binding");
  });

  await t.test("same_parcel dossier with unchecked #r-des stays in backfill mode and keeps Protected Landmark", () => {
    const sameParcelWatch = {
      id: "wl-same-parcel",
      parcelId: "0530390000808",
      appNo: "2026-9988",
      hcadAccount: "0530390000808",
      designation: "Protected Landmark",
      protectionLevel: "binding",
      tier: "2",
      trackerStatus: "Monitoring",
    };
    applyAgendaConfirmToReviewAndWatchProperty({
      review: uncheckedRev,
      platItem,
      existing: sameParcelWatch,
      tier: "1",
      explicitConfirm: true,
      agendaOwnParcelId: "0530390000808",
      resolvedMeta: defaultNoneMeta,
      nowIso: "2026-12-06T12:16:00Z",
      reviewerId: "Preservation Staff",
    });
    assert.equal(sameParcelWatch.designation, "Protected Landmark");
    assert.equal(sameParcelWatch.protectionLevel, "binding");
  });
});

test("syncWatchlistPropertySaveToCycles removes designation from humanEditedFields when Watchlist resets to unchecked", () => {
  const campusIndex = buildCampusParcelIndex([
    {
      parcel_id: "CAMPUS:SAMPLE_SCHOOL",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222",
    },
  ]);
  const resetCycles = {
    "2026-10-15": {
      items: [{ app: "2026-9985", hcad: "0530390000805", name: "Sample Unchecked Sync" }],
      reviews: {
        "2026-9985": {
          parcelId: "0530390000805",
          hcad: "0530390000805",
          designation: "",
          humanEditedFields: ["designation", "why"],
          updated: "2026-12-06T11:00:00Z",
        },
      },
    },
  };
  syncWatchlistPropertySaveToCycles({
    saved: {
      id: "wl-unchecked-sync",
      parcelId: "0530390000805",
      appNo: "2026-9985",
      hcadAccount: "0530390000805",
      address: "805 SAMPLE SYNC ST",
      designation: UNCHECKED_DESIGNATION,
      tier: "2",
      trackerStatus: "Monitoring",
    },
    yearPlan: { shouldSyncCycle: false },
    watchOwnParcelId: "0530390000805",
    designationChanged: true,
    cycles: resetCycles,
    cycleOrder: ["2026-10-15"],
    nowIso: "2026-12-06T12:00:00Z",
    campusIndex,
  });
  const syncedHumanEdited = resetCycles["2026-10-15"].reviews["2026-9985"].humanEditedFields || [];
  assert.equal(syncedHumanEdited.includes("designation"), false);
  assert.equal(syncedHumanEdited.includes("why"), true);
});

test("propagatePlatReviewFieldsAcrossCycles enforces symmetric HCAD matching for designation edits and resets", async (t) => {
  await t.test("supersedes stale same-HCAD peer human locks while protecting wider assemblages", () => {
    const cycles = {
      "2026-10-01": {
        items: [
          { app: "2026-9501", hcad: "0999999000001", name: "Sample Plat", continuityKey: "CK:9501" },
          {
            app: "2026-9502",
            hcad: "0999999000001, 0999999000002",
            name: "Wider Assemblage",
            continuityKey: "CK:9501",
          },
        ],
        reviews: {
          "2026-9501": {
            hcad: "0999999000001",
            designation: "None found",
            humanEditedFields: ["designation", "why"],
            carriedFields: [],
          },
          "2026-9502": {
            hcad: "0999999000001, 0999999000002",
            designation: "City historic district",
            humanEditedFields: [],
            carriedFields: [],
          },
        },
      },
      "2026-10-15": {
        items: [
          { app: "2026-9501", hcad: "0999999000001", name: "Sample Plat", continuityKey: "CK:9501" },
        ],
        reviews: {
          "2026-9501": {
            hcad: "0999999000001",
            designation: "Protected Landmark",
            humanEditedFields: ["designation"],
          },
        },
      },
    };
    propagatePlatReviewFieldsAcrossCycles(
      cycles,
      ["2026-10-01", "2026-10-15"],
      "2026-10-15",
      cycles["2026-10-15"].items[0],
      ["designation"],
      "2026-12-06T12:00:00Z"
    );
    assert.equal(cycles["2026-10-01"].reviews["2026-9501"].designation, "Protected Landmark");
    assert.deepEqual(cycles["2026-10-01"].reviews["2026-9501"].humanEditedFields, ["why"]);
    assert.equal(
      cycles["2026-10-01"].reviews["2026-9501"].carriedFields.includes("designation"),
      true
    );
    assert.equal(cycles["2026-10-01"].reviews["2026-9502"].designation, "City historic district");

    cycles["2026-10-15"].reviews["2026-9501"].designation = UNCHECKED_DESIGNATION;
    propagatePlatReviewFieldsAcrossCycles(
      cycles,
      ["2026-10-01", "2026-10-15"],
      "2026-10-15",
      cycles["2026-10-15"].items[0],
      ["designation"],
      "2026-12-06T12:05:00Z"
    );
    assert.equal(cycles["2026-10-01"].reviews["2026-9501"].designation, UNCHECKED_DESIGNATION);
    assert.equal(
      cycles["2026-10-01"].reviews["2026-9501"].carriedFields.includes("designation"),
      false
    );
  });

  await t.test("blocks unparceled (zero-HCAD) designation edits from overwriting multi-HCAD peers", () => {
    const cycles = {
      "2026-10-01": {
        items: [
          {
            app: "2026-9502",
            hcad: "0999999000001, 0999999000002",
            name: "Multi-Lot Historic Site",
            continuityKey: "CK:9502",
          },
        ],
        reviews: {
          "2026-9502": {
            hcad: "0999999000001, 0999999000002",
            designation: "Protected Landmark",
            humanEditedFields: ["designation"],
            carriedFields: [],
          },
        },
      },
      "2026-10-15": {
        items: [{ app: "2026-9502", hcad: "", name: "Multi-Lot Historic Site", continuityKey: "CK:9502" }],
        reviews: {
          "2026-9502": { hcad: "", designation: "None found", humanEditedFields: ["designation"] },
        },
      },
    };
    propagatePlatReviewFieldsAcrossCycles(
      cycles,
      ["2026-10-01", "2026-10-15"],
      "2026-10-15",
      cycles["2026-10-15"].items[0],
      ["designation"],
      "2026-12-06T12:10:00Z"
    );
    assert.equal(cycles["2026-10-01"].reviews["2026-9502"].designation, "Protected Landmark");
    assert.deepEqual(cycles["2026-10-01"].reviews["2026-9502"].humanEditedFields, ["designation"]);
  });

  await t.test("blocks wider multi-HCAD edits from overwriting narrower single-lot peers while updating unparceled peers", () => {
    const cycles = {
      "2026-09-03": {
        items: [{ app: "2026-1000", hcad: "", name: "Expanding Replat", continuityKey: "CK:1000" }],
        reviews: {
          "2026-1000": {
            hcad: "",
            designation: UNCHECKED_DESIGNATION,
            humanEditedFields: [],
            carriedFields: [],
          },
        },
      },
      "2026-09-17": {
        items: [
          {
            app: "2026-1000",
            hcad: "0421000000102",
            name: "Expanding Replat",
            continuityKey: "CK:1000",
          },
        ],
        reviews: {
          "2026-1000": {
            hcad: "0421000000102",
            designation: "None found",
            humanEditedFields: ["designation"],
            carriedFields: [],
          },
        },
      },
      "2026-10-01": {
        items: [
          {
            app: "2026-1000",
            hcad: "0421000000101, 0421000000102",
            name: "Expanding Replat",
            continuityKey: "CK:1000",
          },
        ],
        reviews: {
          "2026-1000": {
            hcad: "0421000000101, 0421000000102",
            designation: "City Landmark",
            humanEditedFields: ["designation"],
          },
        },
      },
    };
    propagatePlatReviewFieldsAcrossCycles(
      cycles,
      ["2026-09-03", "2026-09-17", "2026-10-01"],
      "2026-10-01",
      cycles["2026-10-01"].items[0],
      ["designation"],
      "2026-12-06T12:25:00Z"
    );
    assert.equal(cycles["2026-09-17"].reviews["2026-1000"].designation, "None found");
    assert.deepEqual(cycles["2026-09-17"].reviews["2026-1000"].humanEditedFields, ["designation"]);
    assert.equal(cycles["2026-09-03"].reviews["2026-1000"].designation, "City Landmark");
  });
});

test("applyWatchlistDirectDesignationEdit Not checked yet unlatches historicDistrictClearedByHuman while blank clear keeps latch", () => {
  const noneFoundWatch = {
    id: "wl-reset-unchecked",
    designation: "None found",
    designationExplicitNone: true,
    historicDistrict: "",
    historicDistrictClearedByHuman: false,
    protectionLevel: "none",
  };
  assert.equal(applyWatchlistDirectDesignationEdit(noneFoundWatch, UNCHECKED_DESIGNATION), true);
  assert.equal(noneFoundWatch.designation, UNCHECKED_DESIGNATION);
  assert.equal(noneFoundWatch.designationExplicitNone, false);
  assert.equal(noneFoundWatch.historicDistrictClearedByHuman, false);
  const reEvaluated = resolveParcelDesignationState({
    platItem: { app: "2026-9650", hd: "Old Sixth Ward" },
    review: null,
    cloudParcel: null,
    watchProp: noneFoundWatch,
  });
  assert.equal(reEvaluated.protectionLevel, "binding");
  assert.equal(reEvaluated.historicDistrict, "Old Sixth Ward");

  const hdWatch = {
    id: "wl-clear-blank",
    designation: "City historic district (Old Sixth Ward)",
    designationExplicitNone: false,
    historicDistrict: "Old Sixth Ward",
    historicDistrictClearedByHuman: false,
    protectionLevel: "binding",
  };
  assert.equal(applyWatchlistDirectDesignationEdit(hdWatch, ""), true);
  assert.equal(hdWatch.historicDistrictClearedByHuman, true);
});

test("applyWatchlistDirectDesignationEdit normalizes explicit bare None and latches unlatched None found dossiers", () => {
  const populated = normalizeWatchProperty({
    id: "wl-bare-none-populated",
    parcelId: "0530390000901",
    address: "901 SAMPLE BARE NONE ST",
    hcadAccount: "0530390000901",
    yearBuilt: "1928",
    designation: "Protected Landmark",
    historicDistrict: "Old Sixth Ward",
    protectionLevel: "binding",
  });
  assert.equal(applyWatchlistDirectDesignationEdit(populated, "None"), true);
  assert.equal(populated.designation, "None found");
  assert.equal(populated.designationExplicitNone, true);
  assert.equal(populated.historicDistrict, "");
  assert.equal(populated.historicDistrictClearedByHuman, true);
  assert.equal(populated.protectionLevel, "none");

  const blankDossier = normalizeWatchProperty({
    id: "wl-bare-none-blank",
    parcelId: "0530390000902",
    address: "902 SAMPLE BARE NONE ST",
    hcadAccount: "0530390000902",
    yearBuilt: "1932",
    designation: "",
  });
  assert.equal(applyWatchlistDirectDesignationEdit(blankDossier, " none "), true);
  assert.equal(blankDossier.designation, "None found");
  assert.equal(blankDossier.designationExplicitNone, true);
  assert.equal(blankDossier.protectionLevel, "none");
  assert.equal(applyWatchlistDirectDesignationEdit(blankDossier, "None"), false);

  // Untouched legacy bare "None" dossier stays a strict no-op on unchanged save
  const legacyBareNone = {
    id: "wl-legacy-bare-none",
    designation: "None",
    designationExplicitNone: false,
    historicDistrict: "",
    protectionLevel: "none",
  };
  assert.equal(applyWatchlistDirectDesignationEdit(legacyBareNone, "None"), false);
  assert.equal(legacyBareNone.designation, "None");
  assert.equal(legacyBareNone.designationExplicitNone, false);

  // Unchecked Agenda promotion (defaultDesignation: "") starts blank so staff can later latch "None found"
  const uncheckedPromoted = normalizeWatchProperty({
    id: "wl-unchecked-promoted",
    designation: "",
    designationExplicitNone: false,
    historicDistrict: "",
    protectionLevel: "none",
  });
  const uncheckedState = resolveParcelDesignationState({
    platItem: { app: "2026-9620", hd: "", atlas: { designations: [] } },
    review: { designation: "Not checked yet" },
    defaultDesignation: "",
  });
  applyDesignationStateToWatchProperty(uncheckedPromoted, uncheckedState);
  assert.equal(uncheckedPromoted.designation, "");
  assert.equal(uncheckedPromoted.designationExplicitNone, false);
  assert.equal(applyWatchlistDirectDesignationEdit(uncheckedPromoted, "None found"), true);
  assert.equal(uncheckedPromoted.designation, "None found");
  assert.equal(uncheckedPromoted.designationExplicitNone, true);
  // Once latched, re-saving "None found" is a strict no-op
  assert.equal(applyWatchlistDirectDesignationEdit(uncheckedPromoted, "None found"), false);
});

test("normalizeWatchProperty upgrades stale protectionLevel via historicDistrict and round-trips contributingOverride, custom areaIds, and yearClearedByHuman", () => {
  const hdWatchProp = normalizeWatchProperty({
    id: "plat-DPV-26083840",
    parcelId: "0530390000003",
    address: "1323 SAMPLE BLVD",
    hcadAccount: "0530390000003",
    yearBuilt: "1923",
    designation: "None found",
    protectionLevel: "none",
    historicDistrict: "Sample Historic District",
    reviewStatus: "not_reviewed",
    significanceLevel: "",
    recommendedSignificance: "",
    threatStage: 5,
    tier: "1",
    tierConfirmed: true,
  });
  assert.equal(hdWatchProp.historicDistrict, "Sample Historic District");
  assert.equal(hdWatchProp.protectionLevel, "binding");
  assert.equal(hdWatchProp.contributingStatus, "contributing");
  assert.equal(hdWatchProp.attentionLevel, "act");

  // Round-trip idempotency for contributingOverride, custom areaIds, and cleared yearBuilt
  const customWatch = normalizeWatchProperty({
    id: "wl-custom-rt",
    parcelId: "0530390000077",
    address: "1700 SAMPLE CUSTOM ST",
    hcadAccount: "0530390000077",
    yearBuilt: "1928",
    yearClearedByHuman: true,
    areaIds: "area:priority:sunnyside; area:custom:corridor",
    contributingOverride: "non_contributing",
    neighborhood: "KINGWOOD AREA",
    tier: "2",
    tierConfirmed: true,
    updatedAt: "2026-12-06T09:00:00Z",
  });
  assert.equal(customWatch.yearClearedByHuman, false, "Standing yearBuilt overrides stale yearClearedByHuman flag");

  const clearedWatch = normalizeWatchProperty({
    id: "wl-cleared-rt",
    parcelId: "0530390000078",
    address: "1701 SAMPLE CLEARED ST",
    hcadAccount: "0530390000078",
    yearBuilt: "0",
    yearClearedByHuman: true,
    areaIds: "area:priority:sunnyside; area:custom:corridor",
    contributingOverride: "contributing",
    tier: "2",
    tierConfirmed: true,
    updatedAt: "2026-12-06T09:00:00Z",
  });
  assert.equal(clearedWatch.yearBuilt, "");
  assert.equal(clearedWatch.yearClearedByHuman, true);
  assert.equal(clearedWatch.areaIds, "area:priority:sunnyside; area:custom:corridor");
  assert.equal(clearedWatch.contributingOverride, "contributing");
  assert.equal(clearedWatch.contributingStatus, "contributing");

  const serialized = serializeWatchPropertyForSync(clearedWatch, "Preservation Staff", "2026-12-06T09:05:00Z");
  const reconciled = reconcileWatchlistProperty(null, serialized, serialized);
  assert.equal(reconciled.areaIds, "area:priority:sunnyside; area:custom:corridor");
  assert.equal(reconciled.contributingOverride, "contributing");
  assert.equal(reconciled.contributingStatus, "contributing");
  assert.equal(reconciled.yearBuilt, "");
  assert.equal(reconciled.yearClearedByHuman, true);

  // Out-of-bounds year text (e.g. 2099) must not count as a standing historic year
  const outOfRangeYear = normalizeWatchProperty({
    id: "wl-bad-year",
    parcelId: "0530390000079",
    address: "1702 SAMPLE BAD YEAR ST",
    hcadAccount: "0530390000079",
    yearBuilt: "2099",
    neighborhood: "GREATER THIRD WARD",
    tier: "2",
    tierConfirmed: true,
  });
  assert.equal(outOfRangeYear.contributingStatus, "non_contributing");
});

test("resolveEffectiveParcelAssessment respects explicit human None found override and preserves binding protection on co-designated HD parcels", () => {
  const hdWatchProp = normalizeWatchProperty({
    id: "plat-DPV-26083840",
    parcelId: "0530390000003",
    address: "1323 SAMPLE BLVD",
    hcadAccount: "0530390000003",
    yearBuilt: "1923",
    designation: "None found",
    protectionLevel: "none",
    historicDistrict: "Sample Historic District",
    threatStage: 5,
    tier: "1",
    tierConfirmed: true,
  });
  const wlHdAssess = resolveEffectiveParcelAssessment({
    platItem: null,
    watchProp: hdWatchProp,
    review: {},
  });
  assert.equal(wlHdAssess.parcel.protection_level, "binding");
  assert.equal(wlHdAssess.parcel.contributing_status, "contributing");

  const explicitOverrideAssess = resolveEffectiveParcelAssessment({
    platItem: {
      app: "2026-9955",
      name: "Sample Boundary Edge Lot",
      hd: "Sample Historic District",
      hcad: "0530390000088",
      atlas: {
        primaryAddress: "1400 SAMPLE EDGE ST",
        earliestYearBuilt: 1930,
        designations: ["City historic district (Sample Historic District)"],
      },
    },
    review: { designation: "None found" },
  });
  assert.equal(explicitOverrideAssess.parcel.designation_summary, "None found");
  assert.equal(explicitOverrideAssess.parcel.protection_level, "none");
  assert.equal(explicitOverrideAssess.parcel.contributing_status, "outside_area");
  assert.equal(explicitOverrideAssess.attentionLevel, "record");

  for (const extraDesig of [["Good Brick Award"], ["National Register (individual)"]]) {
    const coDesigAssess = resolveEffectiveParcelAssessment({
      platItem: {
        app: "2026-9960",
        name: "Sample Montrose District House",
        superN: "NEARTROWN - MONTROSE",
        hd: "Sample Montrose Historic District",
        hcad: "0530390000090",
        atlas: {
          primaryAddress: "1500 SAMPLE MONTROSE ST",
          earliestYearBuilt: 1924,
          designations: extraDesig,
        },
      },
      review: {},
      parcelsById: new Map([
        [
          "0530390000090",
          {
            parcel_id: "0530390000090",
            hcad_num: "0530390000090",
            year_built: 1924,
            threat_stage: 5,
            advocacy_status: "monitoring",
          },
        ],
      ]),
    });
    assert.equal(coDesigAssess.parcel.protection_level, "binding");
    assert.equal(coDesigAssess.parcel.contributing_status, "contributing");
    assert.equal(coDesigAssess.attentionLevel, "act");
    assert.match(coDesigAssess.parcel.designation_summary, /City historic district \(Sample Montrose Historic District\)/i);
  }
});

test("applyAgendaConfirmToReviewAndWatchProperty with resolvedMeta.designationState syncs explicit None found and survives reconciliation", () => {
  const linkedExisting = normalizeWatchProperty({
    id: "plat-2026-9955",
    parcelId: "0530390000088",
    address: "1400 SAMPLE EDGE ST",
    hcadAccount: "0530390000088",
    yearBuilt: "1930",
    designation: "City historic district (Sample Historic District)",
    historicDistrict: "Sample Historic District",
    protectionLevel: "binding",
    tier: "1",
    tierConfirmed: true,
    updatedAt: "2026-12-05T12:00:00Z",
  });
  const revOverride = { designation: "None found", tier: "2" };
  const confirmDesigState = resolveEffectiveDesignationAndProtection({
    reviewDesignation: revOverride.designation,
    watchDesignation: linkedExisting.designation,
    historicDistrict: linkedExisting.historicDistrict,
    storedProtectionLevel: linkedExisting.protectionLevel,
    defaultDesignation: "None found",
  });
  applyAgendaConfirmToReviewAndWatchProperty({
    review: revOverride,
    platItem: {
      app: "2026-9955",
      name: "Sample Boundary Edge Lot",
      hd: "Sample Historic District",
      hcad: "0530390000088",
    },
    existing: linkedExisting,
    tier: "2",
    explicitConfirm: true,
    resolvedMeta: {
      resolvedAddress: "1400 SAMPLE EDGE ST",
      resolvedHcad: "0530390000088",
      designationState: confirmDesigState,
    },
    agendaOwnParcelId: "0530390000088",
    nowIso: "2026-12-06T12:00:00Z",
    reviewerId: "staff@preservation.example.org",
  });
  const normalizedCleared = normalizeWatchProperty(linkedExisting);
  assert.equal(normalizedCleared.designation, "None found");
  assert.equal(normalizedCleared.historicDistrict, "");
  assert.equal(normalizedCleared.protectionLevel, "none");
  assert.equal(normalizedCleared.designationExplicitNone, true);

  const staticWithHd = normalizeWatchProperty({
    id: "plat-2026-9955",
    parcelId: "0530390000088",
    address: "1400 SAMPLE EDGE ST",
    hcadAccount: "0530390000088",
    historicDistrict: "Sample Historic District",
    designation: "City historic district (Sample Historic District)",
    updatedAt: "2026-12-05T00:00:00Z",
  });
  const reconciledCleared = reconcileWatchlistProperty(staticWithHd, normalizedCleared, normalizedCleared);
  assert.equal(reconciledCleared.historicDistrict, "");
  assert.equal(reconciledCleared.protectionLevel, "none");
  assert.equal(reconciledCleared.designationExplicitNone, true);
});

test("applyAgendaPassiveEditToWatchProperty preserves refined landmark designations across passive and bare-select edits", () => {
  const refinedTarget = normalizeWatchProperty({
    id: "plat-2026-9957",
    parcelId: "0530390000091",
    address: "1402 SAMPLE LANDMARK ST",
    hcadAccount: "0530390000091",
    yearBuilt: "1920",
    designation: "Protected Landmark (Allen-Paul House)",
    protectionLevel: "binding",
    tier: "1",
    tierConfirmed: true,
  });
  const staleReviewDesigState = resolveParcelDesignationState({
    platItem: { app: "2026-9957", hcad: "0530390000091" },
    review: { designation: "City Landmark" },
    watchProp: refinedTarget,
    defaultDesignation: "City Landmark",
  });
  assert.equal(
    applyAgendaPassiveEditToWatchProperty({
      existing: refinedTarget,
      platItem: { app: "2026-9957", hcad: "0530390000091" },
      review: { designation: "City Landmark" },
      designationState: staleReviewDesigState,
      designationEdited: false,
      agendaOwnParcelId: "0530390000091",
    }),
    false
  );
  assert.equal(refinedTarget.designation, "Protected Landmark (Allen-Paul House)");
  assert.equal(refinedTarget.protectionLevel, "binding");

  const passivePlmState = resolveParcelDesignationState({
    platItem: { app: "2026-9957", hcad: "0530390000091" },
    review: { designation: "Protected Landmark" },
    watchProp: refinedTarget,
    defaultDesignation: "Protected Landmark",
  });
  applyAgendaPassiveEditToWatchProperty({
    existing: refinedTarget,
    platItem: { app: "2026-9957", hcad: "0530390000091" },
    review: { designation: "Protected Landmark" },
    designationState: passivePlmState,
    designationEdited: true,
    agendaOwnParcelId: "0530390000091",
  });
  assert.equal(refinedTarget.designation, "Protected Landmark (Allen-Paul House)");
});

test("applyAgendaPassiveEditToWatchProperty applies explicit None found, protects it against later passive edits, and backfills blank designations", () => {
  const passiveTarget = normalizeWatchProperty({
    id: "plat-2026-9956",
    parcelId: "0530390000089",
    address: "1401 SAMPLE EDGE ST",
    hcadAccount: "0530390000089",
    yearBuilt: "1930",
    designation: "City historic district (Sample Historic District)",
    historicDistrict: "Sample Historic District",
    protectionLevel: "binding",
    tier: "2",
    tierConfirmed: true,
  });
  const passiveNoneState = resolveParcelDesignationState({
    platItem: { app: "2026-9956", hcad: "0530390000089", hd: "Sample Historic District" },
    review: { designation: "None found" },
    watchProp: passiveTarget,
  });
  assert.equal(
    applyAgendaPassiveEditToWatchProperty({
      existing: passiveTarget,
      platItem: { app: "2026-9956", hcad: "0530390000089", hd: "Sample Historic District" },
      review: { designation: "None found" },
      designationState: passiveNoneState,
      designationEdited: true,
      agendaOwnParcelId: "0530390000089",
    }),
    true
  );
  const normAfterPassiveNone = normalizeWatchProperty(passiveTarget);
  assert.equal(normAfterPassiveNone.designation, "None found");
  assert.equal(normAfterPassiveNone.historicDistrict, "");
  assert.equal(normAfterPassiveNone.protectionLevel, "none");
  assert.equal(normAfterPassiveNone.designationExplicitNone, true);

  assert.equal(
    applyAgendaPassiveEditToWatchProperty({
      existing: normAfterPassiveNone,
      platItem: { app: "2026-9956", hcad: "0530390000089", hd: "Sample Historic District" },
      review: { designation: "City historic district" },
      designationState: {
        designationSummary: "City historic district (Sample Historic District)",
        historicDistrict: "Sample Historic District",
        protectionLevel: "binding",
        isExplicitNone: false,
      },
      designationEdited: false,
      agendaOwnParcelId: "0530390000089",
    }),
    false
  );
  assert.equal(normAfterPassiveNone.designationExplicitNone, true);

  const blankWatch = normalizeWatchProperty({
    id: "plat-2026-9958",
    parcelId: "0530390000095",
    address: "1405 SAMPLE BLANK ST",
    hcadAccount: "0530390000095",
    yearBuilt: "1930",
    designation: "",
    tier: "2",
    tierConfirmed: true,
  });
  assert.equal(
    applyAgendaPassiveEditToWatchProperty({
      existing: blankWatch,
      platItem: { app: "2026-9958", hcad: "0530390000095" },
      review: { designation: "City Landmark" },
      designationState: {
        designationSummary: "City Landmark",
        historicDistrict: "",
        protectionLevel: "limited",
        isExplicitNone: false,
      },
      designationEdited: false,
      agendaOwnParcelId: "0530390000095",
    }),
    true
  );
  assert.equal(blankWatch.designation, "City Landmark");
  assert.equal(blankWatch.protectionLevel, "limited");
});

test("applyWatchlistDirectDesignationEdit skips unchanged saves, syncs district renames, and persists historicDistrictClearedByHuman across reconciliation", () => {
  // Unchanged save on legacy "None found" HD dossier and co-designated HD dossier must preserve binding protection
  const legacyNoneHd = normalizeWatchProperty({
    id: "wl-legacy-none-hd",
    parcelId: "0530390000093",
    address: "1404 SAMPLE LEGACY ST",
    hcadAccount: "0530390000093",
    yearBuilt: "1922",
    designation: "None found",
    historicDistrict: "Old Sixth Ward",
    tier: "1",
    tierConfirmed: true,
  });
  assert.equal(applyWatchlistDirectDesignationEdit(legacyNoneHd, "None found"), false);
  assert.equal(legacyNoneHd.historicDistrict, "Old Sixth Ward");
  assert.equal(legacyNoneHd.protectionLevel, "binding");

  const coDesigHd = normalizeWatchProperty({
    id: "wl-codesig-hd",
    parcelId: "0530390000094",
    address: "1406 SAMPLE CODESIG ST",
    hcadAccount: "0530390000094",
    yearBuilt: "1922",
    designation: "Good Brick Award",
    historicDistrict: "Old Sixth Ward",
    tier: "1",
    tierConfirmed: true,
  });
  assert.equal(applyWatchlistDirectDesignationEdit(coDesigHd, "Good Brick Award"), false);
  assert.equal(coDesigHd.historicDistrict, "Old Sixth Ward");
  assert.equal(coDesigHd.protectionLevel, "binding");

  const hdProp = normalizeWatchProperty({
    id: "wl-direct-edit",
    parcelId: "0530390000092",
    address: "1403 SAMPLE DIRECT ST",
    hcadAccount: "0530390000092",
    yearBuilt: "1925",
    designation: "City historic district (Old Sixth Ward)",
    historicDistrict: "Old Sixth Ward",
    protectionLevel: "binding",
    tier: "1",
    tierConfirmed: true,
    updatedAt: "2026-12-06T12:00:00Z",
  });

  // Switching from one City Historic District to another updates historicDistrict cleanly
  assert.equal(applyWatchlistDirectDesignationEdit(hdProp, "City historic district (Houston Heights)"), true);
  assert.equal(hdProp.designation, "City historic district (Houston Heights)");
  assert.equal(hdProp.historicDistrict, "Houston Heights");
  assert.equal(hdProp.protectionLevel, "binding");

  // Bare district edit keeps stored district name
  applyWatchlistDirectDesignationEdit(hdProp, "City historic district");
  assert.equal(hdProp.designation, "City historic district (Houston Heights)");
  assert.equal(hdProp.historicDistrict, "Houston Heights");

  // Downgrading to a non-district designation clears stale historicDistrict, latches historicDistrictClearedByHuman,
  // and blocks reconcileWatchlistProperty from resurrecting staticProp.historicDistrict
  applyWatchlistDirectDesignationEdit(hdProp, "City Landmark");
  const afterDowngrade = normalizeWatchProperty(hdProp);
  assert.equal(afterDowngrade.designation, "City Landmark");
  assert.equal(afterDowngrade.historicDistrict, "");
  assert.equal(afterDowngrade.historicDistrictClearedByHuman, true);
  assert.equal(afterDowngrade.protectionLevel, "limited");
  assert.equal(afterDowngrade.designationExplicitNone, false);

  const staticHd = normalizeWatchProperty({
    id: "wl-direct-edit",
    parcelId: "0530390000092",
    address: "1403 SAMPLE DIRECT ST",
    hcadAccount: "0530390000092",
    yearBuilt: "1925",
    designation: "City historic district (Old Sixth Ward)",
    historicDistrict: "Old Sixth Ward",
    updatedAt: "2026-12-05T00:00:00Z",
  });
  const reconciledDowngrade = reconcileWatchlistProperty(staticHd, afterDowngrade, afterDowngrade);
  assert.equal(reconciledDowngrade.historicDistrict, "");
  assert.equal(reconciledDowngrade.historicDistrictClearedByHuman, true);
  assert.equal(reconciledDowngrade.protectionLevel, "limited");

  // Conversely, when historicDistrictClearedByHuman is false, static HD enrichment upgrades protectionLevel to binding
  const unenrichedHuman = normalizeWatchProperty({
    id: "wl-direct-edit",
    parcelId: "0530390000092",
    address: "1403 SAMPLE DIRECT ST",
    hcadAccount: "0530390000092",
    yearBuilt: "1925",
    designation: "",
    historicDistrict: "",
    protectionLevel: "none",
    updatedAt: "2026-12-06T12:00:00Z",
  });
  const reconciledEnriched = reconcileWatchlistProperty(staticHd, unenrichedHuman, unenrichedHuman);
  assert.equal(reconciledEnriched.historicDistrict, "Old Sixth Ward");
  assert.equal(reconciledEnriched.protectionLevel, "binding");

  // Explicit None found clears protection and latches designationExplicitNone, then upgrade clears it
  applyWatchlistDirectDesignationEdit(afterDowngrade, "None found");
  const afterNone = normalizeWatchProperty(afterDowngrade);
  assert.equal(afterNone.designation, "None found");
  assert.equal(afterNone.protectionLevel, "none");
  assert.equal(afterNone.designationExplicitNone, true);

  applyWatchlistDirectDesignationEdit(afterNone, "Protected Landmark");
  const afterUpgrade = normalizeWatchProperty(afterNone);
  assert.equal(afterUpgrade.designation, "Protected Landmark");
  assert.equal(afterUpgrade.designationExplicitNone, false);
  assert.equal(afterUpgrade.protectionLevel, "binding");
});

test("applyAgendaPassiveEditToWatchProperty protects historicDistrict and historicDistrictClearedByHuman dossiers during backfill", () => {
  const legacyBlankDesigHd = normalizeWatchProperty({
    id: "wl-legacy-blank-hd",
    parcelId: "0530390000102",
    address: "1502 SAMPLE BLANK HD ST",
    hcadAccount: "0530390000102",
    yearBuilt: "1920",
    designation: "",
    historicDistrict: "Old Sixth Ward",
    tier: "1",
    tierConfirmed: true,
  });
  assert.equal(
    applyAgendaPassiveEditToWatchProperty({
      existing: legacyBlankDesigHd,
      platItem: { app: "2026-9971", hcad: "0530390000102" },
      review: { designation: "Good Brick Award" },
      designationState: {
        designationSummary: "Good Brick Award",
        historicDistrict: "",
        protectionLevel: "none",
        isExplicitNone: false,
      },
      designationEdited: false,
      agendaOwnParcelId: "0530390000102",
    }),
    false
  );
  assert.equal(legacyBlankDesigHd.historicDistrict, "Old Sixth Ward");
  assert.equal(legacyBlankDesigHd.protectionLevel, "binding");

  // Passive backfill also respects historicDistrictClearedByHuman when Watchlist designation is blank
  const clearedBlankWatch = normalizeWatchProperty({
    id: "wl-cleared-blank",
    parcelId: "0530390000111",
    address: "1511 SAMPLE CLEARED ST",
    hcadAccount: "0530390000111",
    yearBuilt: "1925",
    designation: "",
    historicDistrict: "",
    historicDistrictClearedByHuman: true,
    tier: "2",
    tierConfirmed: true,
  });
  assert.equal(
    applyAgendaPassiveEditToWatchProperty({
      existing: clearedBlankWatch,
      platItem: { app: "2026-9981", hcad: "0530390000111", hd: "Old Sixth Ward" },
      review: { designation: "City historic district" },
      designationState: {
        designationSummary: "City historic district (Old Sixth Ward)",
        historicDistrict: "Old Sixth Ward",
        protectionLevel: "binding",
        isExplicitNone: false,
      },
      designationEdited: false,
      agendaOwnParcelId: "0530390000111",
    }),
    false
  );
  assert.equal(clearedBlankWatch.historicDistrict, "");
  assert.equal(clearedBlankWatch.historicDistrictClearedByHuman, true);
});

test("Single-lot Agenda passive edit and confirm isolate both populated and blank CAMPUS:* Watchlist dossiers from designation leaks", () => {
  const campusWatch = normalizeWatchProperty({
    id: "wl-campus-prot",
    parcelId: "CAMPUS:HISTORIC_CHURCH",
    campusGroupId: "CAMPUS:HISTORIC_CHURCH",
    hcadAccount: "0111111000001, 0222222000002",
    address: "100 SAMPLE CAMPUS WAY",
    yearBuilt: "1918",
    designation: "Protected Landmark (Historic Church)",
    protectionLevel: "binding",
    tier: "1",
    tierConfirmed: true,
  });
  const singleLotPlat = { app: "2026-9972", hcad: "0111111000001", name: "Rear Lot Replat" };
  applyAgendaConfirmToReviewAndWatchProperty({
    review: { designation: "None found", tier: "1" },
    platItem: singleLotPlat,
    existing: campusWatch,
    tier: "1",
    explicitConfirm: true,
    resolvedMeta: {
      resolvedAddress: "100 SAMPLE CAMPUS WAY",
      resolvedHcad: "0111111000001",
      designationState: {
        designationSummary: "None found",
        historicDistrict: "",
        protectionLevel: "none",
        isExplicitNone: true,
      },
    },
    agendaOwnParcelId: "0111111000001",
    nowIso: "2026-12-06T12:00:00Z",
    reviewerId: "Preservation Staff",
  });
  assert.equal(campusWatch.designation, "Protected Landmark (Historic Church)");
  assert.equal(campusWatch.protectionLevel, "binding");
  assert.equal(campusWatch.designationExplicitNone, false);

  // Even a BLANK CAMPUS:* dossier must not inherit a single-lot Agenda filing's binding HD protection
  const blankCampusWatch = normalizeWatchProperty({
    id: "wl-campus-blank",
    parcelId: "CAMPUS:MIXED_COMPLEX",
    campusGroupId: "CAMPUS:MIXED_COMPLEX",
    hcadAccount: "0111111000003, 0222222000004",
    address: "200 SAMPLE CAMPUS WAY",
    yearBuilt: "1925",
    designation: "",
    historicDistrict: "",
    protectionLevel: "none",
    tier: "2",
    tierConfirmed: true,
  });
  const singleLotHdState = {
    designationSummary: "City historic district (Old Sixth Ward)",
    historicDistrict: "Old Sixth Ward",
    protectionLevel: "binding",
    isExplicitNone: false,
  };
  applyAgendaPassiveEditToWatchProperty({
    existing: blankCampusWatch,
    platItem: { app: "2026-9973", hcad: "0111111000003", hd: "Old Sixth Ward" },
    review: { designation: "City historic district" },
    designationState: singleLotHdState,
    designationEdited: true,
    agendaOwnParcelId: "0111111000003",
  });
  assert.equal(blankCampusWatch.designation, "");
  assert.equal(blankCampusWatch.historicDistrict, "");
  assert.equal(blankCampusWatch.protectionLevel, "none");

  applyAgendaConfirmToReviewAndWatchProperty({
    review: { designation: "City historic district", tier: "2" },
    platItem: { app: "2026-9973", hcad: "0111111000003", hd: "Old Sixth Ward" },
    existing: blankCampusWatch,
    tier: "2",
    explicitConfirm: true,
    resolvedMeta: {
      resolvedAddress: "200 SAMPLE CAMPUS WAY",
      resolvedHcad: "0111111000003",
      designationState: singleLotHdState,
    },
    agendaOwnParcelId: "0111111000003",
    nowIso: "2026-12-06T12:05:00Z",
    reviewerId: "Preservation Staff",
  });
  assert.equal(blankCampusWatch.designation, "");
  assert.equal(blankCampusWatch.historicDistrict, "");
  assert.equal(blankCampusWatch.protectionLevel, "none");
});

test("applyWatchlistDirectDesignationEdit handles legacy HD downgrades and blank/placeholder clears without resurrecting districts", () => {
  // Legacy HD dossier with empty historicDistrict field still latches historicDistrictClearedByHuman on downgrade
  const legacyTextOnlyHd = normalizeWatchProperty({
    id: "wl-legacy-text-hd",
    parcelId: "0530390000112",
    address: "1512 SAMPLE LEGACY HD ST",
    hcadAccount: "0530390000112",
    yearBuilt: "1920",
    designation: "City historic district (Old Sixth Ward)",
    historicDistrict: "",
    tier: "1",
    tierConfirmed: true,
  });
  assert.equal(applyWatchlistDirectDesignationEdit(legacyTextOnlyHd, "City Landmark"), true);
  assert.equal(legacyTextOnlyHd.designation, "City Landmark");
  assert.equal(legacyTextOnlyHd.protectionLevel, "limited");
  assert.equal(legacyTextOnlyHd.historicDistrictClearedByHuman, true);

  // Clearing a Historic District dossier to "" clears historicDistrict cleanly and latches historicDistrictClearedByHuman
  const hdToBlank = normalizeWatchProperty({
    id: "wl-hd-to-blank",
    parcelId: "0530390000113",
    address: "1513 SAMPLE HD BLANK ST",
    hcadAccount: "0530390000113",
    yearBuilt: "1920",
    designation: "City historic district (Old Sixth Ward)",
    historicDistrict: "Old Sixth Ward",
    tier: "1",
    tierConfirmed: true,
  });
  assert.equal(applyWatchlistDirectDesignationEdit(hdToBlank, ""), true);
  assert.equal(hdToBlank.designation, "");
  assert.equal(hdToBlank.historicDistrict, "");
  assert.equal(hdToBlank.protectionLevel, "none");
  assert.equal(hdToBlank.historicDistrictClearedByHuman, true);

  // Explicitly resetting to "Not checked yet" unlatches historicDistrictClearedByHuman (matching Agenda #r-des resets)
  assert.equal(applyWatchlistDirectDesignationEdit(hdToBlank, "Not checked yet"), true);
  assert.equal(hdToBlank.designation, "Not checked yet");
  assert.equal(hdToBlank.historicDistrictClearedByHuman, false);

  // Clearing a City Landmark dossier to "" unlatches stale protectionLevel
  const landmarkWatch = normalizeWatchProperty({
    id: "wl-clear-blank",
    parcelId: "0530390000103",
    address: "1503 SAMPLE CLEAR BLANK ST",
    hcadAccount: "0530390000103",
    yearBuilt: "1930",
    designation: "City Landmark",
    protectionLevel: "limited",
    tier: "2",
    tierConfirmed: true,
  });
  assert.equal(applyWatchlistDirectDesignationEdit(landmarkWatch, ""), true);
  assert.equal(landmarkWatch.designation, "");
  assert.equal(landmarkWatch.protectionLevel, "none");
});

test("Watchlist normalization keeps inferred Priority Area out of stored areaIds and reconciliation re-derives on static neighborhood enrichment", () => {
  const inferredThirdWard = normalizeWatchProperty({
    id: "wl-nb-edit",
    parcelId: "0530390000104",
    address: "1504 SAMPLE NB ST",
    hcadAccount: "0530390000104",
    yearBuilt: "1955",
    neighborhood: "GREATER THIRD WARD",
    tier: "2",
    tierConfirmed: true,
  });
  assert.equal(inferredThirdWard.areaIds, "");
  assert.equal(inferredThirdWard.contributingStatus, "contributing");
  const movedOut = normalizeWatchProperty({ ...inferredThirdWard, neighborhood: "KINGWOOD AREA" });
  assert.equal(movedOut.contributingStatus, "outside_area");

  const humanNoNb = normalizeWatchProperty({
    id: "wl-static-nb",
    parcelId: "0530390000105",
    address: "1505 SAMPLE STATIC NB ST",
    hcadAccount: "0530390000105",
    yearBuilt: "1955",
    neighborhood: "",
    superNeighborhoodMatch: "",
    tier: "2",
    tierConfirmed: true,
    updatedAt: "2026-12-06T12:00:00Z",
  });
  assert.equal(humanNoNb.contributingStatus, "outside_area");
  const staticWithNb = normalizeWatchProperty({
    id: "wl-static-nb",
    parcelId: "0530390000105",
    address: "1505 SAMPLE STATIC NB ST",
    hcadAccount: "0530390000105",
    yearBuilt: "1955",
    superNeighborhoodMatch: "GREATER THIRD WARD",
    updatedAt: "2026-12-05T00:00:00Z",
  });
  const reconciledNb = reconcileWatchlistProperty(staticWithNb, humanNoNb, humanNoNb);
  assert.equal(reconciledNb.superNeighborhoodMatch, "GREATER THIRD WARD");
  assert.equal(reconciledNb.contributingStatus, "contributing");
});

test("normalizeWatchProperty and applyDesignationStateToWatchProperty clear historicDistrictClearedByHuman on bare City historic district and parse parenthesized district names", () => {
  const normBareDistrict = normalizeWatchProperty({
    id: "wl-bare-hd-clear",
    parcelId: "0530390000201",
    address: "201 SAMPLE DISTRICT ST",
    hcadAccount: "0530390000201",
    yearBuilt: "1924",
    designation: "City historic district",
    historicDistrict: "",
    historicDistrictClearedByHuman: true,
  });
  assert.equal(normBareDistrict.historicDistrictClearedByHuman, false);
  assert.equal(normBareDistrict.protectionLevel, "binding");

  const targetProp = {
    designation: "Good Brick Award",
    historicDistrict: "",
    protectionLevel: "none",
    designationExplicitNone: false,
    historicDistrictClearedByHuman: true,
  };
  applyDesignationStateToWatchProperty(targetProp, {
    designationSummary: "City historic district",
    historicDistrict: "",
    protectionLevel: "binding",
    isExplicitNone: false,
  });
  assert.equal(targetProp.historicDistrictClearedByHuman, false);

  const parenProp = normalizeWatchProperty({
    id: "wl-paren-hd",
    parcelId: "0530390000202",
    address: "202 SAMPLE PAREN ST",
    hcadAccount: "0530390000202",
    yearBuilt: "1920",
    designation: "",
  });
  applyWatchlistDirectDesignationEdit(parenProp, "Historic District (Old Sixth Ward)");
  assert.equal(parenProp.historicDistrict, "Old Sixth Ward");
  assert.equal(parenProp.protectionLevel, "binding");
});

test("neighborhoodEditedByHuman keeps Priority Area exits and clears authoritative across normalize, reconcile, and linked Agenda assessment", () => {
  const clearedWatch = normalizeWatchProperty({
    id: "wl-nb-cleared",
    parcelId: "0530390000511",
    hcadAccount: "0530390000511",
    yearBuilt: "1948",
    neighborhood: "",
    neighborhoodEditedByHuman: true,
    superNeighborhoodMatch: "Greater Third Ward",
    subdivisionMatch: "SUNNYSIDE",
    areaIds: "",
    updatedAt: "2026-12-06T12:00:00Z",
    humanEdited: true,
  });
  assert.equal(clearedWatch.neighborhood, "");
  assert.equal(clearedWatch.neighborhoodEditedByHuman, true);
  assert.equal(clearedWatch.contributingStatus, "outside_area");

  const staticPriority = normalizeWatchProperty({
    id: "wl-nb-cleared",
    parcelId: "0530390000511",
    hcadAccount: "0530390000511",
    yearBuilt: "1948",
    neighborhood: "Greater Third Ward",
    superNeighborhoodMatch: "Greater Third Ward",
    subdivisionMatch: "SUNNYSIDE",
    areaIds: "area:priority:third_ward",
    updatedAt: "2026-12-05T12:00:00Z",
  });
  const reconciledNb = reconcileWatchlistProperty(staticPriority, clearedWatch, clearedWatch);
  assert.equal(reconciledNb.neighborhood, "");
  assert.equal(reconciledNb.neighborhoodEditedByHuman, true);
  assert.equal(reconciledNb.areaIds, "");
  assert.equal(reconciledNb.contributingStatus, "outside_area");

  // Conversely, when !neighborhoodEditedByHuman, enriching superNeighborhoodMatch copies reDerived.neighborhood back
  const blankUneditedWatch = normalizeWatchProperty({
    id: "wl-nb-blank-enrich",
    parcelId: "0530390000513",
    hcadAccount: "0530390000513",
    yearBuilt: "1948",
    neighborhood: "",
    superNeighborhoodMatch: "",
    updatedAt: "2026-12-06T12:00:00Z",
    humanEdited: true,
  });
  const staticEnrichedNb = normalizeWatchProperty({
    id: "wl-nb-blank-enrich",
    parcelId: "0530390000513",
    hcadAccount: "0530390000513",
    yearBuilt: "1948",
    neighborhood: "Greater Third Ward",
    superNeighborhoodMatch: "Greater Third Ward",
    updatedAt: "2026-12-05T12:00:00Z",
  });
  const reconciledEnrichedNb = reconcileWatchlistProperty(
    staticEnrichedNb,
    blankUneditedWatch,
    blankUneditedWatch
  );
  assert.equal(reconciledEnrichedNb.neighborhood, "Greater Third Ward");
  assert.equal(reconciledEnrichedNb.contributingStatus, "contributing");

  const linkedClearedAssess = resolveEffectiveParcelAssessment({
    platItem: {
      app: "2026-9961",
      hcad: "0530390000511",
      superN: "GREATER THIRD WARD",
      prevSub: "SUNNYSIDE",
      atlas: {
        earliestYearBuilt: 1948,
        superNeighborhoodMatch: "Greater Third Ward",
        subdivisionMatch: "SUNNYSIDE",
      },
    },
    review: { hcad: "0530390000511" },
    watchProp: reconciledNb,
    parcelsById: new Map([
      [
        "0530390000511",
        normalizeParcelRecord({
          parcel_id: "0530390000511",
          hcad_num: "0530390000511",
          year_built: 1948,
          subdivision_name: "SUNNYSIDE",
          area_ids: "",
        }),
      ],
    ]),
  });
  assert.equal(linkedClearedAssess.superNeighborhood, "");
  assert.equal(linkedClearedAssess.parcel.area_ids, "");
  assert.equal(linkedClearedAssess.parcel.contributing_status, "outside_area");
});

test("resolveEffectiveParcelAssessment overrides static platItem.superN for same-parcel Watchlist while isolating distinct campus_contains_agenda and pre_hcad_same_app Watchlist metadata", () => {
  const sameParcelAssess = resolveEffectiveParcelAssessment({
    platItem: { app: "2026-9952", hcad: "0530390000505", superN: "MIDTOWN", atlas: { earliestYearBuilt: 1950 } },
    review: { hcad: "0530390000505" },
    watchProp: {
      id: "wl-nb-override",
      parcelId: "0530390000505",
      hcadAccount: "0530390000505",
      neighborhood: "Acres Home",
      yearBuilt: "1950",
    },
  });
  assert.equal(sameParcelAssess.superNeighborhood, "Acres Home");
  assert.equal(sameParcelAssess.parcel.area_ids, "area:priority:acres_homes");
  assert.equal(sameParcelAssess.parcel.contributing_status, "contributing");

  const campusIndex = buildCampusParcelIndex([
    {
      parcel_id: "CAMPUS:SAMPLE_SCHOOL",
      hcad_num: "0530390000509",
      related_hcads: "0530390000509; 0530390000510",
    },
  ]);
  const campusContainsAssess = resolveEffectiveParcelAssessment({
    platItem: {
      app: "2026-9962",
      hcad: "0530390000509",
      superN: "MIDTOWN",
      hd: "",
      atlas: { earliestYearBuilt: 1950, designations: [] },
    },
    review: { hcad: "0530390000509" },
    watchProp: {
      id: "wl-campus-desig",
      parcelId: "CAMPUS:SAMPLE_SCHOOL",
      campusGroupId: "SAMPLE_SCHOOL",
      hcadAccount: "0530390000509, 0530390000510",
      neighborhood: "Acres Home",
      areaIds: "area:priority:acres_homes",
      subdivisionMatch: "Sunnyside",
      designation: "Protected Landmark",
      protectionLevel: "binding",
      contributingOverride: "contributing",
    },
    campusIndex,
  });
  assert.equal(campusContainsAssess.parcelRelation?.relation, "campus_contains_agenda");
  assert.equal(campusContainsAssess.superNeighborhood, "MIDTOWN");
  assert.equal(campusContainsAssess.parcel.area_ids, "");
  assert.equal(campusContainsAssess.parcel.subdivision_name, "");
  assert.equal(campusContainsAssess.parcel.designation_summary, "");
  assert.equal(campusContainsAssess.parcel.protection_level, "none");
  assert.equal(campusContainsAssess.parcel.contributing_override, "");

  const preHcadSameAppAssess = resolveEffectiveParcelAssessment({
    platItem: {
      app: "2026-9963",
      hcad: "0530390000512",
      superN: "MIDTOWN",
      hd: "Old Sixth Ward",
      atlas: { earliestYearBuilt: 1925, designations: ["City historic district (Old Sixth Ward)"] },
    },
    review: { hcad: "0530390000512" },
    watchProp: {
      id: "wl-pre-hcad",
      parcelId: "UNPARCELED:2026-9963",
      appNo: "2026-9963",
      hcadAccount: "",
      designation: "None found",
      designationExplicitNone: true,
      historicDistrictClearedByHuman: true,
      contributingOverride: "non_contributing",
    },
  });
  assert.equal(preHcadSameAppAssess.parcelRelation?.relation, "pre_hcad_same_app");
  assert.equal(preHcadSameAppAssess.parcel.protection_level, "binding");
  assert.equal(preHcadSameAppAssess.parcel.contributing_override, "");
});
