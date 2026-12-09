/**
 * Guided Citywide Visual Chapters ("How Houston Was Built") and
 * Architect / Builder / Architectural Style Map Portfolio Engine (Priority #4).
 */

import {
  getAtlasMaxYear,
  VALID_PORTFOLIO_KINDS,
  normalizePortfolioKind,
  normalizePortfolioQuery,
} from "./filterStore.js?v=20261209a";
import {
  OWNERSHIP_TIER_ITEMS,
  resolveEffectiveOwnershipTier,
  resolveOwnershipTierColor,
} from "./palettes.js?v=20261209a";
import {
  buildTxComptrollerSearchUrl,
  buildHarrisCountyClerkRpUrl,
} from "./urlValidators.js?v=20261209a";
import {
  decodeCompactMechanicsLiens,
  decodeCompactOwnerHistory,
  filterConfidentialOwnerHistoryAndDeeds,
  formatClerkInstrumentToken,
  isConfidentialOwnerName,
  isEntityOrTrustOwnerName,
  isPlaceholderOwnerName,
  parseCompactDeedWireEntries,
} from "./clerkSearchHelpers.js?v=20261209a";

export { VALID_PORTFOLIO_KINDS, normalizePortfolioKind, normalizePortfolioQuery };

export const CITY_HISTORY_CHAPTERS = [
  {
    id: "bayous_and_two_grids",
    chapterNum: 1,
    era: "1836-1860",
    kicker: "Chapter 1 of 6 · Founding Geography",
    title: "Bayous, Buried Gullies & the Two Street Grids",
    narrative:
      "In August 1836, Augustus and John Kirby Allen commissioned Gail and Thomas H. Borden to plat 62 blocks at the navigable headwaters of Buffalo Bayou near White Oak Bayou. Because the Borden Survey aligned perpendicular to Buffalo Bayou (-34.65 degrees off cardinal North), Downtown streets tilt diagonally, whereas the January 28, 1840 Republic of Texas 3-mile square charter boundary shifted outward surveys to cardinal North-South, creating the street-grid bends still visible around Downtown.",
    keyTakeaway:
      "Turn on Historical Waterways & Gullies to see how buried ravines like Harris Gully, Slaughterpen Gully, and Pecore Gully shaped early bridge crossings and lot boundaries.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Houston, TX",
        url: "https://www.tshaonline.org/handbook/entries/houston-tx",
      },
      {
        label: "COH Landmark Report 98L057 (Kellum-Noble House)",
        url: "https://web.archive.org/web/20170203044541/http://www.houstontx.gov/planning/HistoricPres/landmarks/98L057_Kellum_Noble_House_212_Dallas.pdf",
      },
    ],
    viewport: { lng: -95.3645, lat: 29.7608, zoom: 14.3, pitch: 0 },
    statePatch: {
      colorMode: "year_built",
      renderMode: "buildings",
      minYear: 1836,
      maxYear: 1899,
      selectedDecade: "all",
      historicalSnapshotMode: false,
      syncAnnexationToTime: true,
      historicMapId: "wood_1869",
      historicMapOpacity: 74,
      layers: {
        annexations: true,
        historicalWaterways: true,
        lostHouston: true,
        landmarks: true,
        historicMap: true,
        goodBrickAwards: false,
        historicDistricts: false,
        heritageDistricts: false,
        permitWatch: false,
      },
    },
    sites: [
      {
        label: "Kellum-Noble House (1847)",
        featureId: "0400030000014#shp_44632292_the_kellum_noble_house",
        hcadNum: "0400030000013",
        lng: -95.37226,
        lat: 29.75891,
        zoom: 17.4,
      },
      {
        label: "1910 Courthouse Square",
        hcadNum: "0010310000001",
        lng: -95.35973,
        lat: 29.76109,
        zoom: 17.2,
      },
      {
        label: "First Ward / Elder St (1866 Wards)",
        hcadNum: "0052380000026",
        lng: -95.368,
        lat: 29.76883,
        zoom: 16.5,
      },
    ],
  },
  {
    id: "railroads_and_aldermanic_wards",
    chapterNum: 2,
    era: "1853-1905",
    kicker: "Chapter 2 of 6 · Rail Hub & Ward System",
    title: "Railroads, Cotton Presses & the Six Aldermanic Wards",
    narrative:
      "Starting with the Buffalo Bayou, Brazos & Colorado Railway in 1853, Houston advertised itself as 'Where Seventeen Railroads Meet the Sea.' Trunk rail corridors, yards, and bayou meanders defined Houston's historic First through Sixth Aldermanic Wards until the 1905 Progressive-era Commission Charter abolished geographic ward representation in favor of at-large commissioners.",
    keyTakeaway:
      "Although municipal wards ceased to exist legally after 1905, ward identities endured across Old Sixth Ward, Fifth Ward, Third Ward, Fourth Ward, and Second Ward.",
    citations: [
      {
        label: "TSHA Handbook of Texas: BBB&C Railway",
        url: "https://www.tshaonline.org/handbook/entries/buffalo-bayou-brazos-and-colorado-railway",
      },
      {
        label: "NRHP Union Station (#77001448)",
        url: "https://atlas.thc.texas.gov/Details/2077001448",
      },
    ],
    viewport: { lng: -95.3618, lat: 29.7642, zoom: 13.4, pitch: 0 },
    statePatch: {
      colorMode: "year_built",
      renderMode: "buildings",
      minYear: 1836,
      maxYear: 1915,
      selectedDecade: "all",
      historicalSnapshotMode: false,
      wardEra: 1903,
      layers: {
        historicWards: true,
        historicalRailroads: true,
        historicalWaterways: true,
        landmarks: true,
        historicDistricts: true,
        lostHouston: true,
        historicMap: false,
        annexations: false,
        goodBrickAwards: false,
        permitWatch: false,
      },
    },
    sites: [
      {
        label: "Union Station (1911)",
        featureId: "bld_003217",
        hcadNum: "0011020000001",
        lng: -95.35535,
        lat: 29.75725,
        zoom: 16.8,
      },
      {
        label: "Old Sixth Ward District",
        boundaryLayer: "historicDistricts",
        boundaryName: "Old Sixth Ward Historic District",
        lng: -95.3778,
        lat: 29.7676,
        zoom: 15.6,
      },
      {
        label: "Antioch Baptist (1875)",
        hcadNum: "0321670000022",
        lng: -95.37209,
        lat: 29.75627,
        zoom: 17.3,
      },
    ],
  },
  {
    id: "streetcar_suburbs_and_deeds",
    chapterNum: 3,
    era: "1891-1938",
    kicker: "Chapter 3 of 6 · Streetcars & Private Covenants",
    title: "Streetcar Suburbs & Private Deed Restrictions",
    narrative:
      "After Houston electrified its streetcar network in June 1891, land companies platted leafy residential suburbs along streetcar lines: Omaha & South Texas Land Co. in Houston Heights (1891), William A. Wilson in Woodland Heights (1907) and Eastwood (1913), J. W. Link's Houston Land Corp. in Montrose (1911), and Will Hogg and the Stude family's Varner Realty Co. in Norhill (1920). In the absence of municipal zoning, developers relied on private deed covenants to govern land use, setbacks, and architectural scale.",
    keyTakeaway:
      "After 1965, Texas Legislature authorization allowed the City of Houston Legal Department to enforce residential use, setback, and lot-size deed restrictions directly.",
    citations: [
      {
        label: "COH HPO: Norhill Historic District",
        url: "https://www.houstontx.gov/planning/HistoricPres/norhill/index.html",
      },
      {
        label: "TSHA Handbook of Texas: Houston Heights",
        url: "https://www.tshaonline.org/handbook/entries/houston-heights-tx",
      },
      {
        label: "COH Landmark Report 09L218 (Courtlandt Place)",
        url: "https://web.archive.org/web/20170202180900/https://www.houstontx.gov/planning/HistoricPres/landmarks/09L218_24_Courtlandt_Pl.pdf",
      },
    ],
    viewport: { lng: -95.3915, lat: 29.7765, zoom: 13.0, pitch: 0 },
    statePatch: {
      colorMode: "year_built",
      renderMode: "buildings",
      minYear: 1890,
      maxYear: 1939,
      selectedDecade: "all",
      historicalSnapshotMode: false,
      layers: {
        historicalRailroads: true,
        landUseProtections: true,
        historicDistricts: true,
        goodBrickAwards: true,
        landmarks: false,
        historicWards: false,
        historicMap: false,
        annexations: false,
        lostHouston: false,
        permitWatch: false,
      },
    },
    sites: [
      {
        label: "Lund House, Heights (1896)",
        featureId: "bld_000475",
        hcadNum: "0210200000029",
        lng: -95.3948,
        lat: 29.7799,
        zoom: 17.3,
      },
      {
        label: "1127 Key St, Norhill (1925)",
        hcadNum: "0621100000014",
        lng: -95.3872,
        lat: 29.79173,
        zoom: 17.4,
      },
      {
        label: "Courtlandt Place (1906)",
        boundaryLayer: "historicDistricts",
        boundaryName: "Courtlandt Place Historic District",
        lng: -95.3845,
        lat: 29.7436,
        zoom: 16.4,
      },
    ],
  },
  {
    id: "red_book_redlining_and_freeways",
    chapterNum: 4,
    era: "1915-1975",
    kicker: "Chapter 4 of 6 · Black Heritage, Redlining & Erasure",
    title: "1915 Black Houston, 1937 Redlining & Freeway Trenches",
    narrative:
      "Published for the 50th anniversary of Juneteenth, the 1915 Red Book of Houston documented 970 Black churches, schools, businesses, physicians, and civic leaders across Freedmen's Town, Third Ward, and Fifth Ward. Twenty-two years later, the 1937 federal HOLC security map placed 77.4% of graded Red Book sites inside Grade D ('Hazardous') zones, starving historic Black neighborhoods of home-rehabilitation credit before postwar I-45, I-10, and US-59 freeway trenches, urban renewal, and surface-parking clearances erased 63.7% of those 1915 parcels (leaving just 3.0% with surviving era structures).",
    keyTakeaway:
      "Even decades later, 1937 Grade D zones hold only 8 Chapter 42 Special Minimum Lot Size blocks (and 4 minimum setback blocks), compared with 153 lot-size blocks in Grade A and 192 in Grade B.",
    citations: [
      {
        label: "1915 Red Book of Houston (HPL Digital Archives)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/p17006coll18/id/297",
      },
      {
        label: "Mapping Inequality: 1937 HOLC Houston Security Map",
        url: "https://dsl.richmond.edu/panorama/redlining/map/TX/Houston/context",
      },
    ],
    viewport: { lng: -95.3748, lat: 29.7562, zoom: 13.7, pitch: 0 },
    statePatch: {
      colorMode: "year_built",
      renderMode: "buildings",
      minYear: 1836,
      get maxYear() {
        return getAtlasMaxYear();
      },
      selectedDecade: "all",
      historicalSnapshotMode: false,
      redBookCategory: "all",
      holcGradeFilter: "all",
      layers: {
        redBook1915: true,
        holc1937: true,
        lostHouston: true,
        heritageDistricts: true,
        landmarks: true,
        historicMap: false,
        historicDistricts: false,
        goodBrickAwards: false,
        permitWatch: false,
      },
    },
    sites: [
      {
        label: "Gregory School (1926)",
        hcadNum: "0050180000019",
        lng: -95.38044,
        lat: 29.75415,
        zoom: 17.2,
      },
      {
        label: "1937 HOLC Zone D-8",
        boundaryLayer: "holc1937",
        boundaryId: "holc_1937_d8",
        boundaryName: "1937 HOLC D-8 (Hazardous): Freedmen's Town / Fourth Ward",
        lng: -95.37826,
        lat: 29.75857,
        zoom: 14.3,
      },
      {
        label: "Antioch Baptist (1915 Red Book)",
        hcadNum: "0321670000022",
        lng: -95.37209,
        lat: 29.75627,
        zoom: 17.3,
      },
    ],
  },
  {
    id: "annexation_spokes_and_space_city",
    chapterNum: 5,
    era: "1945-2020",
    kicker: "Chapter 5 of 6 · Postwar Expansion & Space City",
    title: "Annexation Spokes, Ship Channel Industry & Space City",
    narrative:
      "Starting with dramatic 1948-1965 annexations and the 1963 Municipal Annexation Act (coupled with Ordinance 63-1219's narrow corridor strips), postwar boundary expansions quadrupled Houston past 430 square miles by 1965 and past 600 square miles after the 1996 Kingwood annexation, preventing suburban encirclement while incorporating postwar Modernist neighborhoods like Glenbrook Valley, the 1965 Astrodome, and Clear Lake aerospace campuses.",
    keyTakeaway:
      "Glenbrook Valley (1953-1962) became Texas's first post-World War II Mid-Century Modern municipal Historic District in 2011.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Houston, TX (Postwar Growth)",
        url: "https://www.tshaonline.org/handbook/entries/houston-tx",
      },
      {
        label: "COH Landmark Report 12L271 (Glenbrook Valley)",
        url: "https://web.archive.org/web/20200603092827/https://www.houstontx.gov/planning/HistoricPres/landmarks/12L271_Muscanere_House_7843_Santa_Elena.pdf",
      },
      {
        label: "TSHA Handbook of Texas: Astrodome",
        url: "https://www.tshaonline.org/handbook/entries/astrodome",
      },
    ],
    viewport: { lng: -95.355, lat: 29.718, zoom: 11.1, pitch: 0 },
    statePatch: {
      colorMode: "year_built",
      renderMode: "buildings",
      minYear: 1836,
      get maxYear() {
        return getAtlasMaxYear();
      },
      selectedDecade: "all",
      historicalSnapshotMode: false,
      syncAnnexationToTime: true,
      showAnnexationSpokes: true,
      layers: {
        annexations: true,
        historicDistricts: true,
        nrhpDistricts: true,
        goodBrickAwards: true,
        landmarks: false,
        redBook1915: false,
        holc1937: false,
        lostHouston: false,
        permitWatch: false,
      },
    },
    sites: [
      {
        label: "NRG Astrodome (1965)",
        featureId: "osm_city_119420928#bldg_nrg_astrodome",
        lng: -95.40773,
        lat: 29.68487,
        zoom: 15.8,
      },
      {
        label: "Glenbrook Valley Historic Dist.",
        boundaryLayer: "historicDistricts",
        boundaryName: "Glenbrook Valley Historic District",
        lng: -95.2845,
        lat: 29.6752,
        zoom: 14.6,
      },
      {
        label: "Julia Ideson Building (1926)",
        hcadNum: "0011470000001",
        lng: -95.36927,
        lat: 29.75883,
        zoom: 17.2,
      },
    ],
  },
  {
    id: "preservation_without_zoning",
    chapterNum: 6,
    get era() {
      return `1979-${getAtlasMaxYear()}`;
    },
    kicker: "Chapter 6 of 6 · Modern Preservation Toolkit",
    title: "Preservation Without Zoning: How Houston Protects Places",
    narrative:
      "Because Houston voters rejected comprehensive municipal zoning in 1948, 1962, and 1993, historic preservation operates through a layered toolkit: Chapter 33 Protected Landmarks (PLMs) and 23 Historic Districts reviewed monthly by HAHC (strengthened in 2010-2015 after regular Landmarks outside districts remained subject to 90-day demolition waivers), Chapter 42 Minimum Lot Size / Building Line blocks, 45% combined State + Federal rehab tax credits, and early-warning Permit, Plat, and HAHC monitoring.",
    keyTakeaway:
      "Switch the Cartographic Lens to 'Historic Status' to distinguish permanent PLMs and Historic District buildings from vulnerable 90-day-waiver Landmarks and 60 surveyed potential historic districts and eligible sites.",
    citations: [
      {
        label: "COH HPO: Chapter 33 Districts & Landmarks Reference",
        url: "https://www.houstontx.gov/planning/HistoricPres/District_Reference.html",
      },
      {
        label: "Preservation Houston: Good Brick Awards",
        url: "https://www.preservationhouston.org/awards",
      },
    ],
    viewport: { lng: -95.3785, lat: 29.7665, zoom: 13.1, pitch: 0 },
    statePatch: {
      colorMode: "preservation_status",
      renderMode: "buildings",
      minYear: 1836,
      get maxYear() {
        return getAtlasMaxYear();
      },
      selectedDecade: "all",
      historicalSnapshotMode: false,
      landmarkFilter: "all",
      hahcFilter: "all",
      layers: {
        permitWatch: true,
        platWatch: true,
        hahcTracker: true,
        potentialHistoricDistricts: true,
        landmarks: true,
        historicDistricts: true,
        goodBrickAwards: true,
        annexations: false,
        redBook1915: false,
        holc1937: false,
        lostHouston: false,
      },
    },
    sites: [
      {
        label: "Kirby Mansion (1894-2026 · Demolished Nov 2026)",
        hcadNum: "0152300000001",
        lng: -95.37474,
        lat: 29.75147,
        zoom: 17.3,
      },
      {
        label: "1119 Walling St (Oct '26 HAHC COA)",
        hcadNum: "0620820000016",
        lng: -95.387,
        lat: 29.80082,
        zoom: 17.3,
      },
      {
        label: "1021 Main St (First City Nat'l PLM)",
        hcadNum: "0011360000001",
        lng: -95.3649,
        lat: 29.75616,
        zoom: 17.1,
      },
    ],
  },
];

