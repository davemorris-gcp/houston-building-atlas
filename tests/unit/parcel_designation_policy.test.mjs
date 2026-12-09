import test from "node:test";
import assert from "node:assert/strict";

import {
  DESIGNATION_OPTIONS,
  EXPLICIT_NONE_DESIGNATION,
  UNCHECKED_DESIGNATION,
  extractSpecificHistoricDistrictName,
  hasBindingDistrictDesignation,
  isExplicitNoneDesignation,
  isPlaceholderDesignation,
  isUncheckedDesignation,
  normalizeHumanWatchlistDesignationInput,
  resolveDesignationSelectOption,
  resolveEffectiveDesignationAndProtection,
  resolveParcelDesignationState,
  stripBindingHistoricDistrictSegments,
} from "../../app/js/parcelDesignationPolicy.js";
import { resolveEffectiveParcelAssessment } from "../../app/js/monitoringWorkbenchUi.js";
import { classifyUnscreenedPlatSuggestion } from "../../app/js/parcelMonitoringModel.js";
import {
  applyWatchlistDirectDesignationEdit,
  normalizeWatchProperty,
} from "../../app/js/watchlistSyncHelpers.js";

test("parcelDesignationPolicy predicates recognize legacy bare None, unchecked, and explicit None found cleanly", () => {
  assert.equal(UNCHECKED_DESIGNATION, "Not checked yet");
  assert.equal(EXPLICIT_NONE_DESIGNATION, "None found");
  assert.equal(normalizeHumanWatchlistDesignationInput("None"), EXPLICIT_NONE_DESIGNATION);
  assert.equal(normalizeHumanWatchlistDesignationInput(" none "), EXPLICIT_NONE_DESIGNATION);
  assert.equal(normalizeHumanWatchlistDesignationInput("City Landmark"), "City Landmark");
  assert.equal(normalizeHumanWatchlistDesignationInput(""), "");
  assert.equal(isUncheckedDesignation("Not checked yet"), true);
  assert.equal(isUncheckedDesignation("not checked yet"), true);
  assert.equal(isUncheckedDesignation("None"), false);
  assert.equal(isUncheckedDesignation("None found"), false);

  assert.equal(isExplicitNoneDesignation("None found"), true);
  assert.equal(isExplicitNoneDesignation("none found"), true);
  assert.equal(isExplicitNoneDesignation("None"), false);
  assert.equal(isExplicitNoneDesignation("Not checked yet"), false);

  assert.equal(isPlaceholderDesignation("Not checked yet"), true);
  assert.equal(isPlaceholderDesignation("None found"), true);
  assert.equal(isPlaceholderDesignation("None"), true);
  assert.equal(isPlaceholderDesignation("none"), true);
  assert.equal(isPlaceholderDesignation("City Landmark"), false);
  assert.equal(isPlaceholderDesignation(""), false);
});

test("parcelDesignationPolicy legacy bare None never shadows Atlas/Historic District metadata or maps to Other", () => {
  const legacyNoneWithHd = resolveEffectiveDesignationAndProtection({
    watchDesignation: "None",
    historicDistrict: "Old Sixth Ward",
    defaultDesignation: "None",
  });
  assert.equal(legacyNoneWithHd.designationSummary, "City historic district (Old Sixth Ward)");
  assert.equal(legacyNoneWithHd.historicDistrict, "Old Sixth Ward");
  assert.equal(legacyNoneWithHd.protectionLevel, "binding");
  assert.equal(legacyNoneWithHd.isExplicitNone, false);

  const legacyNoneWithAtlas = resolveEffectiveDesignationAndProtection({
    watchDesignation: "None",
    atlasDesignations: ["Protected Landmark (Sample Mansion)"],
    defaultDesignation: "None",
  });
  assert.equal(legacyNoneWithAtlas.designationSummary, "Protected Landmark (Sample Mansion)");
  assert.equal(legacyNoneWithAtlas.protectionLevel, "binding");
  assert.equal(legacyNoneWithAtlas.isExplicitNone, false);

  const legacyNoneAlone = resolveEffectiveDesignationAndProtection({
    watchDesignation: "None",
    defaultDesignation: "None",
  });
  assert.equal(legacyNoneAlone.designationSummary, "");
  assert.equal(legacyNoneAlone.protectionLevel, "none");
  assert.equal(legacyNoneAlone.isExplicitNone, false);

  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "None",
      designationState: legacyNoneAlone,
      validOptions: DESIGNATION_OPTIONS,
    }),
    UNCHECKED_DESIGNATION
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "",
      designationState: {
        designationSummary: "None",
        historicDistrict: "",
        protectionLevel: "none",
        isExplicitNone: false,
      },
      validOptions: DESIGNATION_OPTIONS,
    }),
    UNCHECKED_DESIGNATION
  );
});