export const FEATURED_PORTFOLIO_PRESETS = [
  // Pre-1945 Master Architects
  { kind: "architect", query: "Alfred C. Finn", label: "Alfred C. Finn", subGroup: "Pre-1945 Master Architects", subtitle: "1883-1964 · Gulf Bldg, San Jacinto Monument & Downtown Towers", workCount: 31, lostCount: 8 },
  { kind: "architect", query: "John Staub", label: "John F. Staub", subGroup: "Pre-1945 Master Architects", subtitle: "1892-1981 · Bayou Bend, River Oaks, Broadacres & Rice/UH", workCount: 17, lostCount: 0 },
  { kind: "architect", query: "Birdsall P. Briscoe", label: "Birdsall P. Briscoe", subGroup: "Pre-1945 Master Architects", subtitle: "1876-1971 · Courtlandt Place, River Oaks & HABS Preservationist", workCount: 24, lostCount: 0 },
  { kind: "architect", query: "William Ward Watkin", label: "William Ward Watkin", subGroup: "Pre-1945 Master Architects", subtitle: "1886-1952 · Julia Ideson Bldg, MFAH & Founding Rice Arch. Chair", workCount: 20, lostCount: 2 },
  { kind: "architect", query: "Joseph Finger", label: "Joseph Finger", subGroup: "Pre-1945 Master Architects", subtitle: "1887-1953 · City Hall, 1940 Airport Terminal & Art Deco Master", workCount: 24, lostCount: 4 },
  { kind: "architect", query: "Sanguinet & Staats", label: "Sanguinet & Staats", subGroup: "Pre-1945 Master Architects", subtitle: "Early Steel-Frame Downtown Skyscrapers & Courtlandt Place", workCount: 24, lostCount: 7 },
  { kind: "architect", query: "Olle J. Lorehn", label: "Olle J. Lorehn", subGroup: "Pre-1945 Master Architects", subtitle: "1864-1939 · Binz Bldg, Fire Station No. 7 & Civic Landmarks", workCount: 16, lostCount: 7 },
  { kind: "architect", query: "Lamar Q. Cato", label: "Lamar Q. Cato", subGroup: "Pre-1945 Master Architects", subtitle: "1888-1948 · UH Cullen Bldg, TSU Campus & HISD Schools", workCount: 13, lostCount: 0 },
  { kind: "architect", query: "Charles Oliver", label: "Charles W. Oliver", subGroup: "Pre-1945 Master Architects", subtitle: "1892-1960 · River Oaks, Montrose & Boulevard Oaks Residences", workCount: 10, lostCount: 1 },
  { kind: "architect", query: "Maurice J. Sullivan", label: "Maurice J. Sullivan", subGroup: "Pre-1945 Master Architects", subtitle: "1884-1961 · Houston City Architect, Catholic Churches & Schools", workCount: 10, lostCount: 0 },
  { kind: "architect", query: "Eugene T. Heiner", label: "Eugene T. Heiner", subGroup: "Pre-1945 Master Architects", subtitle: "1852-1901 · 1884 Cotton Exchange, American Brewing & Victorian Blocks", workCount: 8, lostCount: 5 },
  { kind: "architect", query: "George E. Dickey", label: "George E. Dickey", subGroup: "Pre-1945 Master Architects", subtitle: "1840-c.1906 · Gilded Age Romanesque & Victorian Main St Landmarks", workCount: 5, lostCount: 5 },
  { kind: "architect", query: "Stayton Nunn", label: "Stayton Nunn", subGroup: "Pre-1945 Master Architects", subtitle: "1899-1960 · HISD Coordinating Architect, River Oaks & Civic Works", workCount: 9, lostCount: 0 },
  { kind: "architect", query: "Cameron Fairchild", label: "Cameron D. Fairchild", subGroup: "Pre-1945 Master Architects", subtitle: "1902-1985 · Texas Regionalist & Regency Homes in River Oaks", workCount: 6, lostCount: 0 },
  { kind: "architect", query: "Hedrick & Gottlieb", label: "Hedrick & Gottlieb", subGroup: "Pre-1945 Master Architects", subtitle: "1920s Skyscrapers, Niels Esperson Bldg & Medical Arts Towers", workCount: 6, lostCount: 1 },
  { kind: "architect", query: "Cram, Goodhue & Ferguson", label: "Cram, Goodhue & Ferguson", subGroup: "Pre-1945 Master Architects", subtitle: "Rice Institute 1910 Campus Plan, Lovett Hall & Trinity Church", workCount: 7, lostCount: 0 },
  { kind: "architect", query: "Nicholas J. Clayton", label: "Nicholas J. Clayton", subGroup: "Pre-1945 Master Architects", subtitle: "1840-1916 · High Victorian Gothic & Sacred Heart Co-Cathedral", workCount: 4, lostCount: 2 },
  { kind: "architect", query: "James Ruskin Bailey", label: "James Ruskin Bailey", subGroup: "Pre-1945 Master Architects", subtitle: "1889-1959 · Kirby Mansion 1928 Remodel, Sterne & Barringer-Norton Bldgs", workCount: 3, lostCount: 1 },
  { kind: "architect", query: "Joseph W. Northrop", label: "Joseph W. Northrop Jr.", subGroup: "Pre-1945 Master Architects", subtitle: "1886-1969 · Cram-Trained Residential & Church Architect", workCount: 3, lostCount: 0 },
  { kind: "architect", query: "R. D. Steele", label: "R. D. Steele", subGroup: "Pre-1945 Master Architects", subtitle: "1855-1934 · First National Bank Bldg, Carnegie Library & Mansions", workCount: 3, lostCount: 2 },
  // Modernist & Contemporary Architects
  { kind: "architect", query: "John S. Chase", label: "John S. Chase", subGroup: "Modernist & Contemporary Architects", subtitle: "1925-2012 · First Licensed Black Architect in TX, NOMA Co-Founder", workCount: 14, lostCount: 0 },
  { kind: "architect", query: "MacKie & Kamrath", label: "MacKie & Kamrath", subGroup: "Modernist & Contemporary Architects", subtitle: "Est. 1937 · Wrightian Organic Modernism, Temple Emanu El & MDA", workCount: 24, lostCount: 0 },
  { kind: "architect", query: "Philip Johnson", label: "Philip Johnson & John Burgee", subGroup: "Modernist & Contemporary Architects", subtitle: "1906-2005 · Pennzoil Place, Menil/UST, Bank of America & Williams Tower", workCount: 16, lostCount: 0 },
  { kind: "architect", query: "Caudill Rowlett Scott", label: "Caudill Rowlett Scott (CRS)", subGroup: "Modernist & Contemporary Architects", subtitle: "Pioneering Modernist Educational, Civic & Jones Hall Architecture", workCount: 12, lostCount: 0 },
  { kind: "architect", query: "Kenneth Franzheim", label: "Kenneth Franzheim", subGroup: "Modernist & Contemporary Architects", subtitle: "1890-1959 · Bank of the Southwest, Foley's & Mid-Century Corporate Towers", workCount: 11, lostCount: 5 },
  { kind: "architect", query: "Wilson, Morris, Crain & Anderson", label: "Wilson, Morris, Crain & Anderson", subGroup: "Modernist & Contemporary Architects", subtitle: "1965 Astrodome, Houston Post, One Shell Plaza & Museum Wings", workCount: 10, lostCount: 0 },
  { kind: "architect", query: "Harvin C. Moore", label: "Harvin C. Moore & Hermon Lloyd", subGroup: "Modernist & Contemporary Architects", subtitle: "Period Revival Residences, Astrodome Co-Architects & Civic Modernism", workCount: 9, lostCount: 0 },
  { kind: "architect", query: "Golemon & Rolfe", label: "Golemon & Rolfe", subGroup: "Modernist & Contemporary Architects", subtitle: "Mid-Century Modernist Schools, Churches, St. Joseph Hospital & IAH", workCount: 7, lostCount: 0 },
  { kind: "architect", query: "PGAL", label: "PGAL (Pierce Goodwin Alexander)", subGroup: "Modernist & Contemporary Architects", subtitle: "Houston Civic, Aviation, Museum & Campus Architecture (Est. 1946)", workCount: 11, lostCount: 0 },
  { kind: "architect", query: "George Pierce", label: "George Pierce & Abel B. Pierce", subGroup: "Modernist & Contemporary Architects", subtitle: "Mid-Century Modernist Campus, Civic & Commercial Landmarks", workCount: 4, lostCount: 0 },
  { kind: "architect", query: "Morris Architects", label: "Morris Architects", subGroup: "Modernist & Contemporary Architects", subtitle: "Wortham Theater Center, Downtown Civic & Cultural Landmarks", workCount: 8, lostCount: 0 },
  { kind: "architect", query: "Cesar Pelli", label: "Cesar Pelli & Associates", subGroup: "Modernist & Contemporary Architects", subtitle: "Four Leaf Towers, Herring Hall (Rice) & 1500 Louisiana", workCount: 8, lostCount: 0 },
  { kind: "architect", query: "Skidmore, Owings & Merrill", label: "SOM (Skidmore, Owings & Merrill)", subGroup: "Modernist & Contemporary Architects", subtitle: "First City National Bank (1961), Wells Fargo Plaza & Tenneco Bldg", workCount: 5, lostCount: 0 },
  { kind: "architect", query: "Hopkins Architects", label: "Hopkins Architects", subGroup: "Modernist & Contemporary Architects", subtitle: "Rice University Duncan Hall, Brockman Hall & Contemporary Campus Works", workCount: 7, lostCount: 0 },
  { kind: "architect", query: "Lake|Flato", label: "Lake|Flato Architects", subGroup: "Modernist & Contemporary Architects", subtitle: "Texas Regional Modernism, Rice University & Hermann Park Pavilions", workCount: 4, lostCount: 0 },
  { kind: "architect", query: "Machado and Silvetti", label: "Machado and Silvetti", subGroup: "Modernist & Contemporary Architects", subtitle: "Rice University Campus Halls & Contemporary Institutional Design", workCount: 4, lostCount: 0 },
  { kind: "architect", query: "Ulrich Franzen", label: "Ulrich Franzen", subGroup: "Modernist & Contemporary Architects", subtitle: "1968 Alley Theatre Brutalist Landmark", workCount: 6, lostCount: 0 },
  { kind: "architect", query: "Hamilton Brown", label: "Hamilton Brown", subGroup: "Modernist & Contemporary Architects", subtitle: "Mid-Century Modern Churches, Schools & Residential Architecture", workCount: 3, lostCount: 0 },
  // Master Builders & Historic Contractors
  { kind: "architect", query: "Russell Brown Company", label: "Russell Brown Co.", subGroup: "Master Builders & Historic Contractors", subtitle: "Early-20th-Century Pattern-Book Residences in Montrose & Courtlandt Pl", workCount: 43, lostCount: 8 },
  { kind: "architect", query: "American Construction Company", label: "American Construction Company", subGroup: "Master Builders & Historic Contractors", subtitle: "Gulf Bldg, Niels Esperson Bldg & Major Downtown High-Rise Builder", workCount: 14, lostCount: 0 },
  { kind: "architect", query: "Salisbury & McHale", label: "Salisbury & McHale", subGroup: "Master Builders & Historic Contractors", subtitle: "1920s English Cottage, Tudor & Colonial Revival Builder-Architects", workCount: 11, lostCount: 0 },
  { kind: "architect", query: "W. S. Bellows", label: "W. S. Bellows Construction Corp.", subGroup: "Master Builders & Historic Contractors", subtitle: "San Jacinto Monument, City Hall & Major Houston Skyscraper Builder", workCount: 9, lostCount: 0 },
  { kind: "architect", query: "Webber", label: "W. L. Webber & Associates", subGroup: "Master Builders & Historic Contractors", subtitle: "Early-20th-Century Streetcar Suburb Residential Builder", workCount: 6, lostCount: 0 },
  { kind: "architect", query: "Edwards & Springfield", label: "Edwards & Springfield", subGroup: "Master Builders & Historic Contractors", subtitle: "1920s Montrose, Kipling & W. Alabama Brick-Veneer Residential Builder", workCount: 6, lostCount: 0 },
  { kind: "architect", query: "Tellepsen", label: "Tellepsen Construction Co.", subGroup: "Master Builders & Historic Contractors", subtitle: "Est. 1909 · Shamrock Hotel, Jones Hall & Civic/Commercial Builder", workCount: 6, lostCount: 0 },
  { kind: "architect", query: "G. C. Curtis", label: "G. C. Curtis", subGroup: "Master Builders & Historic Contractors", subtitle: "1920s Heights, Montrose & Midtown Brick-Veneer & Apartment Builder", workCount: 5, lostCount: 0 },
  { kind: "architect", query: "Swedman & Page", label: "Swedman & Page", subGroup: "Master Builders & Historic Contractors", subtitle: "1920s Montrose, Avondale, Audubon Pl & Sunset Blvd Home Builder", workCount: 5, lostCount: 0 },
  { kind: "architect", query: "W. J. Goggan", label: "W. J. Goggan", subGroup: "Master Builders & Historic Contractors", subtitle: "1920s Montrose, Heights & Eastwood Brick-Veneer Apartment Builder", workCount: 4, lostCount: 0 },
  { kind: "architect", query: "Thos. M. Murray", label: "Thos. M. Murray", subGroup: "Master Builders & Historic Contractors", subtitle: "1920s Sunset Blvd, Lovett Blvd & Marshall St Residence Builder", workCount: 4, lostCount: 0 },
  { kind: "architect", query: "Hart Oil and Well Company", label: "Hart Oil & Well Co. (Builder)", subGroup: "Master Builders & Historic Contractors", subtitle: "Historic Residential & Commercial Builder in Houston", workCount: 4, lostCount: 0 },
  { kind: "architect", query: "Jeff Bland Lumber", label: "Jeff Bland Lumber Co. (Freedmen's Town)", subGroup: "Master Builders & Historic Contractors", subtitle: "Early-1900s Freedmen's Town Folk Victorian & Shotgun Home Builder", workCount: 4, lostCount: 0 },
  { kind: "architect", query: "T. D. Howe Construction Company", label: "T. D. Howe Construction Co.", subGroup: "Master Builders & Historic Contractors", subtitle: "St. Mary's Seminary, Trinity Church & Stowers Bldg (HMRC MSS 0223)", workCount: 3, lostCount: 0 },
  { kind: "architect", query: "Crain Ready-Cut House Co.", label: "Crain Ready-Cut House Co.", subGroup: "Master Builders & Historic Contractors", subtitle: "Pioneering Houston Prefabricated & Brick-Veneer Home Manufacturer", workCount: 3, lostCount: 0 },
  { kind: "architect", query: "Fretz Construction", label: "Fretz Construction Co.", subGroup: "Master Builders & Historic Contractors", subtitle: "1920s-1960s Houston Commercial, Industrial & Institutional Contractor", workCount: 3, lostCount: 2 },
  { kind: "architect", query: "Independence Heights Vernacular Builder", label: "Independence Heights Builders", subGroup: "Master Builders & Historic Contractors", subtitle: "Early-20th-Century Black Contractors in Texas's First Black Municipality", workCount: 3, lostCount: 3 },
  // Craftsman, Bungalow & Streetcar Suburbs
  { kind: "style", query: "Bungalow", label: "Bungalow (All Variants)", subGroup: "Craftsman, Bungalow & Streetcar Suburbs", subtitle: "1900-1938 · Norhill, Heights, Woodland Heights & Eastwood Bungalows", workCount: 1980, lostCount: 275 },
  { kind: "style", query: "Craftsman", label: "Craftsman Style", subGroup: "Craftsman, Bungalow & Streetcar Suburbs", subtitle: "1905-1935 · Exposed Rafter Tails, Tapered Columns & Deep Eaves", workCount: 1102, lostCount: 328 },
  { kind: "style", query: "Cottage", label: "Gable-Front & Pyramid Cottages", subGroup: "Craftsman, Bungalow & Streetcar Suburbs", subtitle: "1885-1930 · Hipped-Roof & Gable-Front Streetcar Suburb Cottages", workCount: 197, lostCount: 4 },
  { kind: "style", query: "Foursquare", label: "American Foursquare", subGroup: "Craftsman, Bungalow & Streetcar Suburbs", subtitle: "1900-1925 · Two-Story Cubic Massing, Hipped Dormer & Full Porch", workCount: 78, lostCount: 1 },
  { kind: "style", query: "Prairie", label: "Prairie School", subGroup: "Craftsman, Bungalow & Streetcar Suburbs", subtitle: "1905-1925 · Low Hipped Roofs, Horizontal Banding & Broad Eaves", workCount: 66, lostCount: 6 },
  // Victorian & 19th-Century Styles
  { kind: "style", query: "Queen Anne", label: "Queen Anne Victorian", subGroup: "Victorian & 19th-Century Styles", subtitle: "1880-1910 · Turrets, Wraparound Porches & Shingle Gables", workCount: 420, lostCount: 8 },
  { kind: "style", query: "Folk Victorian", label: "Folk Victorian", subGroup: "Victorian & 19th-Century Styles", subtitle: "1875-1910 · Turned Spindlework Trim on Simple Gable Forms", workCount: 63, lostCount: 3 },
  { kind: "style", query: "Gothic Revival", label: "Gothic Revival", subGroup: "Victorian & 19th-Century Styles", subtitle: "1865-1940 · Pointed-Arch Lancet Windows, Buttresses & Spires", workCount: 31, lostCount: 4 },
  { kind: "style", query: "Italianate", label: "Italianate", subGroup: "Victorian & 19th-Century Styles", subtitle: "1860-1895 · Bracketed Cornices, Tall Hooded Windows & Cupolas", workCount: 25, lostCount: 6 },
  { kind: "style", query: "Romanesque", label: "Romanesque Revival", subGroup: "Victorian & 19th-Century Styles", subtitle: "1880-1905 · Heavy Round Masonry Arches & Rusticated Stone Trim", workCount: 29, lostCount: 11 },
  { kind: "style", query: "Greek Revival", label: "Greek Revival", subGroup: "Victorian & 19th-Century Styles", subtitle: "1840-1885 · Classical Pediments, Transom Doors & Full-Width Porches", workCount: 20, lostCount: 3 },
  { kind: "style", query: "Shotgun", label: "Shotgun & Folk Vernacular", subGroup: "Victorian & 19th-Century Styles", subtitle: "1875-1925 · Single-Room-Wide Linear Homes Across Historic Wards", workCount: 7, lostCount: 1 },
  { kind: "style", query: "Second Empire", label: "Second Empire", subGroup: "Victorian & 19th-Century Styles", subtitle: "1870-1895 · Mansard Roofs with Dormers & Cast-Iron Cresting", workCount: 5, lostCount: 2 },
  // Period Revival & Classical Styles
  { kind: "style", query: "Colonial Revival", label: "Colonial Revival", subGroup: "Period Revival & Classical Styles", subtitle: "1895-1955 · Symmetrical Facades, Pedimented Entries & Multi-Pane Sash", workCount: 218, lostCount: 5 },
  { kind: "style", query: "English", label: "English Cottage & Picturesque", subGroup: "Period Revival & Classical Styles", subtitle: "1920-1940 · Asymmetrical Brick Gables, Arched Doors & Storybook Massing", workCount: 87, lostCount: 0 },
  { kind: "style", query: "Tudor Revival", label: "Tudor Revival Style", subGroup: "Period Revival & Classical Styles", subtitle: "1915-1940 · Steep Cross Gables, Half-Timbering & Leaded Casements", workCount: 53, lostCount: 1 },
  { kind: "style", query: "Georgian Revival", label: "Georgian Revival", subGroup: "Period Revival & Classical Styles", subtitle: "1910-1945 · Formal Red-Brick Symmetry, Dentil Cornices & Palladian Motifs", workCount: 30, lostCount: 1 },
  { kind: "style", query: "French", label: "French Eclectic & Normandy", subGroup: "Period Revival & Classical Styles", subtitle: "1920-1945 · Steep Hipped Roofs, Round Stair Towers & Casement Windows", workCount: 29, lostCount: 2 },
  { kind: "style", query: "Beaux-Arts", label: "Beaux-Arts Classicism", subGroup: "Period Revival & Classical Styles", subtitle: "1895-1930 · Paired Columns, Sculptural Cartouches & Civic Grandeur", workCount: 31, lostCount: 10 },
  { kind: "style", query: "Neoclassical", label: "Neoclassical & Classical Revival", subGroup: "Period Revival & Classical Styles", subtitle: "1895-1940 · Monumental Colonnades, Porticos & Limestone Facades", workCount: 26, lostCount: 1 },
  { kind: "style", query: "Spanish", label: "Spanish Eclectic & Mediterranean", subGroup: "Period Revival & Classical Styles", subtitle: "1915-1940 · Red Barrel Tile Roofs, Stucco Walls & Arched Loggias", workCount: 30, lostCount: 4 },
  { kind: "style", query: "Renaissance Revival", label: "Renaissance Revival", subGroup: "Period Revival & Classical Styles", subtitle: "1900-1935 · Rusticated Ground Stories, Quoins & Bracketed Cornices", workCount: 25, lostCount: 6 },
  { kind: "style", query: "Mission", label: "Mission Revival", subGroup: "Period Revival & Classical Styles", subtitle: "1905-1935 · Shaped Espadana Parapets, Clay Tile & Stucco Arcades", workCount: 11, lostCount: 1 },
  // Art Deco, Moderne & Modernism
  { kind: "style", query: "Ranch", label: "Traditional & Mid-Century Ranch", subGroup: "Art Deco, Moderne & Modernism", subtitle: "1945-1975 · Single-Story Postwar Suburban & Tudor/Modern Ranch Homes", workCount: 927, lostCount: 0 },
  { kind: "style", query: "Contemporary", label: "Postmodern & Contemporary", subGroup: "Art Deco, Moderne & Modernism", subtitle: "1975-Present · Sculptural Towers, Contextual Forms & Modern Campus Works", workCount: 142, lostCount: 0 },
  { kind: "style", query: "Mid-Century Modern", label: "Mid-Century Modern", subGroup: "Art Deco, Moderne & Modernism", subtitle: "1946-1972 · Low Horizontal Lines, Roman Brick & Floor-to-Ceiling Glass", workCount: 139, lostCount: 4 },
  { kind: "style", query: "Art Deco", label: "Art Deco Style", subGroup: "Art Deco, Moderne & Modernism", subtitle: "1925-1942 · Stepped Setbacks, Zigzag Terra-Cotta & Vertical Piers", workCount: 37, lostCount: 4 },
  { kind: "style", query: "Moderne", label: "Streamline & PWA Moderne", subGroup: "Art Deco, Moderne & Modernism", subtitle: "1933-1948 · Curved Corners, Glass Block, Speed Lines & Civic Limestone", workCount: 36, lostCount: 8 },
  { kind: "style", query: "Brutal", label: "Brutalist & Late Modern", subGroup: "Art Deco, Moderne & Modernism", subtitle: "1965-1985 · Board-Formed Concrete, Sculptural Massing & Bold Geometry", workCount: 17, lostCount: 0 },
  { kind: "style", query: "International", label: "International Style", subGroup: "Art Deco, Moderne & Modernism", subtitle: "1950-1975 · Steel-and-Glass Curtain Walls, Pilotis & Rectilinear Grids", workCount: 10, lostCount: 1 },
];
export const ARCHITECT_AND_STYLE_BIOGRAPHIES = {
  "alfred c. finn": {
    title: "Alfred Charles Finn, FAIA (1883-1964)",
    role: "Civic & Commercial Skyscraper Architect",
    summary:
      "Born in Bellville, Texas, Finn trained under Sanguinet & Staats before opening his Houston practice in 1913. Working closely with Jesse H. Jones, he shaped Houston's early-to-mid-20th-century skyline with the Gulf Building (1929), San Jacinto Monument (1939), Roy G. Cullen Building (1939) and Ezekiel W. Cullen Building (1950) at UH, and City National Bank (1947).",
    citations: [
      {
        label: "TSHA Handbook of Texas: Finn, Alfred Charles",
        url: "https://www.tshaonline.org/handbook/entries/finn-alfred-charles",
      },
    ],
  },
  "john staub": {
    title: "John Fanz Staub, FAIA (1892-1981)",
    role: "Master Residential & Cultural Architect",
    summary:
      "MIT-trained architect who arrived in Houston in 1921 for Harrie T. Lindeberg and established his independent practice in 1923. Renowned for Bayou Bend (1928) and refined Georgian, Colonial Revival, and Regional houses in Shadyside, Broadacres, and River Oaks, as well as buildings for Rice University and the University of Houston.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Staub, John Fanz",
        url: "https://www.tshaonline.org/handbook/entries/staub-john-fanz",
      },
    ],
  },
  "john f. staub": {
    title: "John Fanz Staub, FAIA (1892-1981)",
    role: "Master Residential & Cultural Architect",
    summary:
      "MIT-trained architect renowned for Bayou Bend (1928) and historically sensitive residential architecture across Shadyside, Broadacres, Courtlandt Place, and River Oaks.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Staub, John Fanz",
        url: "https://www.tshaonline.org/handbook/entries/staub-john-fanz",
      },
    ],
  },
  "birdsall p. briscoe": {
    title: "Birdsall Parmenas Briscoe, FAIA (1876-1971)",
    role: "Residential Architect & Texas Architectural Preservationist",
    summary:
      "Partnered with Maurice J. Sullivan (1912-1917) and collaborated frequently with John F. Staub across Courtlandt Place, Shadyside, Broadacres, and River Oaks. In the 1930s Briscoe served as South Texas district officer for the Historic American Buildings Survey (HABS).",
    citations: [
      {
        label: "TSHA Handbook of Texas: Briscoe, Birdsall Parmenas",
        url: "https://www.tshaonline.org/handbook/entries/briscoe-birdsall-parmenas",
      },
    ],
  },
  "william ward watkin": {
    title: "William Ward Watkin, FAIA (1886-1952)",
    role: "Founding Chair of Rice Architecture & Civic Designer",
    summary:
      "Sent to Houston at age 23 by Cram, Goodhue & Ferguson to supervise construction of Rice Institute's Lovett Hall (1910-1912), Watkin founded Rice's Department of Architecture and designed the Julia Ideson Building (1926), MFAH original neoclassical wing (1924), and Trinity Episcopal Church.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Watkin, William Ward",
        url: "https://www.tshaonline.org/handbook/entries/watkin-william-ward",
      },
    ],
  },
  "joseph finger": {
    title: "Joseph Finger (1887-1953)",
    role: "Art Deco & Civic Moderne Pioneer",
    summary:
      "Austrian-born architect who settled in Houston in 1908 and became the city's foremost exponent of Art Deco and PWA Moderne civic and commercial architecture, designing Houston City Hall (1939), the 1940 Houston Municipal Airport Terminal, the 1937 Jefferson Davis Hospital (with Alfred C. Finn, demolished), Temple Beth Israel (1925), and Texas State Hotel (1929).",
    citations: [
      {
        label: "TSHA Handbook of Texas: Finger, Joseph",
        url: "https://www.tshaonline.org/handbook/entries/finger-joseph",
      },
    ],
  },
  "john s. chase": {
    title: "John Saunders Chase Jr., FAIA (1925-2012)",
    role: "Trailblazing Modernist & First Licensed Black Architect in Texas",
    summary:
      "In 1950 Chase became the first African American admitted to the University of Texas School of Architecture (earning his M.Arch. in 1952), and in 1954 became the first licensed African American architect in Texas. He co-founded the National Organization of Minority Architects (NOMA) and designed landmark Modernist churches, residences, and campus buildings at Texas Southern University and downtown Houston.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Chase, John Saunders",
        url: "https://www.tshaonline.org/handbook/entries/chase-john-saunders",
      },
    ],
  },
  "lamar q. cato": {
    title: "Lamar Quintus Cato (1888-1948)",
    role: "Educational & Institutional Architect",
    summary:
      "Former Houston City Architect who partnered with Joseph Finger (1920-1923) and designed major educational and civic landmarks including the Roy G. Cullen Building at the University of Houston (1939), initial 1946-1947 campus buildings for what became Texas Southern University, Houston ISD schools, and county courthouses.",
    citations: [
      {
        label: "COH Landmark Report 16L315 (2115 Glen Haven Blvd)",
        url: "https://web.archive.org/web/20170202112348/http://www.houstontx.gov/planning/HistoricPres/landmarks/16L315_2115_Glen_Haven.pdf",
      },
    ],
  },
  "mackie & kamrath": {
    title: "MacKie & Kamrath (Fred J. MacKie Jr. & Karl Kamrath)",
    role: "Organic Modernist Architecture Firm (Est. 1937)",
    summary:
      "Deeply influenced by Frank Lloyd Wright's Usonian and Taliesin principles, MacKie & Kamrath brought bold geometric Organic Modernism to Houston through Temple Emanu El (1949), the M. D. Anderson Cancer Center, contemporary residences, and commercial buildings.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Kamrath, Karl Fred",
        url: "https://www.tshaonline.org/handbook/entries/kamrath-karl-fred",
      },
    ],
  },
  "sanguinet & staats": {
    title: "Sanguinet & Staats (Marshall R. Sanguinet & Carl G. Staats)",
    role: "Early-20th-Century Texas Skyscraper & Mansion Firm",
    summary:
      "Operating a major Houston office managed by Alfred C. Finn and R. D. Gottlieb, Sanguinet & Staats pioneered steel-frame commercial high-rises in Downtown Houston alongside grand residential mansions in Courtlandt Place and Montrose.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Sanguinet and Staats",
        url: "https://www.tshaonline.org/handbook/entries/sanguinet-and-staats",
      },
    ],
  },
  "russell brown company": {
    title: "The Russell Brown Company",
    role: "Early-20th-Century Design-Build Residential Firm",
    summary:
      "Prominent Houston residential design-build firm known for published pattern-book plans (such as Model Residences No. 203, 204, and 211) and finely crafted Craftsman, Prairie, and Colonial Revival homes across Montrose, Avondale, Courtlandt Place, and Woodland Heights.",
    citations: [
      {
        label: "COH Protected Landmark Report 06PL21 (Connelly House)",
        url: "https://web.archive.org/web/20170202235825/http://www.houstontx.gov/planning/HistoricPres/landmarks/06PL21_Connelly_House_218_Avondale.pdf",
      },
    ],
  },
  "the russell brown company": {
    title: "The Russell Brown Company",
    role: "Early-20th-Century Design-Build Residential Firm",
    summary:
      "Prominent Houston residential design-build firm known for published pattern-book residences and finely detailed Craftsman, Prairie, and Colonial Revival homes across Houston's streetcar suburbs.",
    citations: [
      {
        label: "COH Protected Landmark Report 06PL21 (Connelly House)",
        url: "https://web.archive.org/web/20170202235825/http://www.houstontx.gov/planning/HistoricPres/landmarks/06PL21_Connelly_House_218_Avondale.pdf",
      },
    ],
  },
  "philip johnson": {
    title: "Philip Cortelyou Johnson, FAIA (1906-2005)",
    role: "International Style & Postmodern Master",
    summary:
      "Working extensively with Houston patrons Dominique and John de Menil and developer Gerald D. Hines, Johnson (and partner John Burgee on his 1975-1985 towers) made Houston a showcase of late-20th-century architecture through the University of St. Thomas Academic Mall (1957-1959), Pennzoil Place (1975-1976), Bank of America Center (1983), Williams Tower (1983), the Waterwall (1985), and Chapel of St. Basil (1997).",
    citations: [
      {
        label: "Pritzker Architecture Prize: Philip Johnson (1979)",
        url: "https://www.pritzkerprize.com/laureates/1979",
      },
    ],
  },
  "cameron fairchild": {
    title: "Cameron Douglas Fairchild (1902-1985)",
    role: "Regional Revival & Commercial Architect",
    summary:
      "Houston architect celebrated for sensitive Texas Regionalist, Colonial Revival, and Regency residences in River Oaks as well as refined commercial and institutional landmarks.",
    citations: [
      {
        label: "COH Landmark Report 13L276 (Bland House, 3262 Ella Lee Ln)",
        url: "https://web.archive.org/web/20170202231038/http://www.houstontx.gov/planning/HistoricPres/landmarks/13L276_3262_Ella_Lee_Bland_House.pdf",
      },
    ],
  },
  "james ruskin bailey": {
    title: "James Ruskin Bailey (1889-1959)",
    role: "Eclectic Revival & Residential Architect",
    summary:
      "Designed prominent Period Revival residences and commercial landmarks for Houston civic leaders, including the 1926-1928 Tudor Revival transformation of the 1894 John Henry Kirby Mansion at 2000 Smith Street (demolished November 2026).",
    citations: [
      {
        label: "COH Landmark Report 00L085 (506 Main St)",
        url: "https://web.archive.org/web/20161228202152/https://houstontx.gov/planning/HistoricPres/landmarks/00L085_506_Main_Barringer-Norton.pdf",
      },
    ],
  },
  "wilson, morris, crain & anderson": {
    title: "Wilson, Morris, Crain & Anderson (WMCA)",
    role: "Mid-Century Corporate & Civic Modernist Firm",
    summary:
      "Co-architects (with Lloyd & Morgan) of the 1965 Astrodome and designers of major Houston Modernist corporate towers, museum wings, and civic libraries.",
    citations: [
      {
        label: "COH Landmark Report 06L170 (Audrey Jones Beck House)",
        url: "https://web.archive.org/web/20170221181626/http://www.houstontx.gov/planning/HistoricPres/landmarks/06L170_Audrey_Jones_Beck_House_3223_Inwood.pdf",
      },
    ],
  },
  "george e. dickey": {
    title: "George E. Dickey (1840-after 1906)",
    role: "Victorian & Gilded Age Commercial Architect",
    summary:
      "Leading late-19th-century Houston architect whose Romanesque Revival and Victorian brick landmarks defined 1880s-1900s Main Street, Market Square, and Quality Hill.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Dickey, George E.",
        url: "https://www.tshaonline.org/handbook/entries/dickey-george-e",
      },
    ],
  },
  "eugene t. heiner": {
    title: "Eugene T. Heiner (1852-1901)",
    role: "19th-Century Civic & Mercantile Architect",
    summary:
      "German-trained Victorian architect who designed cotton exchanges, breweries, courthouses, and brick commercial blocks across 1870s-1890s Houston and Texas.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Heiner, Eugene T.",
        url: "https://www.tshaonline.org/handbook/entries/heiner-eugene-t",
      },
    ],
  },
  "olle j. lorehn": {
    title: "Olle J. Lorehn (1864-1939)",
    role: "Turn-of-the-Century Civic & Commercial Architect",
    summary:
      "Swedish-born Houston architect and the second architect licensed in Texas; designed the six-story Binz Building (1895, demolished), Fire Station No. 7 (1899, now Houston Fire Museum), Sacred Heart Church (1912), and early civic and commercial landmarks.",
    citations: [
      {
        label: "COH Landmark Report 03L110 (Fire Station No. 3)",
        url: "https://web.archive.org/web/20161228205740/https://houstontx.gov/planning/HistoricPres/landmarks/03L110_Fire_Station_No3_1919_Houston_Ave.pdf",
      },
    ],
  },
  "charles oliver": {
    title: "Charles W. Oliver (1892-1960)",
    role: "Period Revival & Montrose/River Oaks Residential Architect",
    summary:
      "Prolific residential architect whose brick Tudor Revival, English Cottage, and Colonial Revival homes define blocks of River Oaks, Montrose, and Boulevard Oaks.",
    citations: [
      {
        label: "COH Protected Landmark Report 06PL32 (1915 Bellmeade Rd)",
        url: "https://web.archive.org/web/20170203155132/https://www.houstontx.gov/planning/HistoricPres/landmarks/06PL32_Hal_and_Iley_Nunn_Davis_House_1915_Bellmeade.pdf",
      },
    ],
  },
  "art deco": {
    title: "Art Deco Architecture in Houston (1925-1942)",
    role: "Architectural Style Portfolio",
    summary:
      "Characterized by stepped vertical piers, cast-stone or terra-cotta botanical and zigzag relief panels, limestone spandrels, and monumental setbacks, Art Deco flourished in Houston during the late-1920s oil boom and 1930s PWA civic building program.",
    citations: [
      {
        label: "COH Landmark Report 02L097 (Gulf Building)",
        url: "https://web.archive.org/web/20170210205524/http://www.houstontx.gov/planning/HistoricPres/landmarks/02L097_Gulf_Bldg_712_Main.pdf",
      },
    ],
  },
  "tudor revival": {
    title: "Tudor Revival Architecture in Houston (1915-1940)",
    role: "Architectural Style Portfolio",
    summary:
      "Marked by steeply pitched cross gables, patterned brick and half-timbering, tall chimney pots, and leaded casement windows, Tudor Revival became a signature residential style across River Oaks, Boulevard Oaks, Montrose, and Woodland Heights.",
    citations: [
      {
        label: "COH Historic Preservation Manual",
        url: "https://www.houstontx.gov/planning/HistoricPres/historicmanual.html",
      },
    ],
  },
  "craftsman": {
    title: "Craftsman & Bungalow Architecture in Houston (1905-1935)",
    role: "Architectural Style Portfolio",
    summary:
      "Defined by low-pitched gabled roofs, deep overhanging eaves with exposed rafter tails, tapered porch columns on brick piers, and double-hung multi-over-one wood windows across Norhill, Houston Heights, Woodland Heights, and Eastwood.",
    citations: [
      {
        label: "COH HPO: Norhill Historic District Bungalow Design",
        url: "https://www.houstontx.gov/planning/HistoricPres/norhill/index.html",
      },
    ],
  },
  "colonial revival": {
    title: "Colonial Revival Architecture in Houston (1895-1955)",
    role: "Architectural Style Portfolio",
    summary:
      "Drawing on Georgian, Federal, and Southern classical precedents with symmetrical facades, pedimented entries, and multi-pane sash windows, Colonial Revival spans Houston's streetcar suburbs and garden estates.",
    citations: [
      {
        label: "COH Historic Preservation Manual",
        url: "https://www.houstontx.gov/planning/HistoricPres/historicmanual.html",
      },
    ],
  },
  "queen anne": {
    title: "Queen Anne Victorian Architecture in Houston (1880-1910)",
    role: "Architectural Style Portfolio",
    summary:
      "Distinguished by asymmetrical massing, wraparound spindlework porches, corner turrets, imbricated wood shingles, and steeply pitched hipped-and-gabled roofs, best preserved in Old Sixth Ward and Houston Heights.",
    citations: [
      {
        label: "COH HPO: Old Sixth Ward Historic District",
        url: "https://www.houstontx.gov/planning/HistoricPres/oldsixthward/index.html",
      },
    ],
  },
  "mid-century modern": {
    title: "Mid-Century Modern Architecture in Houston (1946-1972)",
    role: "Architectural Style Portfolio",
    summary:
      "Emphasizing horizontal rooflines, Roman brick, floor-to-ceiling glass walls, carports, and indoor-outdoor courtyards across Glenbrook Valley, Memorial, Meyerland, and Houston's university campuses.",
    citations: [
      {
        label: "COH Landmark Report 12L271 (Muscanere House)",
        url: "https://web.archive.org/web/20200603092827/https://www.houstontx.gov/planning/HistoricPres/landmarks/12L271_Muscanere_House_7843_Santa_Elena.pdf",
      },
    ],
  },
  "gothic revival": {
    title: "Gothic Revival Architecture in Houston (1870-1940)",
    role: "Architectural Style Portfolio",
    summary:
      "Pointed-arch lancet windows, buttressed brick or limestone walls, and crenellated or spired bell towers found on historic sanctuaries such as Antioch Missionary Baptist Church (1875) and early downtown churches.",
    citations: [
      {
        label: "COH Landmark Report 96L037 (Antioch Baptist Church)",
        url: "https://web.archive.org/web/20161228210955/https://houstontx.gov/planning/HistoricPres/landmarks/96L037_Antioch_Missionary_Baptist_Church_500_Clay.pdf",
      },
    ],
  },
  "maurice j. sullivan": {
    title: "Maurice Joseph Sullivan, FAIA (1884-1961)",
    role: "Houston City Architect & Ecclesiastical Designer",
    summary:
      "Served as Houston City Architect (1912-1919), partnered with Birdsall P. Briscoe, and designed numerous Roman Catholic churches, schools, hospitals, and residences across Houston.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Sullivan, Maurice Joseph",
        url: "https://www.tshaonline.org/handbook/entries/sullivan-maurice-joseph",
      },
    ],
  },
  "stayton nunn": {
    title: "Stayton Nunn, FAIA (1899-1960)",
    role: "Civic, Educational & Residential Architect",
    summary:
      "Coordinating architect for Houston ISD's postwar school building program, partner of Milton McGinty, and designer of refined residences across River Oaks, Montrose, and Broadacres.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Nunn, Stayton",
        url: "https://www.tshaonline.org/handbook/entries/nunn-stayton",
      },
    ],
  },
  "kenneth franzheim": {
    title: "Kenneth Franzheim, FAIA (1890-1959)",
    role: "Corporate Skyscraper & Retail Modernist Architect",
    summary:
      "New York and Houston architect who reshaped postwar Downtown Houston with Foley's Department Store (1947, demolished), Bank of the Southwest (1956), Texas National Bank (1955), and Humble Oil Building additions.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Franzheim, Kenneth",
        url: "https://www.tshaonline.org/handbook/entries/franzheim-kenneth",
      },
    ],
  },
  "caudill rowlett scott": {
    title: "Caudill Rowlett Scott (CRS)",
    role: "Pioneering Texas Modernist & Programming Architecture Firm",
    summary:
      "Founded in 1946 by William Wayne Caudill and John Miles Rowlett, CRS revolutionized postwar school, university, and civic architecture and designed Jesse H. Jones Hall for the Performing Arts (1966) in Downtown Houston.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Caudill, William Wayne",
        url: "https://www.tshaonline.org/handbook/entries/caudill-william-wayne",
      },
    ],
  },
  "nicholas j. clayton": {
    title: "Nicholas Joseph Clayton (1840-1916)",
    role: "High Victorian Sacred & Civic Architect",
    summary:
      "Texas's premier 19th-century Victorian architect, whose Houston works included Sacred Heart Co-Cathedral (1897, demolished), Annunciation Catholic Church additions, and Gilded Age institutional buildings.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Clayton, Nicholas Joseph",
        url: "https://www.tshaonline.org/handbook/entries/clayton-nicholas-joseph",
      },
    ],
  },
  "cram, goodhue & ferguson": {
    title: "Cram, Goodhue & Ferguson",
    role: "Collegiate & Ecclesiastical Master Architects",
    summary:
      "Boston and New York firm led by Ralph Adams Cram that authored the 1910 General Plan for Rice Institute, Lovett Hall (1912), Mechanical Laboratory, and Trinity Episcopal Church in Midtown.",
    citations: [
      {
        label: "TSHA Handbook of Texas: Watkin, William Ward",
        url: "https://www.tshaonline.org/handbook/entries/watkin-william-ward",
      },
    ],
  },
  "harvin c. moore": {
    title: "Harvin C. Moore & Hermon Lloyd",
    role: "Period Revival & Civic Modernist Architects",
    summary:
      "Houston architectural partnership responsible for distinguished Period Revival homes in River Oaks and Montrose as well as major mid-century civic commissions including the 1965 Astrodome (as Lloyd & Morgan).",
    citations: [
      {
        label: "TSHA Handbook of Texas: Astrodome",
        url: "https://www.tshaonline.org/handbook/entries/astrodome",
      },
    ],
  },
  "bungalow": {
    title: "Bungalow Architecture in Houston (1900-1938)",
    role: "Architectural Style Portfolio",
    summary:
      "Encompassing gable-front, hipped, pedimented, English, and duplex bungalows across Norhill, Houston Heights, Woodland Heights, Eastwood, and Montrose, the early-20th-century bungalow forms the backbone of Houston's streetcar-suburb housing stock.",
    citations: [
      {
        label: "COH HPO: Norhill Historic District",
        url: "https://www.houstontx.gov/planning/HistoricPres/norhill/index.html",
      },
    ],
  },
  "folk victorian": {
    title: "Folk Victorian Architecture in Houston (1875-1910)",
    role: "Architectural Style Portfolio",
    summary:
      "Defined by jigsaw-cut brackets, turned porch spindles, and decorative friezes applied to symmetrical L-plan, gable-front, or pyramidal cottages across Old Sixth Ward, Freedmen's Town, High First Ward, and Houston Heights.",
    citations: [
      {
        label: "COH HPO: Old Sixth Ward Historic District",
        url: "https://www.houstontx.gov/planning/HistoricPres/oldsixthward/index.html",
      },
    ],
  },
  "prairie": {
    title: "Prairie School Architecture in Houston (1905-1925)",
    role: "Architectural Style Portfolio",
    summary:
      "Characterized by low-pitched hipped roofs with wide boxed eaves, horizontal stucco or brick banding, massive square porch piers, and ribbon windows across Courtlandt Place, Montrose, Avondale, and Woodland Heights.",
    citations: [
      {
        label: "COH Historic Preservation Manual",
        url: "https://www.houstontx.gov/planning/HistoricPres/historicmanual.html",
      },
    ],
  },
  "foursquare": {
    title: "American Foursquare Architecture in Houston (1900-1925)",
    role: "Architectural Style Portfolio",
    summary:
      "Two-story boxy residences with hipped roofs, central dormers, four-room-per-floor plans, and full-width front porches across Houston Heights, Woodland Heights, Montrose, and Westmoreland.",
    citations: [
      {
        label: "COH Historic Preservation Manual",
        url: "https://www.houstontx.gov/planning/HistoricPres/historicmanual.html",
      },
    ],
  },
  "ranch": {
    title: "Traditional & Mid-Century Ranch Architecture in Houston (1945-1975)",
    role: "Architectural Style Portfolio",
    summary:
      "Single-story, ground-hugging postwar residences with low hipped or cross-gabled roofs, broad picture windows, brick wainscot or Roman brick walls, and integrated carports or garages across Glenbrook Valley, Idylwood, Oak Forest, and Meyerland.",
    citations: [
      {
        label: "COH Landmark Report 12L271 (Glenbrook Valley)",
        url: "https://web.archive.org/web/20200603092827/https://www.houstontx.gov/planning/HistoricPres/landmarks/12L271_Muscanere_House_7843_Santa_Elena.pdf",
      },
    ],
  },
  "moderne": {
    title: "Streamline & PWA Moderne Architecture in Houston (1933-1948)",
    role: "Architectural Style Portfolio",
    summary:
      "Marked by aerodynamic curved corners, glass-block bands, horizontal speed lines, and stripped classical limestone facades across 1930s-1940s civic buildings, theaters, clinics, and commercial storefronts.",
    citations: [
      {
        label: "COH Historic Preservation Manual",
        url: "https://www.houstontx.gov/planning/HistoricPres/historicmanual.html",
      },
    ],
  },
  "american construction company": {
    title: "American Construction Company",
    role: "Downtown High-Rise & Commercial General Contractor",
    summary:
      "Major early-20th-century Houston general contractor that erected the 37-story Gulf Building (1929), Niels Esperson Building (1927), Keystone Building (1922), and commercial and industrial landmarks across Downtown Houston and Main Street.",
    citations: [
      {
        label: "COH Landmark Report 02L097 (Gulf Building)",
        url: "https://web.archive.org/web/20170210205524/http://www.houstontx.gov/planning/HistoricPres/landmarks/02L097_Gulf_Bldg_712_Main.pdf",
      },
      {
        label: "HPL Digital Archives: T.G.C.A. Monthly Bulletin (May 1923)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/books/id/41825",
      },
    ],
  },
  "w. s. bellows": {
    title: "W. S. Bellows Construction Corporation (Est. 1914)",
    role: "Civic Monument & Skyscraper General Contractor",
    summary:
      "Founded by Warren S. Bellows in 1914 and headquartered in Houston from 1936 onward, Bellows built the San Jacinto Monument (1936-1939), Houston City Hall (1939), First City National Bank (1961), Wortham Theater Center, and major Texas Medical Center and downtown towers.",
    citations: [
      {
        label: "TSHA Handbook of Texas: San Jacinto Monument",
        url: "https://www.tshaonline.org/handbook/entries/san-jacinto-monument-and-museum",
      },
    ],
  },
  "edwards & springfield": {
    title: "Edwards & Springfield",
    role: "1920s Streetcar Suburb Residential Builder",
    summary:
      "Prolific 1920s Houston residential building partnership documented in the Texas General Contractors Association Monthly Bulletin (1923-1924) for constructing two-story brick-veneer, stucco, and duplex residences across Montrose, Kipling Street, West Alabama, Graustark, and Yupon.",
    citations: [
      {
        label: "HPL Digital Archives: T.G.C.A. Monthly Bulletin (Oct 1923)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/books/id/41937",
      },
    ],
  },
  "tellepsen": {
    title: "Tellepsen Construction Company (Est. 1909)",
    role: "Civic, Commercial & Industrial General Contractor",
    summary:
      "Founded in Houston in 1909 by Norwegian-born builder Tom Tellepsen, Tellepsen Construction built the Shamrock Hotel (1949, demolished), Jesse H. Jones Hall for the Performing Arts (1966), industrial plants along the Houston Ship Channel, and 1920s-1960s schools, churches, and commercial buildings.",
    citations: [
      {
        label: "HPL Digital Archives: T.G.C.A. Monthly Bulletin (Dec 1923)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/books/id/42006",
      },
    ],
  },
  "g. c. curtis": {
    title: "G. C. Curtis",
    role: "1920s Residential & Brick-Veneer Apartment Builder",
    summary:
      "Active 1920s Houston building contractor documented in the Texas General Contractors Association Monthly Bulletin (1923-1924) for erecting brick-veneer apartments and two-story residences along Heights Boulevard, Bomar Street, Hawthorne Street, Caroline Street, and Rosedale.",
    citations: [
      {
        label: "HPL Digital Archives: T.G.C.A. Monthly Bulletin (Nov 1923)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/books/id/41963",
      },
    ],
  },
  "swedman & page": {
    title: "Swedman & Page",
    role: "1920s Montrose & Boulevard Oaks Residential Contractor",
    summary:
      "Houston residential contracting partnership documented in the Texas General Contractors Association Monthly Bulletin (1923-1924) for building brick-veneer, stucco, and hollow-tile residences on Avondale Avenue, Audubon Place, Sunset Boulevard, Welch Street, and Garrott Street.",
    citations: [
      {
        label: "HPL Digital Archives: T.G.C.A. Monthly Bulletin (Oct 1923)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/books/id/41937",
      },
    ],
  },
  "w. j. goggan": {
    title: "W. J. Goggan",
    role: "1920s Montrose, Heights & Eastwood Apartment Builder",
    summary:
      "Houston building contractor recorded across multiple 1923-1924 issues of the Texas General Contractors Association Monthly Bulletin for constructing two-story brick-veneer apartments and residences on Welch Street, Walker Avenue, Bayland Avenue, and Rusk Avenue.",
    citations: [
      {
        label: "HPL Digital Archives: T.G.C.A. Monthly Bulletin (Jan 1924)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/books/id/42041",
      },
    ],
  },
  "thos. m. murray": {
    title: "Thomas M. Murray",
    role: "1920s Montrose & Broadacres/Boulevard Oaks Builder",
    summary:
      "Houston residential contractor who constructed large two-story brick-veneer residences and duplexes along Sunset Boulevard, Lovett Boulevard, Marshall Street, and Graustark Street during the 1923-1924 building boom.",
    citations: [
      {
        label: "HPL Digital Archives: T.G.C.A. Monthly Bulletin (Dec 1923)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/books/id/42006",
      },
    ],
  },
  "t. d. howe construction company": {
    title: "T. D. Howe Construction Company",
    role: "Civic, Ecclesiastical & Commercial General Contractor",
    summary:
      "Houston general contracting firm led by T. D. Howe whose archival records and blueprints are preserved in HMRC Collection MSS 0223; builders of St. Mary's Seminary (9845 Memorial Dr), Trinity Episcopal Church additions (1015 Holman St), and the G. A. Stowers Furniture Building (820 Fannin St).",
    citations: [
      {
        label: "HPL Digital Archives: T. D. Howe Construction Co. (MSS 0223)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/p17006coll192/id/78",
      },
    ],
  },
  "crain ready-cut house co.": {
    title: "Crain Ready-Cut House Company",
    role: "Houston Prefabricated & Residential Home Builder",
    summary:
      "Founded in Houston by E. L. Crain, the Crain Ready-Cut House Company operated one of the South's largest millwork and prefabricated house factories in the East End while also contracting custom brick-veneer and frame residences across Montrose, the Heights, and Magnolia Park.",
    citations: [
      {
        label: "HPL Digital Archives: T.G.C.A. Monthly Bulletin (Aug 1923)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/books/id/41891",
      },
    ],
  },
  "fretz construction": {
    title: "Fretz Construction Company",
    role: "Houston Commercial, Industrial & Institutional Contractor",
    summary:
      "Established in Houston in the early 1920s by Robert R. Fretz, Fretz Construction built major commercial storefronts, industrial warehouses, clinics, and institutional buildings across Houston from 1923 through the postwar era.",
    citations: [
      {
        label: "HPL Digital Archives: T.G.C.A. Monthly Bulletin (Jan 1924)",
        url: "https://cdm17006.contentdm.oclc.org/digital/collection/books/id/42041",
      },
    ],
  },
};