test("parcelDesignationPolicy district parsing, stripping, and select mapping stay cohesive", () => {
  assert.equal(hasBindingDistrictDesignation("City historic district (Norhill)", ""), true);
  assert.equal(hasBindingDistrictDesignation("", "Old Sixth Ward"), true);
  assert.equal(hasBindingDistrictDesignation("National Register Historic District", ""), false);

  assert.equal(
    extractSpecificHistoricDistrictName("City Landmark; City historic district (Old Sixth Ward)"),
    "Old Sixth Ward"
  );
  assert.equal(
    extractSpecificHistoricDistrictName("Historic District (Houston Heights)"),
    "Houston Heights"
  );
  assert.equal(extractSpecificHistoricDistrictName("City historic district"), "");
  assert.equal(
    extractSpecificHistoricDistrictName("Broadacres Historic District"),
    "Broadacres Historic District"
  );
  assert.equal(
    stripBindingHistoricDistrictSegments("City Landmark; City historic district (Old Sixth Ward); Good Brick Award"),
    "City Landmark; Good Brick Award"
  );

  // Simplified resolveDesignationSelectOption consumes pre-resolved designationState directly
  const stateFromAtlas = resolveParcelDesignationState({
    platItem: {
      hd: "Old Sixth Ward",
      atlas: { designations: ["National Register (individual)"] },
    },
  });
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "",
      designationState: stateFromAtlas,
      validOptions: DESIGNATION_OPTIONS,
    }),
    "City historic district"
  );
  // Substantive reviewDesignation preserves explicit non-district selection on co-designated parcels
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "Good Brick Award",
      designationState: stateFromAtlas,
      validOptions: ["Good Brick Award", "City historic district", "None found"],
    }),
    "Good Brick Award"
  );
  // Explicit reviewDesignation="None found" overrides pre-resolved substantive designationState
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "None found",
      designationState: stateFromAtlas,
      validOptions: DESIGNATION_OPTIONS,
    }),
    "None found"
  );
});

test("resolveDesignationSelectOption maps Atlas, HD, and pre-resolved designationState onto canonical DESIGNATION_OPTIONS", () => {
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "",
      designationState: resolveEffectiveDesignationAndProtection({
        atlasDesignations: ["City historic district (Broadacres Historic District)"],
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "City historic district"
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "Not checked yet",
      designationState: resolveEffectiveDesignationAndProtection({
        reviewDesignation: "Not checked yet",
        historicDistrict: "High First Ward Historic District",
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "City historic district"
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "",
      designationState: resolveEffectiveDesignationAndProtection({
        atlasDesignations: ["City Landmark", "City historic district (Old Sixth Ward)"],
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "City historic district"
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "None found",
      designationState: resolveEffectiveDesignationAndProtection({
        reviewDesignation: "None found",
        atlasDesignations: ["City historic district (Broadacres Historic District)"],
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "None found"
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "none found",
      designationState: resolveEffectiveDesignationAndProtection({
        reviewDesignation: "none found",
        atlasDesignations: ["City historic district (Broadacres Historic District)"],
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "None found"
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "City historic district (Houston Heights)",
      designationState: resolveEffectiveDesignationAndProtection({
        reviewDesignation: "City historic district (Houston Heights)",
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "City historic district"
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "Local Heritage Plaque",
      designationState: resolveEffectiveDesignationAndProtection({
        reviewDesignation: "Local Heritage Plaque",
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "Other (see notes)"
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "Not checked yet",
      designationState: resolveEffectiveDesignationAndProtection({
        reviewDesignation: "Not checked yet",
        historicDistrict: "Sample Historic District",
        explicitNone: true,
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "None found"
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "",
      designationState: resolveEffectiveDesignationAndProtection({
        cloudDesignation: "National Register (individual); Heights Historic District",
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "City historic district"
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "",
      designationState: resolveEffectiveDesignationAndProtection({
        atlasDesignations: ["Protected Landmark (Sample Mansion)"],
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "Protected Landmark"
  );
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "",
      designationState: resolveEffectiveDesignationAndProtection({}),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "Not checked yet"
  );
  // Consumes pre-resolved designationState directly without re-reading raw Atlas/HD metadata
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "Not checked yet",
      designationState: {
        designationSummary: "City Landmark",
        historicDistrict: "",
        protectionLevel: "limited",
        isExplicitNone: false,
      },
      validOptions: DESIGNATION_OPTIONS,
    }),
    "City Landmark"
  );
});

test("resolveEffectiveDesignationAndProtection unlatches downgraded protection, rejects compound refinement, and preserves single-segment refinements", () => {
  // Persisted explicitNone stays active when Agenda review holds default "Not checked yet"
  const explicitNoneWithNotChecked = resolveEffectiveDesignationAndProtection({
    reviewDesignation: "Not checked yet",
    historicDistrict: "Sample Historic District",
    explicitNone: true,
  });
  assert.equal(explicitNoneWithNotChecked.isExplicitNone, true);
  assert.equal(explicitNoneWithNotChecked.protectionLevel, "none");

  // Substantive concrete reviewDesignation upgrades AND downgrades protection without latching stale higher protection
  const upgradeOverCloud = resolveEffectiveDesignationAndProtection({
    reviewDesignation: "Protected Landmark",
    cloudDesignation: "City Landmark",
    storedProtectionLevel: "limited",
  });
  assert.equal(upgradeOverCloud.designationSummary, "Protected Landmark");
  assert.equal(upgradeOverCloud.protectionLevel, "binding");

  const downgradeFromPlmToCityLandmark = resolveEffectiveDesignationAndProtection({
    reviewDesignation: "City Landmark",
    cloudDesignation: "Protected Landmark; City Landmark",
    storedProtectionLevel: "binding",
  });
  assert.equal(downgradeFromPlmToCityLandmark.designationSummary, "City Landmark");
  assert.equal(downgradeFromPlmToCityLandmark.protectionLevel, "limited");

  const downgradeToUnprotected = resolveEffectiveDesignationAndProtection({
    reviewDesignation: "Good Brick Award",
    cloudDesignation: "City Landmark",
    storedProtectionLevel: "limited",
  });
  assert.equal(downgradeToUnprotected.designationSummary, "Good Brick Award");
  assert.equal(downgradeToUnprotected.protectionLevel, "none");

  // "Other (see notes)" is non-concrete and retains stored statutory protection
  const otherRetainsStored = resolveEffectiveDesignationAndProtection({
    reviewDesignation: "Other (see notes)",
    storedProtectionLevel: "limited",
  });
  assert.equal(otherRetainsStored.designationSummary, "Other (see notes)");
  assert.equal(otherRetainsStored.protectionLevel, "limited");

  // Single-segment refinements preserve detailed cloud, Watchlist, Atlas, and HD names on bare <select> labels
  assert.equal(
    resolveEffectiveDesignationAndProtection({
      reviewDesignation: "City historic district",
      cloudDesignation: "City historic district (Old Sixth Ward)",
    }).designationSummary,
    "City historic district (Old Sixth Ward)"
  );
  assert.equal(
    resolveEffectiveDesignationAndProtection({
      reviewDesignation: "Protected Landmark",
      watchDesignation: "Protected Landmark (Allen-Paul House)",
    }).designationSummary,
    "Protected Landmark (Allen-Paul House)"
  );
  assert.equal(
    resolveEffectiveDesignationAndProtection({
      reviewDesignation: "City historic district",
      watchDesignation: "City historic district (Old Sixth Ward)",
      historicDistrict: "Old Sixth Ward",
    }).designationSummary,
    "City historic district (Old Sixth Ward)"
  );
});

test("resolveParcelDesignationState honors watchProp.historicDistrictClearedByHuman, strips compound district segments, and preserves stronger watchProp protectionLevel", () => {
  const clearedHdWatch = normalizeWatchProperty({
    id: "wl-cleared-hd-r7",
    parcelId: "0530390000101",
    address: "1501 SAMPLE CLEARED HD ST",
    hcadAccount: "0530390000101",
    yearBuilt: "1925",
    designation: "City Landmark",
    historicDistrict: "",
    historicDistrictClearedByHuman: true,
    protectionLevel: "limited",
    tier: "2",
    tierConfirmed: true,
  });
  const platWithStaleHd = {
    app: "2026-9970",
    name: "Sample Cleared HD Plat",
    hd: "Old Sixth Ward",
    hcad: "0530390000101",
    atlas: {
      primaryAddress: "1501 SAMPLE CLEARED HD ST",
      earliestYearBuilt: 1925,
      designations: ["City Landmark; City historic district (Old Sixth Ward)"],
    },
  };
  const staleCloudParcel = {
    parcel_id: "0530390000101",
    hcad_num: "0530390000101",
    year_built: 1925,
    designation_summary: "City historic district (Old Sixth Ward)",
    protection_level: "binding",
    threat_stage: 3,
  };
  const suppressedState = resolveParcelDesignationState({
    platItem: platWithStaleHd,
    review: { designation: "Not checked yet" },
    cloudParcel: staleCloudParcel,
    watchProp: clearedHdWatch,
  });
  assert.equal(suppressedState.designationSummary, "City Landmark");
  assert.equal(suppressedState.historicDistrict, "");
  assert.equal(suppressedState.protectionLevel, "limited");

  // Compound lookup designation preserves non-district segment when watchProp cleared only the Historic District
  const compoundLookupState = resolveParcelDesignationState({
    platItem: platWithStaleHd,
    review: { designation: "" },
    watchProp: { ...clearedHdWatch, designation: "" },
  });
  assert.equal(compoundLookupState.designationSummary, "City Landmark");
  assert.equal(compoundLookupState.historicDistrict, "");
  assert.equal(compoundLookupState.protectionLevel, "limited");

  const assessCleared = resolveEffectiveParcelAssessment({
    platItem: platWithStaleHd,
    review: { designation: "Not checked yet" },
    watchProp: clearedHdWatch,
    parcelsById: new Map([["0530390000101", staleCloudParcel]]),
  });
  assert.equal(assessCleared.designationState.historicDistrict, "");
  assert.equal(assessCleared.parcel.protection_level, "limited");

  // Explicit review "None found" still overrides even when watchProp.historicDistrictClearedByHuman is true
  const explicitNoneState = resolveParcelDesignationState({
    platItem: platWithStaleHd,
    review: { designation: "None found" },
    cloudParcel: staleCloudParcel,
    watchProp: clearedHdWatch,
  });
  assert.equal(explicitNoneState.isExplicitNone, true);
  assert.equal(explicitNoneState.protectionLevel, "none");

  // Explicit review "City historic district" re-asserts binding HD cleanly
  const reassertedState = resolveParcelDesignationState({
    platItem: platWithStaleHd,
    review: { designation: "City historic district" },
    cloudParcel: staleCloudParcel,
    watchProp: clearedHdWatch,
  });
  assert.equal(reassertedState.historicDistrict, "Old Sixth Ward");
  assert.equal(reassertedState.protectionLevel, "binding");

  // Normalized cloudParcel protection_level:"none" must not shadow stronger watchProp protectionLevel on non-regex designation
  const nonRegexProtected = resolveParcelDesignationState({
    platItem: { app: "2026-9979", hcad: "0530390000110" },
    review: { designation: "Other (see notes)" },
    cloudParcel: { parcel_id: "0530390000110", designation_summary: "", protection_level: "none" },
    watchProp: { designation: "Other (see notes)", protectionLevel: "limited" },
  });
  assert.equal(nonRegexProtected.protectionLevel, "limited");
});

test("resolveDesignationSelectOption and resolveParcelDesignationState honor explicit None precedence and Watchlist-only downgrades", () => {
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "None found",
      designationState: {
        designationSummary: "City Landmark",
        historicDistrict: "",
        protectionLevel: "limited",
        isExplicitNone: false,
      },
    }),
    "None found"
  );

  const downgraded = resolveParcelDesignationState({
    platItem: null,
    review: null,
    cloudParcel: {
      parcel_id: "0530390000203",
      designation_summary: "Protected Landmark",
      protection_level: "binding",
    },
    watchProp: {
      designation: "Good Brick Award",
      historicDistrict: "",
      protectionLevel: "none",
    },
  });
  assert.equal(downgraded.designationSummary, "Good Brick Award");
  assert.equal(downgraded.protectionLevel, "none");

  const customProt = resolveParcelDesignationState({
    platItem: null,
    review: null,
    cloudParcel: {
      parcel_id: "0530390000204",
      designation_summary: "Protected Landmark",
      protection_level: "binding",
    },
    watchProp: {
      designation: "Custom Local Overlay",
      historicDistrict: "",
      protectionLevel: "limited",
    },
  });
  assert.equal(customProt.designationSummary, "Custom Local Overlay");
  assert.equal(customProt.protectionLevel, "limited");
});

test("transitioning from explicit None found to non-district designations preserves human-cleared Historic District suppression without leaking stale cloud protection", () => {
  const explicitNoneWatch = normalizeWatchProperty({
    id: "wl-none-to-gba",
    parcelId: "0530390000501",
    address: "501 SAMPLE HD REJECT ST",
    hcadAccount: "0530390000501",
    yearBuilt: "1922",
    designation: "None found",
    historicDistrict: "",
    designationExplicitNone: true,
    historicDistrictClearedByHuman: true,
  });
  applyWatchlistDirectDesignationEdit(explicitNoneWatch, "Good Brick Award");
  const afterGba = normalizeWatchProperty(explicitNoneWatch);
  assert.equal(afterGba.designation, "Good Brick Award");
  assert.equal(afterGba.designationExplicitNone, false);
  assert.equal(afterGba.historicDistrictClearedByHuman, true);
  assert.equal(afterGba.protectionLevel, "none");

  const legacyExplicitNone = normalizeWatchProperty({
    id: "wl-legacy-none",
    parcelId: "0530390000502",
    address: "502 SAMPLE HD REJECT ST",
    hcadAccount: "0530390000502",
    yearBuilt: "1922",
    designation: "None found",
    designationExplicitNone: true,
  });
  const agendaNonDistrictOnExplicitNone = resolveParcelDesignationState({
    platItem: { app: "2026-9950", hd: "Old Sixth Ward", hcad: "0530390000502" },
    review: { designation: "Good Brick Award" },
    watchProp: legacyExplicitNone,
  });
  assert.equal(agendaNonDistrictOnExplicitNone.designationSummary, "Good Brick Award");
  assert.equal(agendaNonDistrictOnExplicitNone.historicDistrict, "");
  assert.equal(agendaNonDistrictOnExplicitNone.protectionLevel, "none");

  applyWatchlistDirectDesignationEdit(legacyExplicitNone, "City Landmark");
  assert.equal(legacyExplicitNone.historicDistrictClearedByHuman, true);
  assert.equal(legacyExplicitNone.protectionLevel, "limited");

  const customSuppressed = resolveParcelDesignationState({
    platItem: { app: "2026-9951", hd: "Old Sixth Ward", hcad: "0530390000503" },
    review: { designation: "Not checked yet" },
    cloudParcel: {
      parcel_id: "0530390000503",
      designation_summary: "City historic district (Old Sixth Ward)",
      protection_level: "binding",
    },
    watchProp: {
      designation: "Custom Local Preservation Covenant",
      historicDistrict: "",
      protectionLevel: "limited",
      historicDistrictClearedByHuman: true,
    },
  });
  assert.equal(customSuppressed.designationSummary, "Custom Local Preservation Covenant");
  assert.equal(customSuppressed.protectionLevel, "limited");

  const noLimitedLeak = resolveParcelDesignationState({
    platItem: null,
    review: null,
    cloudParcel: {
      parcel_id: "0530390000508",
      designation_summary: "City Landmark; City historic district (Old Sixth Ward)",
      protection_level: "limited",
    },
    watchProp: {
      designation: "Good Brick Award",
      historicDistrict: "",
      protectionLevel: "",
      historicDistrictClearedByHuman: true,
    },
  });
  assert.equal(noLimitedLeak.designationSummary, "Good Brick Award");
  assert.equal(noLimitedLeak.protectionLevel, "none");
});

test("Phase 0 binding-HD vacancy guard distinguishes City Historic Districts / PLMs from NRHP, Potential, and City Landmarks", () => {
  assert.equal(
    classifyUnscreenedPlatSuggestion({
      isConfirmedVacant: true,
      designations: ["City historic district (High First Ward Historic District)"],
    }).suggestionKind,
    "vacant_binding_hd"
  );
  assert.equal(
    classifyUnscreenedPlatSuggestion({
      isConfirmedVacant: true,
      historicDistrict: "Old Sixth Ward",
    }).suggestionKind,
    "vacant_binding_hd"
  );
  assert.equal(
    classifyUnscreenedPlatSuggestion({
      isConfirmedVacant: true,
      designations: ["Protected Landmark (Example Mansion)"],
    }).suggestionKind,
    "vacant_binding_hd"
  );
  assert.equal(
    classifyUnscreenedPlatSuggestion({
      isConfirmedVacant: true,
      protectionLevel: "binding",
    }).suggestionKind,
    "vacant_binding_hd"
  );
  assert.equal(
    classifyUnscreenedPlatSuggestion({
      isConfirmedVacant: true,
      designations: ["National Register Historic District (Houston Heights)"],
    }).suggestionKind,
    "closed_vacant"
  );
  assert.equal(
    classifyUnscreenedPlatSuggestion({
      isConfirmedVacant: true,
      designations: ["Potential Historic District (Montrose)"],
    }).suggestionKind,
    "closed_vacant"
  );
  assert.equal(
    classifyUnscreenedPlatSuggestion({
      isConfirmedVacant: true,
      designations: ["City Landmark"],
    }).suggestionKind,
    "closed_vacant"
  );
  assert.equal(
    classifyUnscreenedPlatSuggestion({
      isConfirmedVacant: true,
      oldestYr: 1935,
      designations: [],
    }).suggestionKind,
    "none"
  );
});