function normText(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const EXCLUDED_NOISE_PORTFOLIO_IDS = new Set([
  "port_address_unknown_c9ad96",
  "port_17171_park_row_ste_100_9ba005", // Self-directed IRA custodian (Quest IRA)
  "port_2001_spring_rd_ste_700_1b9ad3", // Self-directed IRA custodian (Inspira Financial)
]);

export function cleanOwnerPortfolioDisplayLabel(rawLabel, primaryEntity = "", pid = "") {
  let clean = String(rawLabel || primaryEntity || pid || "").trim();
  // Strip embedded "(X Entities / Y Parcels)" or "(X Entities)" suffixes to prevent double counts
  clean = clean
    .replace(/\s*\(\d[\d,]*\s+Entities(?:\s*\/\s*\d[\d,]*\s+Parcels)?\)\s*$/i, "")
    .replace(/\s+(?:ATTN\b|%|C\/O\b).*?(?=\s*(?:\(|&|$))/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return clean || String(pid || "Portfolio");
}

export function categorizeOwnerPortfolioSubGroup(pid, pObj = {}) {
  const blob = `${pid} ${pObj.label || ""} ${pObj.primary_entity || ""} ${(pObj.entity_samples || []).join(" ")}`.toLowerCase();
  if (
    pid === "port_2410_polk_200" ||
    pid === "port_7155_old_katy_n260" ||
    pid === "port_401_franklin_st_ste_2555_0dff7f" ||
    /lovett|intown|sandcastle|riverway|oracle|hearthstone|mayberry|specialty homes|greenpawn|allison|braun|radom|midtown|garrott|heights hollow|lema|festival|cathexis/.test(
      blob
    )
  ) {
    return "Houston Developers, Builders & Infill Portfolios";
  }
  if (
    pid === "port_amh_sfr" ||
    pid === "port_progress_sfr" ||
    pid === "port_camillo_sfr" ||
    pid === "port_hpa_sfr" ||
    pid === "port_open_house_tx" ||
    /american homes 4 rent|progress residential|camillo|home partners|open house|rental|pclo/.test(
      blob
    )
  ) {
    return "Single-Family Rental (SFR) & Institutional Platforms";
  }
  if (/menil|fifth ward|redev|deal co|winter street|sawyer|church|foundation|university/.test(blob)) {
    return "Civic, Cultural & Adaptive-Reuse Stewards";
  }
  return "Commercial, Industrial & Multi-Entity Holdings";
}

export function buildCategorizedPortfolioCatalog(ownershipPortfolios = null) {
  const architects = FEATURED_PORTFOLIO_PRESETS.filter((p) => p.kind === "architect").map((p) => {
    const wc = Number(p.workCount || 0);
    const lc = Number(p.lostCount || 0);
    const countBadge =
      wc > 0 ? `${wc} work${wc === 1 ? "" : "s"}${lc > 0 ? ` · ${lc} lost` : ""}` : "Portfolio";
    return {
      ...p,
      value: `architect:${p.query}`,
      category: "architect",
      title: p.label,
      countBadge,
      count: wc,
      subGroup: p.subGroup || "Master Architects & Builders",
      subtitle: p.subtitle || "",
      searchBlob: normText(
        `${p.label} ${p.query} ${p.subtitle || ""} ${p.subGroup || ""} ${(p.aliases || []).join(" ")}`
      ),
    };
  });

  const styles = FEATURED_PORTFOLIO_PRESETS.filter((p) => p.kind === "style").map((p) => {
    const wc = Number(p.workCount || 0);
    const lc = Number(p.lostCount || 0);
    const countBadge =
      wc > 0 ? `${wc.toLocaleString()} work${wc === 1 ? "" : "s"}${lc > 0 ? ` · ${lc} lost` : ""}` : "Style";
    return {
      ...p,
      value: `style:${p.query}`,
      category: "style",
      title: p.label,
      countBadge,
      count: wc,
      subGroup: p.subGroup || "Architectural Styles",
      subtitle: p.subtitle || "",
      searchBlob: normText(
        `${p.label} ${p.query} ${p.subtitle || ""} ${p.subGroup || ""} ${(p.aliases || []).join(" ")}`
      ),
    };
  });

  const rawPortMap =
    ownershipPortfolios && typeof ownershipPortfolios === "object"
      ? ownershipPortfolios.portfolios || ownershipPortfolios
      : {};

  const CURATED_OWNER_PORTFOLIO_ALIASES = new Map([
    [
      "port_2410_polk_200",
      "frank liu frank lu lovett homes intown homes fenway development",
    ],
    [
      "port_401_franklin_st_ste_2555_0dff7f",
      "frank liu frank lu lovett homes intown homes fenway development",
    ],
  ]);

  const PINNED_OWNER_PORTFOLIO_PRIORITY = new Map([
    ["port_2410_polk_200", 1000], // Lovett Homes / InTown Homes / Fenway Dev. (Frank Liu) - 2,639 parcels
    ["port_7155_old_katy_n260", 990], // 7155 Old Katy Rd Ste N260 Historic Corridor Portfolio - 54 parcels / 42 LLCs
    ["port_amh_sfr", 980], // American Homes 4 Rent (AMH) - 1,011 parcels
    ["port_110_ave_b_ste_100_6e8cac", 970], // Allison Partners / Home Site Residential - 903 parcels
    ["port_progress_sfr", 960], // Progress Residential / Pretium - 466 parcels
    ["port_6502_alder_61a07e", 950], // Oracle City Homes / Oracle Partners - 369 parcels
    ["port_1925_sw_f785c6", 940], // BMI Investments / Markman Martinez - 208 parcels
    ["port_4808_gibson_c0b6f9", 930], // Greenpawn Properties / Bay Residential - 186 parcels
    ["port_3800_garrott_7507ab", 920], // 3800 Garrott St Montrose Rental Portfolio - 163 parcels
    ["port_1027_yale_bd540e", 910], // Riverway Builders - 122 parcels
    ["port_prologis_ind", 900], // Prologis Industrial - 117 parcels
    ["port_4112_la_branch_b9b104", 890], // Hearthstone Homes - 98 parcels
    ["port_4300_lyons_ave_ste_300_c6c07c", 885], // Fifth Ward Community Redevelopment Corp. - 67 parcels
    ["port_1405_durham_bfe6c5", 880], // Sandcastle Homes - 63 parcels
    ["port_4412_almeda_650d7e", 875], // Mayberry Homes (Sharone Mayberry) - 50 parcels
    ["port_po_box_1524_35e7ca", 870], // Deal Co. / Sawyer Yards - 47 parcels
    ["port_5353_w_alabama_st_ste_20_a33acc", 865], // Braun Enterprises / Sambrooks Realty - 43 parcels
    ["port_1519_branard_9efe55", 860], // The Menil Foundation / Menil Properties - 30 parcels
    ["port_401_franklin_st_ste_2555_0dff7f", 855], // Lovett Industrial (Frank Liu) - 28 parcels
    ["port_611_w_22nd_st_ste_203_f09202", 850], // Radom Capital (Steve Radom) - 11 parcels
  ]);

  const seenPrimaryCorporateRoot = new Set();
  const ownerCandidates = [];

  for (const [pid, p] of Object.entries(rawPortMap)) {
    if (!p || typeof p !== "object") continue;
    if (EXCLUDED_NOISE_PORTFOLIO_IDS.has(pid)) continue;
    const rawAddr = String(p.billing_address || "").toUpperCase();
    if (rawAddr.startsWith("ADDRESS UNKNOWN")) continue;

    const pCount = Number(p.parcel_count ?? p.c ?? 0);
    const eCount = Number(p.distinct_entity_count ?? p.distinct_llcs ?? p.ec ?? 0);
    const cleanTitle = cleanOwnerPortfolioDisplayLabel(
      p.label || p.primary_entity || p.b || p.n || pid,
      p.primary_entity || "",
      pid
    );
    const countBadge = `${pCount.toLocaleString()} parcels${eCount > 1 ? ` · ${eCount} LLCs` : ""}`;
    const ents = Array.isArray(p.entity_samples)
      ? p.entity_samples
      : Array.isArray(p.entities)
      ? p.entities
      : [];
    const officers = Array.isArray(p.tx_sos_officers)
      ? p.tx_sos_officers
      : Array.isArray(p.officers)
      ? p.officers
      : [];
    const subParts = [];
    if (officers.length > 0) subParts.push(officers[0]);
    if (p.billing_address) subParts.push(p.billing_address);
    if (ents.length > 0) subParts.push(`Entities: ${ents.slice(0, 3).join(", ")}`);

    ownerCandidates.push({
      kind: "owner_portfolio",
      query: pid,
      value: `owner_portfolio:${pid}`,
      category: "owner_portfolio",
      title: cleanTitle,
      label: `${cleanTitle} (${countBadge})`,
      countBadge,
      subGroup: categorizeOwnerPortfolioSubGroup(pid, p),
      subtitle: subParts.join(" · "),
      searchBlob: normText(
        `${pid} ${cleanTitle} ${p.primary_entity || ""} ${p.billing_address || ""} ${ents.join(" ")} ${officers.join(" ")} ${
          CURATED_OWNER_PORTFOLIO_ALIASES.get(pid) || ""
        }`
      ),
      count: pCount,
      entityCount: eCount,
      priority: PINNED_OWNER_PORTFOLIO_PRIORITY.get(pid) || 0,
      primaryRoot: normText(p.primary_entity || cleanTitle).split(" ").slice(0, 2).join(" "),
    });
  }

  ownerCandidates.sort(
    (a, b) =>
      b.priority - a.priority ||
      (b.entityCount >= 10 ? 1 : 0) - (a.entityCount >= 10 ? 1 : 0) ||
      b.count - a.count
  );

  const owners = [];
  for (const cand of ownerCandidates) {
    // Avoid listing duplicate PO Boxes for the exact same corporate parent (e.g., Exxon Mobil)
    if (cand.priority === 0 && cand.primaryRoot && seenPrimaryCorporateRoot.has(cand.primaryRoot)) {
      continue;
    }
    if (cand.primaryRoot) seenPrimaryCorporateRoot.add(cand.primaryRoot);
    owners.push(cand);
    if (owners.length >= 40) break;
  }

  return { architects, styles, owners };
}

function findOwnerPortfolioEntry(ownershipPortfolios, queryRaw, queryNorm) {
  const portMap =
    ownershipPortfolios && typeof ownershipPortfolios === "object"
      ? ownershipPortfolios.portfolios || ownershipPortfolios
      : null;
  let matchedPort = null;
  let matchedPid = queryRaw;
  if (portMap && typeof portMap === "object") {
    if (portMap[queryRaw]) {
      matchedPort = portMap[queryRaw];
    } else {
      for (const [pid, pObj] of Object.entries(portMap)) {
        if (!pObj || typeof pObj !== "object") continue;
        const ents = Array.isArray(pObj.entity_samples)
          ? pObj.entity_samples
          : Array.isArray(pObj.entities)
          ? pObj.entities
          : [];
        const offs = Array.isArray(pObj.tx_sos_officers)
          ? pObj.tx_sos_officers
          : Array.isArray(pObj.officers)
          ? pObj.officers
          : [];
        if (
          normText(pid) === queryNorm ||
          normText(pObj.label) === queryNorm ||
          normText(pObj.label).includes(queryNorm) ||
          normText(pObj.primary_entity) === queryNorm ||
          ents.some((e) => normText(e).includes(queryNorm)) ||
          offs.some((o) => normText(o).includes(queryNorm))
        ) {
          matchedPort = pObj;
          matchedPid = pid;
          break;
        }
      }
    }
  }
  return { matchedPort, matchedPid };
}

export function resolvePortfolioBiography(kind, query, ownershipPortfolios = null) {
  const normKind = normalizePortfolioKind(kind);
  const qRaw = normalizePortfolioQuery(normKind, query);
  const qNorm = normText(qRaw);
  if (!qNorm) return null;

  if (normKind === "owner_portfolio") {
    const { matchedPort, matchedPid } = findOwnerPortfolioEntry(ownershipPortfolios, qRaw, qNorm);
    if (matchedPort) {
      const pTier = matchedPort.own_tier || matchedPort.tier || "regional_portfolio";
      const tierItem =
        OWNERSHIP_TIER_ITEMS.find((t) => t.key === pTier) || OWNERSHIP_TIER_ITEMS[2];
      const ents = Array.isArray(matchedPort.entity_samples)
        ? matchedPort.entity_samples
        : Array.isArray(matchedPort.entities)
        ? matchedPort.entities
        : [];
      const entitySample = ents.slice(0, 4).join(", ");
      const offs = Array.isArray(matchedPort.tx_sos_officers)
        ? matchedPort.tx_sos_officers
        : Array.isArray(matchedPort.officers)
        ? matchedPort.officers
        : [];
      const officerSample = offs.slice(0, 4).join(", ");
      const hoods = Array.isArray(matchedPort.top_neighborhoods)
        ? matchedPort.top_neighborhoods
            .slice(0, 3)
            .map((h) => (Array.isArray(h) ? `${h[0]} (${h[1]})` : String(h)))
            .join(", ")
        : "";
      const pCount =
        Number(matchedPort.parcel_count ?? matchedPort.c) ||
        (Array.isArray(matchedPort.works) ? matchedPort.works.length : 0);
      const eCount =
        Number(matchedPort.distinct_entity_count ?? matchedPort.distinct_llcs ?? matchedPort.ec) ||
        Math.max(1, ents.length);
      const standingCount =
        Number(matchedPort.standing_building_count) ||
        (Array.isArray(matchedPort.works) ? matchedPort.works.length : 0);
      const pre1940Count = Number(matchedPort.pre1940_count) || 0;
      const totalMktVal = Number(matchedPort.total_market_val) || 0;
      const mappedCount = Math.max(
        standingCount,
        Array.isArray(matchedPort.works) ? matchedPort.works.length : 0
      );
      const unimprovedCount = Math.max(0, pCount - mappedCount);
      const mktNote =
        totalMktVal > 0 ? ` (${formatPortfolioCompactUsd(totalMktVal)} HCAD certified market value)` : "";
      const parcelBreakdownNote =
        unimprovedCount > 0 && mappedCount > 0
          ? ` Portfolio composition: ${mappedCount.toLocaleString()} parcels with standing or historic building footprints mapped below${
              pre1940Count > 0
                ? ` (including ${pre1940Count.toLocaleString()} pre-1940 historic structures)`
                : ""
            } and ${unimprovedCount.toLocaleString()} unimproved townhome lots, common-area reserves, or cleared land-assembly tracts.`
          : pre1940Count > 0
          ? ` Includes ${pre1940Count.toLocaleString()} pre-1940 historic structures.`
          : "";
      const cleanBioLabel = cleanOwnerPortfolioDisplayLabel(
        matchedPort.label || matchedPid,
        matchedPort.primary_entity || "",
        matchedPid
      );
      return {
        title: `${cleanBioLabel} (${pCount.toLocaleString()} Parcels · ${eCount} Entities)`,
        role: `${tierItem.label} · Beneficial Ownership Cluster`,
        summary: `Tax-billing and Texas Comptroller entity resolution links ${pCount.toLocaleString()} Harris County parcels across ${eCount} legal names sharing billing address "${
          matchedPort.billing_address || "On File"
        }"${mktNote}.${parcelBreakdownNote}${
          entitySample ? ` Shell / entity names include: ${entitySample}.` : ""
        }${officerSample ? ` Controlling officers / principals: ${officerSample}.` : ""}${
          hoods ? ` Top neighborhoods: ${hoods}.` : ""
        }`,
        citations: [
          {
            label: "TX Comptroller Franchise Tax Entity Search",
            url: buildTxComptrollerSearchUrl(
              ents[0] || matchedPort.primary_entity || matchedPort.label || ""
            ),
          },
        ],
      };
    }
    return {
      title: qRaw,
      role: "Beneficial Ownership Portfolio Cluster",
      summary: `Beneficial ownership and tax-billing portfolio cluster for ${qRaw} across Harris County appraisal and deed records.`,
    };
  }

  if (ARCHITECT_AND_STYLE_BIOGRAPHIES[qNorm]) {
    return ARCHITECT_AND_STYLE_BIOGRAPHIES[qNorm];
  }
  for (const [k, bio] of Object.entries(ARCHITECT_AND_STYLE_BIOGRAPHIES)) {
    if (qNorm.includes(k) || k.includes(qNorm)) {
      return bio;
    }
  }
  const matchedPreset = FEATURED_PORTFOLIO_PRESETS.find(
    (p) =>
      p.kind === normKind &&
      (normText(p.query) === qNorm ||
        normText(p.label) === qNorm ||
        normText(p.query).includes(qNorm) ||
        qNorm.includes(normText(p.query)))
  );
  if (matchedPreset) {
    return {
      title: matchedPreset.label || qRaw,
      role:
        matchedPreset.subGroup ||
        (normKind === "style" ? "Architectural Style Portfolio" : "Architect / Builder Portfolio"),
      summary: matchedPreset.subtitle
        ? `${matchedPreset.subtitle}. Chronological portfolio of extant and demolished structures attributed to ${
            matchedPreset.label || qRaw
          } across Harris County archival, landmark, and curated survey records.`
        : `Chronological portfolio of extant and demolished structures attributed to ${
            matchedPreset.label || qRaw
          } across Harris County archival, landmark, and curated survey records.`,
    };
  }
  return {
    title: qRaw,
    role: normKind === "style" ? "Architectural Style Portfolio" : "Architect / Builder Portfolio",
    summary:
      normKind === "style"
        ? `Chronological portfolio of extant and demolished structures documented in the "${qRaw}" architectural style across Harris County.`
        : `Chronological portfolio of extant and demolished structures attributed to ${qRaw} across Harris County archival, landmark, and curated survey records.`,
  };
}

export function formatPortfolioCompactUsd(val) {
  const num = Number(val) || 0;
  if (num >= 1e9) return `$${(num / 1e9).toFixed(2)}B`;
  if (num >= 1e6) return `$${(num / 1e6).toFixed(1)}M`;
  if (num >= 1e3) return `$${Math.round(num / 1e3).toLocaleString()}K`;
  return num > 0 ? `$${Math.round(num).toLocaleString()}` : "";
}

function matchesPortfolioField(candidateValue, queryNorm) {
  if (!candidateValue || !queryNorm) return false;
  const cNorm = normText(candidateValue);
  if (!cNorm) return false;
  if (cNorm === queryNorm) return true;
  if (cNorm.includes(queryNorm)) return true;
  // Handle "John F. Staub" <-> "John Staub"
  const qTokens = queryNorm
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1);
  if (qTokens.length >= 2 && qTokens.every((t) => cNorm.includes(t))) {
    return true;
  }
  return false;
}

function geomCentroid(geom) {
  if (!geom || !geom.coordinates) return [NaN, NaN];
  if (geom.type === "Point") {
    return [Number(geom.coordinates[0]), Number(geom.coordinates[1])];
  }
  const ring =
    geom.type === "Polygon"
      ? geom.coordinates[0]
      : geom.type === "MultiPolygon" && Array.isArray(geom.coordinates[0])
      ? geom.coordinates[0][0]
      : null;
  if (!Array.isArray(ring) || !ring.length) return [NaN, NaN];
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (const pt of ring) {
    if (Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
      sx += pt[0];
      sy += pt[1];
      n += 1;
    }
  }
  return n > 0 ? [sx / n, sy / n] : [NaN, NaN];
}

/**
 * Deterministically collect and deduplicate all extant + demolished (`Lost Houston`)
 * works matching an architect/builder (`kind = "architect"`), style (`kind = "style"`),
 * or beneficial ownership portfolio (`kind = "owner_portfolio"`).
 */
export function buildPortfolioDataset({
  kind = "architect",
  query = "",
  searchIndex = [],
  overlaysData = null,
  curatedOverrides = null,
  ownershipPortfolios = null,
}) {
  const normKind =
    (!kind || String(kind).trim().toLowerCase() === "architect") &&
    /^style_/i.test(String(query || "").trim())
      ? "style"
      : normalizePortfolioKind(kind);
  const cleanQuery = normalizePortfolioQuery(normKind, query);
  const qNorm = normText(cleanQuery);
  if (!qNorm) {
    return {
      kind: normKind,
      query: cleanQuery,
      biography: null,
      works: [],
      stats: {
        totalCount: 0,
        extantCount: 0,
        demolishedCount: 0,
        landmarkCount: 0,
        goodBrickCount: 0,
        earliestYear: null,
        latestYear: null,
      },
      bounds: null,
    };
  }

  const byKey = new Map();

  const upsertWork = (entry) => {
    const lng = Number(entry.lng);
    const lat = Number(entry.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    const fid = String(entry.featureId || "").trim();
    const hcad = String(entry.hcadNum || "").trim();
    const dedupKey = entry.isDemolished
      ? `lost:${fid || hcad || entry.title}`
      : fid && fid.includes("#")
      ? `bld:${fid}`
      : hcad
      ? `hcad:${hcad}`
      : `pt:${lng.toFixed(4)}_${lat.toFixed(4)}`;

    let existing = byKey.get(dedupKey);
    if (!existing && !entry.isDemolished && hcad) {
      if (dedupKey.startsWith("bld:") && byKey.has(`hcad:${hcad}`)) {
        existing = byKey.get(`hcad:${hcad}`);
        byKey.delete(`hcad:${hcad}`);
        byKey.set(dedupKey, existing);
      } else if (dedupKey === `hcad:${hcad}`) {
        const matchingBldKey = Array.from(byKey.keys()).find((k) => {
          if (!k.startsWith(`bld:${hcad}#`)) return false;
          const bldEntry = byKey.get(k);
          return (
            normText(bldEntry?.address) === normText(entry.address) ||
            normText(bldEntry?.title) === normText(entry.title) ||
            normText(bldEntry?.title).includes(normText(entry.address))
          );
        });
        if (matchingBldKey) {
          existing = byKey.get(matchingBldKey);
        }
      }
    }
    const normalizedLost = Boolean(entry.isLost || entry.isDemolished);
    entry.isLost = normalizedLost;
    entry.isDemolished = normalizedLost;
    if (!existing) {
      byKey.set(dedupKey, entry);
      return;
    }
    // Merge enrichment flags onto existing work
    if (!existing.title && entry.title) existing.title = entry.title;
    if (!existing.address && entry.address) existing.address = entry.address;
    if ((!existing.yearBuilt || existing.yearBuilt < 1800) && entry.yearBuilt >= 1800) {
      existing.yearBuilt = entry.yearBuilt;
    }
    if (!existing.architect && entry.architect) existing.architect = entry.architect;
    if (!existing.style && entry.style) existing.style = entry.style;
    if (!existing.district && entry.district) existing.district = entry.district;
    existing.isLandmark = Boolean(existing.isLandmark || entry.isLandmark);
    existing.isGoodBrick = Boolean(existing.isGoodBrick || entry.isGoodBrick);
  };

  if (normKind === "owner_portfolio") {
    const { matchedPort, matchedPid } = findOwnerPortfolioEntry(ownershipPortfolios, cleanQuery, qNorm);

    const lostByHcad = new Map();
    for (const lf of overlaysData?.lost_houston?.features || []) {
      const lp = lf?.properties || {};
      const hc = String(lp.hcad_num || lp.modern_hcad_num || "").trim();
      if (/^\d{13}$/.test(hc)) {
        lostByHcad.set(hc, lp);
      }
    }

    const rawWorks = Array.isArray(matchedPort?.works) ? matchedPort.works : [];
    for (const wRow of rawWorks) {
      if (Array.isArray(wRow)) {
        // [acct, address, lat, lng, year_built, style_or_use, entity_name, status]
        const [acct, addr, lat, lng, yr, styleOrUse, entityName, statusFlag] = wRow;
        const cleanAcct = String(acct || "").trim();
        const lostRec = lostByHcad.get(cleanAcct);
        const isLost = statusFlag === "demolished" || Boolean(lostRec);
        upsertWork({
          isDemolished: isLost,
          isLost,
          hcadNum: cleanAcct,
          featureId: isLost && lostRec?.id ? String(lostRec.id) : cleanAcct,
          lostHoustonId: isLost && lostRec?.id ? String(lostRec.id) : "",
          title: String(addr || entityName || cleanAcct || "Portfolio Parcel"),
          address: String(addr || ""),
          yearBuilt: Number(yr) || 0,
          yearDemolished: isLost && lostRec?.year_demolished ? Number(lostRec.year_demolished) : null,
          architect: String(entityName || matchedPort?.label || ""),
          style: String(styleOrUse || ""),
          district: String(matchedPort?.label || matchedPid),
          entityName: String(entityName || ""),
          portfolioId: matchedPid,
          isLandmark: false,
          isGoodBrick: false,
          lat: Number(lat),
          lng: Number(lng),
        });
      } else if (wRow && typeof wRow === "object") {
        const cleanAcct = String(wRow.acct || wRow.hcad_num || "").trim();
        const isLost = Boolean(wRow.status === "demolished" || wRow.isDemolished);
        upsertWork({
          isDemolished: isLost,
          isLost,
          hcadNum: cleanAcct,
          featureId: String(wRow.featureId || cleanAcct),
          title: String(wRow.address || wRow.title || cleanAcct || "Portfolio Parcel"),
          address: String(wRow.address || ""),
          yearBuilt: Number(wRow.year_built ?? wRow.yearBuilt) || 0,
          yearDemolished: Number(wRow.year_demolished ?? wRow.yearDemolished) || null,
          architect: String(wRow.entity_name || wRow.entityName || matchedPort?.label || ""),
          style: String(wRow.style_or_use || wRow.style || ""),
          district: String(matchedPort?.label || matchedPid),
          entityName: String(wRow.entity_name || wRow.entityName || ""),
          portfolioId: matchedPid,
          isLandmark: Boolean(wRow.isLandmark),
          isGoodBrick: Boolean(wRow.isGoodBrick),
          lat: Number(wRow.lat),
          lng: Number(wRow.lng ?? wRow.lon),
        });
      }
    }

    const works = Array.from(byKey.values()).sort((a, b) => {
      const ya = a.yearBuilt >= 1800 ? a.yearBuilt : 9999;
      const yb = b.yearBuilt >= 1800 ? b.yearBuilt : 9999;
      if (ya !== yb) return ya - yb;
      return String(a.title).localeCompare(String(b.title));
    });

    works.forEach((w, idx) => {
      w.portfolioIndex = idx + 1;
    });

    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    let earliestYear = Infinity;
    let latestYear = -Infinity;
    let extantCount = 0;
    let demolishedCount = 0;

    for (const w of works) {
      if (w.lng < minLng) minLng = w.lng;
      if (w.lat < minLat) minLat = w.lat;
      if (w.lng > maxLng) maxLng = w.lng;
      if (w.lat > maxLat) maxLat = w.lat;
      if (w.yearBuilt >= 1800 && w.yearBuilt <= Math.max(getAtlasMaxYear(), 2035)) {
        if (w.yearBuilt < earliestYear) earliestYear = w.yearBuilt;
        if (w.yearBuilt > latestYear) latestYear = w.yearBuilt;
      }
      if (w.isDemolished) demolishedCount += 1;
      else extantCount += 1;
    }

    return {
      kind: "owner_portfolio",
      query: matchedPid,
      portfolioMeta: matchedPort || null,
      biography: resolvePortfolioBiography("owner_portfolio", matchedPid, ownershipPortfolios),
      works,
      stats: {
        totalCount: works.length,
        extantCount,
        demolishedCount,
        landmarkCount: 0,
        goodBrickCount: 0,
        distinctLlcs:
          Number(
            matchedPort?.distinct_entity_count ?? matchedPort?.distinct_llcs ?? matchedPort?.ec
          ) || 1,
        parcelCount: Number(matchedPort?.parcel_count ?? matchedPort?.c) || works.length,
        standingBuildingCount:
          Math.max(Number(matchedPort?.standing_building_count) || 0, works.length),
        pre1940Count:
          Number(matchedPort?.pre1940_count) ||
          works.filter((w) => w.yearBuilt >= 1800 && w.yearBuilt < 1940).length,
        totalMarketVal: Number(matchedPort?.total_market_val) || 0,
        unimprovedLotCount: Math.max(
          0,
          (Number(matchedPort?.parcel_count ?? matchedPort?.c) || works.length) -
            Math.max(Number(matchedPort?.standing_building_count) || 0, works.length)
        ),
        earliestYear: Number.isFinite(earliestYear) ? earliestYear : null,
        latestYear: Number.isFinite(latestYear) ? latestYear : null,
      },
      bounds:
        works.length > 0
          ? [
              [minLng, minLat],
              [maxLng, maxLat],
            ]
          : null,
    };
  }

  const checkMatch = (obj) => {
    if (!obj) return false;
    if (normKind === "style") {
      return (
        matchesPortfolioField(obj.style, qNorm) ||
        matchesPortfolioField(obj.bld_style, qNorm) ||
        matchesPortfolioField(obj.USER_STYLE || obj.arch_style, qNorm)
      );
    }
    return (
      matchesPortfolioField(obj.architect || obj.USER_ARCHITECT, qNorm) ||
      matchesPortfolioField(obj.builder || obj.contractor, qNorm)
    );
  };

  const ovMap =
    curatedOverrides && typeof curatedOverrides === "object"
      ? curatedOverrides.overrides || curatedOverrides
      : null;

  const demolishedLandmarkHcads = new Set();
  if (ovMap && typeof ovMap === "object") {
    for (const [ovKey, rec] of Object.entries(ovMap)) {
      if (!rec || typeof rec !== "object") continue;
      if (
        rec.suppress_only === true ||
        rec.is_demolished === true ||
        rec.demolished === true ||
        Number(rec.year_demolished) > 0
      ) {
        const rawHcad = String(
          rec.hcad_num || (ovKey.includes("#") ? ovKey.split("#")[0] : ovKey)
        ).trim();
        if (/^\d{13}$/.test(rawHcad)) demolishedLandmarkHcads.add(rawHcad);
      }
    }
  }
  for (const lf of overlaysData?.lost_houston?.features || []) {
    const lp = lf?.properties || {};
    if (
      lp.source_cohort === "coh_landmark_demolished" ||
      lp.source_cohort === "watchlist_graduated" ||
      lp.coh_landmark_id ||
      Boolean(lp.demolished_date)
    ) {
      const candList = [
        lp.hcad_num,
        lp.modern_hcad_num,
        ...(Array.isArray(lp.site_hcad_nums) ? lp.site_hcad_nums : []),
      ];
      for (const rawH of candList) {
        const lh = String(rawH || "").trim();
        if (/^\d{13}$/.test(lh)) demolishedLandmarkHcads.add(lh);
      }
    }
  }
  for (const mf of overlaysData?.landmarks?.features || []) {
    const mp = mf?.properties || {};
    if (mp.demolished === true) {
      for (const rawH of [mp.site_hcad_num, mp.hcad_num]) {
        const mh = String(rawH || "").trim();
        if (/^\d{13}$/.test(mh)) demolishedLandmarkHcads.add(mh);
      }
    }
  }

  // 1. Scan enriched searchIndex
  if (Array.isArray(searchIndex)) {
    for (const row of searchIndex) {
      if (!checkMatch(row)) continue;
      const lng = Number(row.lon ?? row.lng);
      const lat = Number(row.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      const rowHcad = String(row.hcad_num || "").trim();
      if (
        row.kind === "lost_houston" ||
        row.type === "lost_houston" ||
        row.demolished === true ||
        row.is_demolished === true ||
        row.suppress_only === true ||
        row.hcad_num === "Demolished" ||
        row.overlay_layer ||
        row.year_demolished ||
        row.type === "historical_waterway" ||
        row.type === "historical_railroad" ||
        row.type === "district" ||
        row.type === "red_book_1915" ||
        (rowHcad && demolishedLandmarkHcads.has(rowHcad))
      ) {
        continue;
      }
      upsertWork({
        isDemolished: false,
        isLost: false,
        hcadNum: String(row.hcad_num || ""),
        featureId: String(row.building_id || row.id || ""),
        title: String(row.name || row.building_name || row.address || "Historic Structure"),
        address: String(row.address || ""),
        yearBuilt: Number(row.year_built) || 0,
        yearDemolished: null,
        architect: String(row.architect || row.builder || ""),
        style: String(row.style || ""),
        district: String(row.district || row.neighborhood || ""),
        isLandmark: Boolean(row.landmark_name || row.landmark_type),
        isGoodBrick: Boolean(row.good_brick_years || row.award_year),
        lng,
        lat,
      });
    }
  }

  // 2. Scan curatedOverrides directly (catches multi-building campus overrides with polygon geometry)
  if (ovMap && typeof ovMap === "object") {
    for (const [ovKey, rec] of Object.entries(ovMap)) {
      if (!rec || typeof rec !== "object" || !checkMatch(rec)) continue;
      if (
        rec.suppress_only === true ||
        rec.is_demolished === true ||
        rec.demolished === true ||
        Number(rec.year_demolished) > 0 ||
        Number(rec.year_built) <= 0
      ) {
        continue;
      }
      const [lng, lat] = geomCentroid(rec.geometry);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      const rawHcad = String(rec.hcad_num || (ovKey.includes("#") ? ovKey.split("#")[0] : ovKey)).trim();
      if (/^\d{13}$/.test(rawHcad) && demolishedLandmarkHcads.has(rawHcad)) continue;
      upsertWork({
        isDemolished: false,
        isLost: false,
        hcadNum: /^\d{13}$/.test(rawHcad) ? rawHcad : "",
        featureId: ovKey.includes("#") ? ovKey : String(rec.building_id || ""),
        title: String(rec.building_name || rec.address || ovKey),
        address: String(rec.address || ""),
        yearBuilt: Number(rec.year_built) || 0,
        yearDemolished: null,
        architect: String(rec.architect || rec.builder || ""),
        style: String(rec.style || ""),
        district: String(rec.historic_district || ""),
        isLandmark: Boolean(rec.landmark_type || rec.landmark_code),
        isGoodBrick: Boolean(rec.good_brick_awards && rec.good_brick_awards.length),
        lng,
        lat,
      });
    }
  }

  // 3. Scan COH Landmarks (skipping demolished entries so they appear strictly via Lost Houston)
  const lmFeatures = overlaysData?.landmarks?.features || [];
  for (const feat of lmFeatures) {
    const p = feat?.properties || {};
    if (p.demolished === true || p.hcad_num === "Demolished" || p.USER_HCAD_NUM === "Demolished") {
      continue;
    }
    if (!checkMatch(p)) continue;
    const [lng, lat] = geomCentroid(feat.geometry);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    upsertWork({
      isDemolished: false,
      isLost: false,
      hcadNum: String(p.hcad_num || p.USER_HCAD_NUM || ""),
      featureId: String(p.id || ""),
      title: String(p.name || p.USER_LANDMARK || p.address || "Designated Landmark"),
      address: String(p.address || p.USER_ADDRESS || ""),
      yearBuilt: Number(p.year_built || p.USER_YR_BUILT) || 0,
      yearDemolished: null,
      architect: String(p.architect || p.USER_ARCHITECT || ""),
      style: String(p.style || p.USER_STYLE || ""),
      district: String(p.historic_district || ""),
      isLandmark: true,
      isGoodBrick: false,
      lng,
      lat,
    });
  }

  // 4. Scan Demolished `Lost Houston` archive (`overlaysData.lost_houston`)
  const lostFeatures = overlaysData?.lost_houston?.features || [];
  for (const feat of lostFeatures) {
    const p = feat?.properties || {};
    if (!checkMatch(p)) continue;
    const [lng, lat] = geomCentroid(feat.geometry);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const canonicalHcad = String(
      p.hcad_num ||
        p.modern_hcad_num ||
        (Array.isArray(p.site_hcad_nums) && p.site_hcad_nums.length ? p.site_hcad_nums[0] : "") ||
        ""
    ).trim();
    const demoYr = Number(p.year_demolished) || 0;
    const lostCandidateHcads = [
      canonicalHcad,
      ...(Array.isArray(p.site_hcad_nums) ? p.site_hcad_nums.map((x) => String(x || "").trim()) : []),
    ];
    for (const hc of lostCandidateHcads) {
      if (!hc) continue;
      if (byKey.has(`hcad:${hc}`)) {
        const ext = byKey.get(`hcad:${hc}`);
        if (ext && !ext.isDemolished && ((demoYr > 0 && ext.yearBuilt >= demoYr - 1) || demolishedLandmarkHcads.has(hc))) {
          byKey.delete(`hcad:${hc}`);
        }
      }
      if (demolishedLandmarkHcads.has(hc)) {
        for (const existingKey of Array.from(byKey.keys())) {
          if (existingKey.startsWith(`bld:${hc}#`)) {
            byKey.delete(existingKey);
          }
        }
      }
    }
    const rawLostTitle = String(p.name || "Lost Houston Structure");
    const cleanLostTitle =
      p.lifespan_label && rawLostTitle.endsWith(`(${p.year_built})`)
        ? rawLostTitle.slice(0, -`(${p.year_built})`.length).trim()
        : rawLostTitle;
    upsertWork({
      isDemolished: true,
      isLost: true,
      hcadNum: canonicalHcad,
      featureId: String(p.id || ""),
      lostHoustonId: String(p.id || ""),
      title: cleanLostTitle,
      address: String(p.historic_address_1915 || p.historic_address || p.address || ""),
      yearBuilt: Number(p.year_built) || 0,
      yearDemolished: Number(p.year_demolished) || null,
      lifespanLabel: String(p.lifespan_label || ""),
      sourceCohort: String(p.source_cohort || ""),
      sourceCohortLabel: String(p.source_cohort_label || ""),
      architect: String(p.architect || p.builder || ""),
      style: String(p.style || ""),
      district: String(p.neighborhood || "Demolished Landmark"),
      isLandmark: Boolean(p.coh_landmark_code || p.nrhp_refnum),
      isGoodBrick: Boolean(
        p.good_brick_years ||
          p.good_brick_award ||
          /good brick/i.test(String(p.description || p.narrative || ""))
      ),
      lng,
      lat,
    });
  }

  const works = Array.from(byKey.values()).sort((a, b) => {
    const ya = a.yearBuilt >= 1800 ? a.yearBuilt : 9999;
    const yb = b.yearBuilt >= 1800 ? b.yearBuilt : 9999;
    if (ya !== yb) return ya - yb;
    return String(a.title).localeCompare(String(b.title));
  });

  works.forEach((w, idx) => {
    w.portfolioIndex = idx + 1;
  });

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  let earliestYear = Infinity;
  let latestYear = -Infinity;
  let extantCount = 0;
  let demolishedCount = 0;
  let landmarkCount = 0;
  let goodBrickCount = 0;

  for (const w of works) {
    if (w.lng < minLng) minLng = w.lng;
    if (w.lat < minLat) minLat = w.lat;
    if (w.lng > maxLng) maxLng = w.lng;
    if (w.lat > maxLat) maxLat = w.lat;
    if (w.yearBuilt >= 1800 && w.yearBuilt <= Math.max(getAtlasMaxYear(), 2035)) {
      if (w.yearBuilt < earliestYear) earliestYear = w.yearBuilt;
      if (w.yearBuilt > latestYear) latestYear = w.yearBuilt;
    }
    if (w.isDemolished) demolishedCount += 1;
    else extantCount += 1;
    if (w.isLandmark) landmarkCount += 1;
    if (w.isGoodBrick) goodBrickCount += 1;
  }

  return {
    kind: normKind,
    query: cleanQuery,
    biography: resolvePortfolioBiography(normKind, cleanQuery, ownershipPortfolios),
    works,
    stats: {
      totalCount: works.length,
      extantCount,
      demolishedCount,
      landmarkCount,
      goodBrickCount,
      earliestYear: Number.isFinite(earliestYear) ? earliestYear : null,
      latestYear: Number.isFinite(latestYear) ? latestYear : null,
    },
    bounds:
      works.length > 0
        ? [
            [minLng, minLat],
            [maxLng, maxLat],
          ]
        : null,
  };
}

/**
 * Pure, DOM-free wire decoder that transforms a compact `permits_<prefix3>.json` shard record,
 * PMTiles feature properties, and `ownership_portfolios.json` catalog into a normalized
 * Ownership Portfolio X-Ray & Entity Unmasking view-model (`DF-5`).
 *
 * Accepts either:
 *   - Options object: `decodeParcelOwnershipXray({ featureProps, permitShardRec, ownershipPortfolios })`
 *   - Positional arguments: `decodeParcelOwnershipXray(permitShardRec, featureProps, portfolioCatalog)`
 */
export function decodeParcelOwnershipXray(
  arg0 = null,
  featurePropsArg = null,
  portfolioCatalogArg = null
) {
  let shard = {};
  let props = {};
  let portfolioCatalog = null;

  if (
    arg0 &&
    typeof arg0 === "object" &&
    !Array.isArray(arg0) &&
    ("featureProps" in arg0 ||
      "permitShardRec" in arg0 ||
      "ownershipPortfolios" in arg0 ||
      "portfolioCatalog" in arg0)
  ) {
    shard = arg0.permitShardRec && typeof arg0.permitShardRec === "object" ? arg0.permitShardRec : {};
    props = arg0.featureProps && typeof arg0.featureProps === "object" ? arg0.featureProps : {};
    portfolioCatalog = arg0.ownershipPortfolios || arg0.portfolioCatalog || null;
  } else {
    shard = arg0 && typeof arg0 === "object" ? arg0 : {};
    props = featurePropsArg && typeof featurePropsArg === "object" ? featurePropsArg : {};
    portfolioCatalog = portfolioCatalogArg || null;
  }

  const rawTier = resolveEffectiveOwnershipTier(
    shard.ot || props.own_tier,
    props.use_category,
    props.landmark_name || props.bld_name || props.owner || props.owner_name || shard.owner
  );
  const tierObj =
    OWNERSHIP_TIER_ITEMS.find((item) => item.key === rawTier) || OWNERSHIP_TIER_ITEMS[0];
  const ownTier = tierObj.key;
  const directOwnerProbe = String(props.owner || props.owner_name || shard.owner || "").trim();
  const earlyConfidential = Boolean(
    shard.conf ||
      props.conf ||
      isConfidentialOwnerName(props.owner) ||
      isConfidentialOwnerName(props.owner_name) ||
      isConfidentialOwnerName(shard.owner)
  );
  const rawPortfolioId = earlyConfidential ? "" : String(shard.pid || props.port_id || "").trim();

  const portMap =
    !earlyConfidential && portfolioCatalog && typeof portfolioCatalog === "object"
      ? portfolioCatalog.portfolios || portfolioCatalog
      : null;
  const rawPortfolioMeta =
    rawPortfolioId && portMap && typeof portMap === "object" && portMap[rawPortfolioId]
      ? portMap[rawPortfolioId]
      : null;

  const hcadNum = String(props.hcad_num || shard.hcad_num || "").trim();
  let workEntityName = "";
  if (hcadNum && Array.isArray(rawPortfolioMeta?.works)) {
    const matchedWork = rawPortfolioMeta.works.find(
      (w) => (Array.isArray(w) && String(w[0] || "") === hcadNum) || (w && w.acct === hcadNum)
    );
    if (Array.isArray(matchedWork) && matchedWork[6]) {
      workEntityName = String(matchedWork[6]).trim();
    } else if (matchedWork && typeof matchedWork === "object" && matchedWork.entity_name) {
      workEntityName = String(matchedWork.entity_name).trim();
    }
  }

  const candidateOwnerName = String(
    directOwnerProbe || workEntityName || rawPortfolioMeta?.primary_entity || ""
  ).trim();
  const isConfidential = Boolean(earlyConfidential || isConfidentialOwnerName(candidateOwnerName));
  const portfolioId = isConfidential ? "" : rawPortfolioId;
  const portfolioMeta = isConfidential ? null : rawPortfolioMeta;
  const rawOwnerName =
    !isConfidential && candidateOwnerName && !isPlaceholderOwnerName(candidateOwnerName)
      ? candidateOwnerName
      : "";
  const rawBillingAddress = String(
    shard.m || props.mail_addr || portfolioMeta?.billing_address || ""
  ).trim();
  const coOwners = isConfidential
    ? []
    : Array.isArray(shard.co)
    ? shard.co.map((item) => String(item || "").trim()).filter(Boolean)
    : Array.isArray(props.co_owners)
    ? props.co_owners.map((item) => String(item || "").trim()).filter(Boolean)
    : [];
  const careOfMatch = /^C\/O\s+([^-]+?)\s+-\s+(.+)$/i.exec(rawBillingAddress);
  const rawCareOf = String(
    (!Array.isArray(shard.co) && shard.co) ||
      props.care_of ||
      portfolioMeta?.care_of ||
      (careOfMatch ? careOfMatch[1] : "") ||
      ""
  ).trim();
  const rawFlip = shard.flip ?? props.flip_days ?? null;
  const flipDays =
    !isConfidential &&
    rawFlip !== null &&
    rawFlip !== undefined &&
    rawFlip !== "" &&
    Number.isFinite(Number(rawFlip))
      ? Number(rawFlip)
      : null;

  const isRedactedHomestead = Boolean(
    isConfidential || (ownTier === "homestead" && (!rawBillingAddress && !rawCareOf))
  );
  const billingAddress = isRedactedHomestead ? "" : rawBillingAddress;
  const careOfAgent = isRedactedHomestead ? "" : rawCareOf;

  // Decode 22-year (2005-2026) HCAD certified-roll ownership tenures with Current-Tenure-Only
  // Sec. 25.025 redaction (`filterConfidentialOwnerHistoryAndDeeds`): when `isConfidential` is true,
  // the active homeowner's tenure (`endYear >= getAtlasMaxYear()`) and acquisition deed are masked,
  // while verified prior unrelated owners (`endYear < getAtlasMaxYear()`) are retained (`DF-1`).
  const rawOwnerHistoryTenures = decodeCompactOwnerHistory(
    shard.oh || props.owner_history || "",
    rawOwnerName
  );
  const ownerHistoryTenures = filterConfidentialOwnerHistoryAndDeeds(
    rawOwnerHistoryTenures,
    [],
    [],
    [],
    isConfidential,
    getAtlasMaxYear(),
    [props.owner, props.owner_name, shard.owner, candidateOwnerName]
  ).tenures;
  const priorTenureSource =
    isConfidential ||
    (ownerHistoryTenures.length > 0 && ownerHistoryTenures[0].endYear < getAtlasMaxYear())
      ? ownerHistoryTenures
      : ownerHistoryTenures.slice(1);
  const priorOwners = priorTenureSource.map((t) => ({
    ownerName: t.ownerName,
    spanLabel: t.spanLabel,
    startYear: t.startYear,
    endYear: t.endYear,
    acqDate: t.acqDate,
    deed: t.deed,
  }));
  const recordedTenureSince =
    !isConfidential && ownerHistoryTenures.length > 0
      ? ownerHistoryTenures[0].acqDate === "<=1988"
        ? "<=1988 (HCAD Mainframe Baseline)"
        : ownerHistoryTenures[0].acqDate || String(ownerHistoryTenures[0].startYear)
      : "";
  const recordedTenureTooltip =
    !isConfidential && ownerHistoryTenures.length > 0 && ownerHistoryTenures[0].acqDate === "<=1988"
      ? "Prior to HCAD opening in 1983, tax assessments were handled by the Harris County Tax Assessor-Collector's Office; in 1983 microfilm rolls transferred to HCAD and were digitized on January 2, 1988 (01/02/1988). 1983-1985 rolls are held at Harris County Archives (archives@hctx.net)."
      : "";

  const activeRollOwner =
    !isConfidential &&
    ownerHistoryTenures.length > 0 &&
    ownerHistoryTenures[0].endYear >= getAtlasMaxYear() &&
    !isPlaceholderOwnerName(ownerHistoryTenures[0].ownerName)
      ? ownerHistoryTenures[0].ownerName
      : "";

  const recordedOwner = isConfidential
    ? "Protected Individual Homestead (TX Tax Code Sec. 25.025)"
    : rawOwnerName || activeRollOwner || "Owner of Record (HCAD)";

  const siblingEntities = isConfidential
    ? []
    : Array.isArray(portfolioMeta?.entity_samples)
    ? portfolioMeta.entity_samples
    : Array.isArray(portfolioMeta?.entities)
    ? portfolioMeta.entities
    : [];
  const officers = isConfidential
    ? []
    : Array.isArray(portfolioMeta?.tx_sos_officers)
    ? portfolioMeta.tx_sos_officers
    : Array.isArray(portfolioMeta?.officers)
    ? portfolioMeta.officers
    : [];
  const portfolioCount = isConfidential
    ? 0
    : Number(portfolioMeta?.parcel_count ?? portfolioMeta?.c) ||
      (Array.isArray(portfolioMeta?.works) ? portfolioMeta.works.length : 0) ||
      (portfolioId ? 1 : 0);
  const entityCount = isConfidential
    ? 0
    : Number(
        portfolioMeta?.distinct_entity_count ?? portfolioMeta?.distinct_llcs ?? portfolioMeta?.ec
      ) || Math.max(1, siblingEntities.length);

  let beneficialSteward = "";
  if (isConfidential) {
    beneficialSteward = "";
  } else if (portfolioMeta) {
    beneficialSteward = String(portfolioMeta.label || portfolioMeta.primary_entity || "").trim();
  } else if (ownTier === "anonymity_shield") {
    beneficialSteward = careOfAgent
      ? `${careOfAgent} (Registered-Agent / Nominee Shield)`
      : billingAddress
      ? `Registered-Agent Hub (${billingAddress})`
      : "Registered-Agent / Nominee Trust Shield";
  }

  const isCorporateOrTrust = !isConfidential && isEntityOrTrustOwnerName(rawOwnerName);

  const searchTarget = isConfidential
    ? ""
    : siblingEntities[0] ||
      portfolioMeta?.primary_entity ||
      (isCorporateOrTrust ? rawOwnerName : "") ||
      portfolioMeta?.label ||
      rawOwnerName ||
      "";

  const parsedDeedEntries = !isConfidential
    ? parseCompactDeedWireEntries(String(shard.d || props.deed_chain || "").replace(/;/g, "|"))
    : [];
  const latestFormattedDeed =
    parsedDeedEntries.length > 0
      ? formatClerkInstrumentToken(parsedDeedEntries[0].token, parsedDeedEntries[0].isoDate)
      : ownerHistoryTenures[0]?.deed || null;
  const latestClerkFileNum =
    latestFormattedDeed && latestFormattedDeed.portal === "rp"
      ? latestFormattedDeed.copyValue
      : "";
  const clerkTarget =
    latestClerkFileNum || (!isConfidential && rawOwnerName ? rawOwnerName : hcadNum || "HOUSTON");

  const useCatClean = String(props.use_category || "").trim();
  const stateClassClean = String(props.state_class || shard.sc || "")
    .trim()
    .toUpperCase();
  const styleTextClean = String(
    props.bld_style || props.building_style || props.structure_type || ""
  ).trim();
  const isOwnerOccupiedPlex = Boolean(
    ownTier === "homestead" &&
      (useCatClean === "Multi-Family" ||
        /^B[234]/.test(stateClassClean) ||
        /\b(?:DUPLEX|TRIPLEX|FOURPLEX|QUADPLEX|TWO-FAMILY|THREE-FAMILY|FOUR-FAMILY|2-FAMILY|3-FAMILY|4-FAMILY)\b/i.test(
          styleTextClean
        ))
  );
  const ownerOccupiedPlexNote = isOwnerOccupiedPlex
    ? "Owner-Occupied Duplex / Triplex / Fourplex (HCAD Class B2-B4): Owner of record shares situs and tax-billing address with this 2-to-4 unit structure while leasing adjacent units; colored light-blue Homestead on the map."
    : "";

  return {
    ownTier,
    tierLabel: tierObj.label,
    tierShortLabel: tierObj.shortLabel || tierObj.label,
    tierColor: resolveOwnershipTierColor(ownTier, useCatClean),
    portfolioId,
    portId: portfolioId,
    portfolioMeta,
    ownerName: recordedOwner,
    recordedOwner,
    beneficialSteward,
    portfolioCount,
    entityCount,
    siblingEntities,
    officers,
    coOwners,
    billingAddress,
    mailingAddress: billingAddress,
    careOfAgent,
    careOf: careOfAgent,
    flipDays,
    isConfidential,
    isRedactedHomestead,
    ownerHistoryTenures,
    priorOwners,
    recordedTenureSince,
    recordedTenureTooltip,
    isOwnerOccupiedPlex,
    ownerOccupiedPlexNote,
    isCorporateOrTrust,
    latestClerkFileNum,
    txComptrollerUrl: buildTxComptrollerSearchUrl(searchTarget),
    clerkUrl: buildHarrisCountyClerkRpUrl(clerkTarget),
  };
}

export function calibrateDirectoryConstructionYear(props = {}, cdRec = null, fallbackYear = 0) {
  const yrBuilt = Number(fallbackYear || props?.year_built) || 0;
  const rawCitation = String(props?.source_citation || props?.year_source || "");
  const cdEarliest = Number(cdRec?.e) || 0;
  const isExplicitReplacement =
    /\b(?:rebuilt|replacement|replaced|new\s+building|wing|addition|annex|tower|demolished|modern)\b/i.test(
      rawCitation
    );
  const sourceType = String(props?.source_type || "");
  const combinedSrc = `${sourceType} ${rawCitation}`;
  const hasPrimaryPermitOrBla =
    /\b(?:bla\s+card|building\s+permit|block\s+book|cr001|cr067|tax\s+roll)\b/i.test(combinedSrc) ||
    Boolean(props?.original_permit);
  const isDirectoryOrSurveyOverride =
    !hasPrimaryPermitOrBla &&
    (/\bcity\s+director(?:y|ies)\b/i.test(rawCitation) ||
      /\bcity\s+director(?:y|ies)\b/i.test(sourceType) ||
      (/\bhpo\b|\bhistoric\s+district\s+survey\b/i.test(sourceType) && yrBuilt - cdEarliest <= 2));
  const shouldCalibrate =
    cdEarliest >= 1836 &&
    yrBuilt > cdEarliest &&
    !props?.is_demolished &&
    !props?.suppress_only &&
    !isExplicitReplacement &&
    isDirectoryOrSurveyOverride;
  const year = shouldCalibrate ? cdEarliest : yrBuilt;
  const citation =
    shouldCalibrate && rawCitation
      ? rawCitation.replace(new RegExp(`^${yrBuilt}\\b`), String(year))
      : rawCitation;
  return { shouldCalibrate, year, citation };
}

/**
 * Pure, DOM-free wire decoder that merges `1836-2026` deed chains (`d`), pre-demolition flip velocity (`flip`),
 * historical City Directory occupants (`r`), 1915 Red Book entries, original builder/architect citations,
 * and COH building/demolition permits (`p`) into a single chronological Chain of Stewardship model (`DF-5`).
 */
export function buildStewardshipTimelineModel({
  deeds = null,
  flipDays = null,
  permits = null,
  directoryOccupants = null,
  yearBuilt = 0,
  remodelYear = 0,
  redBookRecord = null,
  historicContractor = "",
  landmarkInfo = null,
  featureProps = null,
  permitShardRec = null,
  citydirRec = null,
  cityDirInfo = null,
  redBookHits = null,
  ownershipPortfolios = null,
} = {}) {
  const events = [];
  const decodedDeeds = [];
  const decodedOccupants = [];

  const props = featureProps && typeof featureProps === "object" ? featureProps : {};
  const shard = permitShardRec && typeof permitShardRec === "object" ? permitShardRec : {};
  const rawCdRec = citydirRec || cityDirInfo?.auditHit || cityDirInfo;
  const cdRec = rawCdRec && typeof rawCdRec === "object" ? rawCdRec : null;

  const yrBuilt = Number(yearBuilt || props.year_built || shard.yr) || 0;
  const effContractor = String(
    historicContractor || props.architect || props.builder || props.contractor || shard.c || ""
  ).trim();
  const origPermit = String(props.original_permit || shard.op || "").trim();
  const origCost = String(props.original_cost || shard.oc || "").trim();

  const { year: effConstructYr, citation: effConstructCitation } =
    calibrateDirectoryConstructionYear(props, cdRec, yrBuilt);
  if (yrBuilt >= 1836 && yrBuilt <= 2035) {
    const subtitleParts = [];
    if (origPermit) subtitleParts.push(origPermit);
    if (origCost) subtitleParts.push(`Permit Value: ${origCost}`);
    if (effContractor) subtitleParts.push(`Original Architect / Builder: ${effContractor}`);
    const constructionSubtitle =
      subtitleParts.length > 0
        ? subtitleParts.join(" · ")
        : "Recorded on Harris County CAMA / Archival Survey Roll";
    events.push({
      kind: "construction",
      category: "construction",
      year: effConstructYr,
      dateLabel: String(effConstructYr),
      sortKey: `${effConstructYr}-01-01`,
      title: `Original Structure Built (${effConstructYr})`,
      subtitle: constructionSubtitle,
      citation: effConstructCitation,
      badge: "Construction",
      url: null,
    });
  }

  const rbList = [];
  if (redBookRecord && typeof redBookRecord === "object") {
    rbList.push(redBookRecord.properties || redBookRecord);
  }
  if (Array.isArray(redBookHits)) {
    for (const h of redBookHits) {
      if (h && typeof h === "object") {
        rbList.push(h.properties || h);
      }
    }
  }
  for (const rb of rbList) {
    const rbTitle = String(
      rb.title || rb.name || rb.owner_or_business || "1915 Red Book of Houston Entry"
    ).trim();
    const rbDesc = String(
      rb.occupation_or_type || rb.category || rb.subtitle || "Black Houston Resident / Business"
    ).trim();
    events.push({
      kind: "red_book_1915",
      category: "red_book_1915",
      year: 1915,
      dateLabel: "1915",
      sortKey: "1915-06-19",
      title: `1915 Red Book of Houston: ${rbTitle}`,
      subtitle: rbDesc,
      citation: "1915 Red Book of Houston (Rice Woodson Research Center / HPL)",
      badge: "1915 Red Book",
      url: "https://cdm17006.contentdm.oclc.org/digital/collection/p17006coll18/id/297",
    });
  }

  const effOccs =
    Array.isArray(directoryOccupants) && directoryOccupants.length > 0
      ? directoryOccupants
      : Array.isArray(cdRec?.r)
      ? cdRec.r
      : [];

  if (Array.isArray(effOccs) && effOccs.length > 0) {
    const occAddrSuffix = props.address ? ` at ${String(props.address).trim()}` : "";
    const cdEarliestYr = Number(cdRec?.e) || 0;
    const buildOccCitation = (yr, name, role) => {
      if (yr >= 1836 && (yr !== cdEarliestYr || !cdRec?.c)) {
        return `${yr} Houston City Directory: ${name}${role ? ` (${role})` : ""}${occAddrSuffix}`;
      }
      return String(cdRec?.c || "");
    };
    for (const row of effOccs) {
      const isTuple = Array.isArray(row) && row.length >= 2;
      const isObj = !isTuple && row && typeof row === "object";
      if (!isTuple && !isObj) continue;
      const yr = Number(isTuple ? row[0] : row.year) || 0;
      const name = String((isTuple ? row[1] : row.name) || "").trim();
      const role = String((isTuple ? row[2] : row.role) || "").trim();
      if (!name) continue;
      decodedOccupants.push({ year: yr, name, role });
      events.push({
        kind: "city_directory",
        category: "city_directory",
        year: yr || 1930,
        dateLabel: yr >= 1836 ? String(yr) : "Historic",
        sortKey: yr >= 1836 ? `${yr}-06-01` : "1930-06-01",
        title: `City Directory Occupant: ${name}`,
        subtitle: role
          ? `${role} (Morrison & Fourmy / Polk Houston City Directory)`
          : "Morrison & Fourmy / Polk Houston City Directory",
        citation: buildOccCitation(yr, name, role),
        badge: "Directory Occupant",
        url: null,
      });
    }
  } else if (cdRec && Number(cdRec.e) >= 1836) {
    const cdYr = Number(cdRec.e);
    events.push({
      kind: "city_directory",
      category: "city_directory",
      year: cdYr,
      dateLabel: String(cdYr),
      sortKey: `${cdYr}-06-01`,
      title: `Houston City Directory Citation (${cdYr})`,
      subtitle: "Morrison & Fourmy / Polk Houston City Directory",
      citation: String(cdRec.c || ""),
      badge: "Directory Occupant",
      url: null,
    });
  }

  const yrRemodel =
    Number(remodelYear || props.remodel_year || props.yr_remodel || shard.remod) || 0;
  if (yrRemodel >= 1850 && yrRemodel !== effConstructYr) {
    events.push({
      kind: "remodel",
      category: "remodel",
      year: yrRemodel,
      dateLabel: String(yrRemodel),
      sortKey: `${yrRemodel}-07-01`,
      title: `Major Remodel / Rehabilitation (${yrRemodel})`,
      subtitle: "Recorded on HCAD Building Improvement History",
      citation: "",
      badge: "Rehabilitation",
      url: null,
    });
  }

  const effLandmark =
    landmarkInfo && typeof landmarkInfo === "object"
      ? landmarkInfo
      : props.landmark_name || props.landmark_type
      ? {
          title: props.landmark_name || props.landmark_type,
          subtitle: props.historic_district || "City of Houston / National Register Designation",
          year: Number(props.designation_year) || 2005,
        }
      : null;

  if (effLandmark && effLandmark.title) {
    const lmYear = Number(effLandmark.year) || 2005;
    events.push({
      kind: "landmark",
      category: "landmark",
      year: lmYear,
      dateLabel: effLandmark.year ? String(effLandmark.year) : "Designated",
      sortKey: `${lmYear}-09-01`,
      title: String(effLandmark.title),
      subtitle: String(effLandmark.subtitle || "City of Houston / National Register Designation"),
      citation: "",
      badge: "Preservation Milestone",
      url: effLandmark.url || null,
    });
  }

  const rawTimelineOwner = String(props.owner || props.owner_name || shard.owner || "").trim();
  const isConfidentialTimeline = Boolean(
    shard.conf ||
      props.conf ||
      isConfidentialOwnerName(props.owner) ||
      isConfidentialOwnerName(props.owner_name) ||
      isConfidentialOwnerName(shard.owner)
  );
  const rawOhTenures = decodeCompactOwnerHistory(
    shard.oh || props.owner_history || "",
    isConfidentialTimeline ? "" : rawTimelineOwner
  );
  const rawDeedSource = [];
  if (Array.isArray(deeds) && deeds.length > 0) {
    rawDeedSource.push(...deeds);
  } else {
    const rawDeedStr = typeof deeds === "string" ? deeds : String(shard.d || props.deed_chain || "");
    if (rawDeedStr.trim()) {
      for (const e of parseCompactDeedWireEntries(rawDeedStr)) {
        if (!e.isoDate) continue;
        rawDeedSource.push([e.isoDate, e.token, e.deedId, e.typeCode, e.grantor, e.grantee]);
      }
    }
  }
  const normalizedTimelineDeeds = [];
  for (const dRow of rawDeedSource) {
    let dt = "";
    let clerkNumRaw = "";
    let deedId = "";
    let code = "D";
    let grantor = "";
    let grantee = "";
    if (Array.isArray(dRow)) {
      dt = String(dRow[0] || "").trim();
      clerkNumRaw = String(dRow[1] || "").trim();
      deedId = String(dRow[2] || "").trim();
      code = String(dRow[3] || "D").trim().toUpperCase();
      grantor = String(dRow[4] || "").trim();
      grantee = String(dRow[5] || "").trim();
    } else if (dRow && typeof dRow === "object") {
      dt = String(dRow.date || dRow.dt || "").trim();
      clerkNumRaw = String(dRow.clerk_num || dRow.clerkFileNum || "").trim();
      deedId = String(dRow.deed_id || dRow.deedId || "").trim();
      code = String(dRow.type || dRow.code || "D").trim().toUpperCase();
      grantor = String(dRow.grantor || "").trim();
      grantee = String(dRow.grantee || "").trim();
    }
    if (!dt) continue;
    const normInst = clerkNumRaw ? formatClerkInstrumentToken(clerkNumRaw, dt) : null;
    normalizedTimelineDeeds.push({
      date: dt,
      clerkNumRaw,
      normInst,
      matchKey: normInst?.matchKey || "",
      deedId,
      code,
      grantor,
      grantee,
    });
  }
  const rawMlList = shard.ml ? decodeCompactMechanicsLiens(shard.ml) : [];
  const filteredTimelineConf = filterConfidentialOwnerHistoryAndDeeds(
    rawOhTenures,
    normalizedTimelineDeeds,
    rawMlList,
    [],
    isConfidentialTimeline,
    getAtlasMaxYear(),
    [props.owner, props.owner_name, shard.owner, rawTimelineOwner]
  );
  const ohTenures = filteredTimelineConf.tenures;
  const effDeeds = filteredTimelineConf.deeds;
  const effMlList = filteredTimelineConf.mlItems;

  // Index `ohTenures` by canonical Clerk instrument key and acquisition date so deed nodes receive
  // Grantee names without duplicating conveyance rows (`DF-6`, `UT-7`).
  const tenureByClerkKey = new Map();
  const tenureByAcqDate = new Map();
  const consumedTenureIdx = new Set();
  ohTenures.forEach((t, idx) => {
    if (t.deed && t.deed.matchKey && !tenureByClerkKey.has(t.deed.matchKey)) {
      tenureByClerkKey.set(t.deed.matchKey, { tenure: t, idx });
    }
    if (t.acqDate && t.acqDate !== "<=1988" && !tenureByAcqDate.has(t.acqDate)) {
      tenureByAcqDate.set(t.acqDate, { tenure: t, idx });
    }
  });

  for (const dItem of effDeeds) {
    const dt = dItem.date;
    const clerkNumRaw = dItem.clerkNumRaw;
    const normInst = dItem.normInst;
    const deedId = dItem.deedId;
    const code = dItem.code;
    const rowGrantor = dItem.grantor;
    const rowGrantee = dItem.grantee;
    const clerkNum = normInst ? normInst.copyValue : clerkNumRaw;
    const clerkDisplay = normInst ? normInst.displayValue : clerkNumRaw;

    let matchedEntry =
      (normInst && normInst.matchKey ? tenureByClerkKey.get(normInst.matchKey) : null) ||
      tenureByAcqDate.get(dt) ||
      null;
    if (matchedEntry && consumedTenureIdx.has(matchedEntry.idx)) {
      matchedEntry = null;
    }
    if (matchedEntry) {
      consumedTenureIdx.add(matchedEntry.idx);
    }
    const granteeName = matchedEntry ? matchedEntry.tenure.ownerName : rowGrantee;
    const granteeSpan = matchedEntry ? matchedEntry.tenure.spanLabel : "";
    const grantorName = rowGrantor;

    const typeLabel =
      code === "S"
        ? "Subdivision Plat / Replat Conveyance"
        : code === "O"
        ? "Official Public Record Transfer"
        : "Warranty / Grant Deed Transfer";
    const clerkUrl = clerkNum ? buildHarrisCountyClerkRpUrl(clerkNum) : null;
    const deedObj = {
      date: dt,
      clerkFileNum: clerkNum,
      deedId,
      typeCode: code,
      typeLabel,
      grantor: grantorName,
      grantee: granteeName,
      tenureSpan: granteeSpan,
      clerkUrl,
    };
    decodedDeeds.push(deedObj);
    const conveyanceTitle =
      grantorName && granteeName
        ? `${typeLabel}: ${grantorName} -> ${granteeName}`
        : granteeName
        ? `${typeLabel} to ${granteeName}`
        : grantorName
        ? `${typeLabel} from ${grantorName}`
        : typeLabel;
    events.push({
      kind: "deed",
      category: "deed",
      year: parseInt(dt.slice(0, 4), 10) || 2000,
      dateLabel: dt,
      sortKey: dt.length === 4 ? `${dt}-01-01` : dt,
      title: conveyanceTitle,
      subtitle: clerkDisplay
        ? `${normInst?.kind === "vol_page" ? "Harris County Deed " : "Harris County Clerk File #"}${clerkDisplay}${
            granteeSpan ? ` · HCAD Roll (${granteeSpan})` : ""
          }${deedId ? ` · HCAD Deed ID ${deedId}` : ""}`
        : deedId
        ? `HCAD Deed Transfer ID ${deedId}`
        : "Recorded Harris County Real Property Conveyance",
      citation: clerkDisplay ? `RP Clerk #${clerkDisplay}` : "",
      badge: code === "S" ? "Plat / Replat" : "Deed Transfer",
      clerkFileNum: clerkNum,
      grantor: grantorName,
      grantee: granteeName,
      url: clerkUrl,
    });
  }

  for (const ml of effMlList) {
    const mlDt = ml.date || String(yrBuilt || 1990);
    const mlYear = parseInt(mlDt.slice(0, 4), 10) || yrBuilt || 1990;
    const clerkNum = ml.instrument.copyValue;
    const clerkDisplay = ml.instrument.displayValue;
    const amtSuffix = ml.amount ? ` ($${ml.amount})` : "";
    events.push({
      kind: "mechanics_lien",
      category: "construction",
      year: mlYear,
      dateLabel: mlDt,
      sortKey: mlDt.length === 4 ? `${mlDt}-05-01` : mlDt,
      title: `Recorded Mechanic's Lien / Builder Contract: ${ml.contractor}${amtSuffix}`,
      subtitle: `${
        ml.instrument.kind === "vol_page" ? "Harris County Deed " : "Harris County Clerk File #"
      }${clerkDisplay}${ml.ownerName ? ` · Owner: ${ml.ownerName}` : ""}`,
      citation: `RP Clerk #${clerkDisplay} (M/L)`,
      badge: "Mechanic's Lien (M/L)",
      clerkFileNum: clerkNum,
      contractor: ml.contractor,
      url: clerkNum ? buildHarrisCountyClerkRpUrl(clerkNum) : null,
    });
  }

  // Emit `owner_tenure` provenance nodes for un-deeded historical HCAD roll tenures and pre-2005 acquisitions (`DF-6`, `UT-7`).
  ohTenures.forEach((t, idx) => {
    if (consumedTenureIdx.has(idx)) return;
    let sortKey = `${t.startYear}-01-01`;
    let dateLabel = t.spanLabel;
    let nodeYear = t.startYear;
    if (t.acqDate === "<=1988") {
      // Map `"<=1988"` to `1988-01-02` so ASCII `'<'` (`0x3c`) never sorts ahead of `'1'` (`0x31`, e.g. 1915/1928) (`DF-6`).
      sortKey = "1988-01-02";
      dateLabel = "<=1988";
      nodeYear = 1988;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(t.acqDate)) {
      sortKey = t.acqDate;
      dateLabel = t.acqDate;
      nodeYear = parseInt(t.acqDate.slice(0, 4), 10) || t.startYear;
    } else if (/^\d{4}$/.test(t.acqDate)) {
      sortKey = `${t.acqDate}-01-01`;
      dateLabel = `${t.acqDate} (${t.spanLabel})`;
      nodeYear = parseInt(t.acqDate, 10) || t.startYear;
    }
    const subtitle = t.isPreMainframe
      ? `Continuous HCAD roll tenure (${t.spanLabel}) recorded at or before HCAD's January 2, 1988 digitization of 1983 Tax Assessor-Collector microfilm rolls (1983-1985 rolls at Harris County Archives)`
      : t.acqDate
      ? `HCAD certified appraisal roll tenure (${t.spanLabel}) · Recorded acquisition ${t.acqDate}`
      : `Recorded on ${t.spanLabel} Harris County certified appraisal rolls`;
    events.push({
      kind: "owner_tenure",
      category: "deed",
      year: nodeYear,
      dateLabel,
      sortKey,
      title: `HCAD Roll Owner (${t.spanLabel}): ${t.ownerName}`,
      subtitle,
      citation: t.deed ? `RP Clerk #${t.deed.displayValue}` : `HCAD Certified Roll (${t.spanLabel})`,
      badge: "HCAD Roll Tenure",
      ownerName: t.ownerName,
      tenureSpan: t.spanLabel,
      url: t.deed ? buildHarrisCountyClerkRpUrl(t.deed.copyValue) : null,
    });
  });

  const effPermits =
    Array.isArray(permits) && permits.length > 0
      ? permits
      : Array.isArray(shard.p)
      ? shard.p
      : [];

  if (Array.isArray(effPermits)) {
    for (const pRow of effPermits) {
      let dt = "";
      let pType = "";
      let desc = "";
      let val = 0;
      let explicitStage = "";
      let explicitBadge = "";
      if (Array.isArray(pRow)) {
        dt = String(pRow[0] || "").trim();
        pType = String(pRow[1] || "").trim();
        desc = String(pRow[2] || "").trim();
        val = Number(pRow[3]) || 0;
      } else if (pRow && typeof pRow === "object") {
        dt = String(pRow.dt || pRow.date || pRow.permit_date || "").trim();
        pType = String(
          pRow.tp || pRow.type || pRow.permit_type_label || pRow.permit_type || ""
        ).trim();
        desc = String(
          pRow.d || pRow.desc || pRow.description || pRow.use_desc || pRow.permit_desc || ""
        ).trim();
        val = Number(pRow.val ?? pRow.value ?? pRow.declared_value) || 0;
        explicitStage = String(pRow.demo_stage || "").trim();
        explicitBadge = String(pRow.demo_stage_badge || "").trim();
      }
      if (!dt && !pType && !desc) continue;
      const u = `${pType} ${desc} ${explicitBadge}`.toUpperCase();
      const ptUpper = pType.toUpperCase();
      const isExplicitStage2 =
        explicitStage === "stage_2_demolition" ||
        explicitStage === "building_demo_2_of_2" ||
        u.includes("2 OF 2") ||
        (ptUpper.includes("BUILDING") && ptUpper.includes("DEMO") && !u.includes("1 OF 2"));
      const isSewerDisc =
        !isExplicitStage2 &&
        (explicitStage === "stage_1_sewer_plumbing" ||
          explicitStage === "sewer_disconnect_1_of_2" ||
          u.includes("1 OF 2") ||
          u.includes("SEWER DISC") ||
          u.includes("SEWER DISCONNECT") ||
          u.includes("SW DISC") ||
          (u.includes("PLUMB") && (u.includes("DEMO") || u.includes("DISC"))));
      const isDemo =
        !isSewerDisc &&
        (isExplicitStage2 ||
          u.includes("DEMO") ||
          u.includes("TEARDOWN") ||
          u.includes("RAZING"));
      const badge =
        explicitBadge ||
        (isDemo
          ? "Building Demo Permit (2 of 2)"
          : isSewerDisc
          ? "Sewer Disconnect (1 of 2)"
          : "COH Permit");
      events.push({
        kind: isDemo ? "demo_permit" : isSewerDisc ? "sewer_disc_permit" : "permit",
        category: isDemo ? "demolition" : "permit",
        year: parseInt(String(dt).slice(0, 4), 10) || 2020,
        dateLabel: dt || "Recorded",
        sortKey: dt || "2020-01-01",
        title: `${pType || "COH Permit"}${desc ? `: ${desc}` : ""}`,
        subtitle:
          val > 0
            ? `Declared Valuation: $${val.toLocaleString()}`
            : isSewerDisc
            ? "Stage 1 Plumbing Sewer Disconnect Prerequisite (Not Final Building Demolition)"
            : isDemo
            ? "Stage 2 Structural Building Demolition Permit"
            : "City of Houston Permit Record",
        citation: "",
        badge,
        url: null,
      });
    }
  }

  const rawFlip = isConfidentialTimeline ? null : flipDays ?? shard.flip ?? props.flip_days ?? null;
  const cleanFlip =
    rawFlip !== null && rawFlip !== undefined && rawFlip !== "" && Number.isFinite(Number(rawFlip))
      ? Number(rawFlip)
      : null;

  if (cleanFlip !== null && cleanFlip >= 0 && cleanFlip <= 730) {
    const latestDeedSort = decodedDeeds[0]?.date || "2020-01-02";
    events.push({
      kind: "rapid_flip",
      category: "demolition",
      year: parseInt(String(latestDeedSort).slice(0, 4), 10) || 2020,
      dateLabel: `${cleanFlip} days`,
      sortKey: `${latestDeedSort}_flip`,
      title: `Pre-Demolition Flip Velocity: ${cleanFlip} Days`,
      subtitle: `Property deed transferred ${cleanFlip} days prior to main-structure demolition permit filing.`,
      citation: "HCAD Deed History x COH Demolition Permit Cross-Check",
      badge: `Flip Alert (${cleanFlip} days)`,
      url: null,
    });
  }

  events.sort((a, b) => String(a.sortKey).localeCompare(String(b.sortKey)));

  return {
    events,
    deeds: decodedDeeds,
    ownerTenures: ohTenures,
    directoryOccupants: decodedOccupants,
    flipDays: cleanFlip,
    isRapidTeardownFlip: cleanFlip !== null && cleanFlip >= 0 && cleanFlip <= 730,
  };
}

