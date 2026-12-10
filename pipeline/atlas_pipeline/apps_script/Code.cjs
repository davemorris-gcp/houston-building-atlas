var DQUOTE_ = String.fromCharCode(34);
var SQUOTE_ = String.fromCharCode(39);
// Apps Script Version 14: Staff suggestion dismissal, readable Area Name resolution, fail-closed roles, and human-friendly Sheet UX formatter.
var APPS_SCRIPT_VERSION_ = '14';
var SAFE_SHEET_CELL_CHAR_LIMIT_ = 48000;
var MAX_SHEET_CELL_CHAR_LIMIT_ = 48500;

var TABLE_REGISTRY_ = {
  Areas: {
    workbook: 'Monitoring_Core',
    sheetName: 'Areas',
    primaryKey: 'area_id',
    headers: [
      'area_id', 'name', 'area_type', 'priority_status', 'age_rule_cutoff_year',
      'dev_period_start', 'dev_period_end', 'dev_period_confidence',
      'assigned_screeners', 'local_partners', 'notes', 'updated_at'
    ]
  },
  Parcels: {
    workbook: 'Monitoring_Core',
    sheetName: 'Parcels',
    primaryKey: 'parcel_id',
    headers: [
      'parcel_id', 'hcad_num', 'campus_group_id', 'related_hcads', 'primary_address',
      'perimeter_addresses', 'building_name', 'year_built', 'hcad_year_built',
      'subdivision_name', 'area_ids', 'owner_of_record', 'land_use_class',
      'review_status', 'recommended_significance', 'significance_level',
      'significance_basis', 'contributing_status', 'contributing_override',
      'integrity', 'protection_level', 'designation_summary', 'threat_stage',
      'signal_flags', 'advocacy_status', 'outcome', 'attention_level',
      'attention_override', 'watch_property_id', 'added_at', 'updated_by', 'updated_at',
      'recommended_outcome', 'threat_categories', 'no_historic_impact',
      'building_summary', 'designation_note', 'waiting_state_json'
    ]
  },
  Decisions: {
    workbook: 'Monitoring_Core',
    sheetName: 'Decisions',
    primaryKey: 'decision_id',
    headers: [
      'decision_id', 'parcel_id', 'hcad_num', 'latest_app_no', 'latest_cycle_key',
      'actor_role', 'review_status', 'recommended_significance', 'significance_level',
      'significance_basis', 'contributing_override', 'integrity', 'standing_status',
      'advocacy_status', 'outcome', 'attention_override', 'screening_notes',
      'story_check_json', 'atlas_writeback_summary', 'decided_by', 'decided_at', 'history_json',
      'recommended_outcome', 'threat_categories', 'no_historic_impact',
      'building_summary', 'designation_note', 'waiting_state_json'
    ]
  },
  Events: {
    workbook: 'Monitoring_Core',
    sheetName: 'Events',
    primaryKey: 'event_id',
    headers: [
      'event_id', 'parcel_id', 'hcad_num', 'threat_stage', 'source_agency',
      'event_kind', 'filing_date', 'detected_at', 'is_historical_baseline',
      'headline', 'summary', 'party_names', 'mismatch_flag', 'source_url', 'raw_ref_id'
    ]
  },
  Watchlist_Dossiers: {
    workbook: 'Monitoring_Core',
    sheetName: 'Watchlist_Dossiers',
    primaryKey: 'watch_property_id',
    headers: [
      'watch_property_id', 'parcel_id', 'hcad_num', 'primary_address', 'property_name',
      'attention_level', 'advocacy_status', 'outcome', 'dossier_json', 'updated_by', 'updated_at'
    ]
  },
  _Monitoring_Roles: {
    workbook: 'Monitoring_Core',
    sheetName: '_Monitoring_Roles',
    primaryKey: 'email',
    hidden: false,
    headers: ['email', 'role', 'assigned_areas', 'display_label', 'active', 'updated_at']
  },
  Staff_Parcel_Strategy: {
    workbook: 'Atlas_Monitoring_Staff_Only',
    sheetName: 'Staff_Parcel_Strategy',
    primaryKey: 'parcel_id',
    headers: [
      'parcel_id', 'hcad_num', 'strategy_notes', 'contact_notes',
      'owner_relationship_notes', 'decision_matrix_json', 'updated_by', 'updated_at'
    ]
  },
  Watched_People_And_Firms: {
    workbook: 'Atlas_Monitoring_Staff_Only',
    sheetName: 'Watched_People_And_Firms',
    primaryKey: 'entity_id',
    headers: [
      'entity_id', 'entity_name', 'normalized_key', 'entity_role',
      'pattern_notes', 'linked_parcel_ids', 'active', 'updated_by', 'updated_at'
    ]
  }
};

var PIPELINE_MACHINE_PARCEL_COLS_ = {
  perimeter_addresses: true, owner_of_record: true, land_use_class: true,
  protection_level: true, designation_summary: true, threat_stage: true,
  signal_flags: true, contributing_status: true, attention_level: true, updated_at: true
};

var SCREENER_WRITABLE_DECISION_COLS_ = {
  review_status: true, recommended_significance: true, recommended_outcome: true,
  significance_basis: true, integrity: true, standing_status: true,
  threat_categories: true, no_historic_impact: true, building_summary: true,
  screening_notes: true, story_check_json: true, waiting_state_json: true,
  latest_app_no: true, latest_cycle_key: true
};

var STAFF_ONLY_DECISION_COLS_ = {
  significance_level: true, contributing_override: true, advocacy_status: true,
  outcome: true, attention_override: true, atlas_writeback_summary: true,
  designation_note: true
};

var SCREENER_WRITABLE_PARCEL_META_COLS_ = {
  hcad_num: true, related_hcads: true, primary_address: true,
  building_name: true, year_built: true, hcad_year_built: true, subdivision_name: true
};

var BUILDING_SUMMARY_MAX_CHARS_ = 4000;
var DESIGNATION_NOTE_MAX_CHARS_ = 2000;

var STAFF_ONLY_PARCEL_META_COLS_ = {
  campus_group_id: true, perimeter_addresses: true, owner_of_record: true,
  land_use_class: true, protection_level: true, designation_summary: true,
  threat_stage: true, signal_flags: true, watch_property_id: true
};

var SCREENER_ALLOWED_ROUTING_PATCH_KEYS_ = {
  parcel_id: true, replace_parcel_id: true, area_ids: true, replace_area_ids: true,
  super_neighborhood: true, neighborhood: true, next_hearing_date_cst: true
};

var RECOMMENDED_OUTCOMES_ = {
  '': true, act: true, watch: true, record: true,
  closed_not_relevant: true, closed_lost: true
};

var VALID_THREAT_CATEGORY_KEYS_ = {
  building_threatened: true, lot_split: true, context_impact: true, variance_dpv: true
};

var THREAT_CATEGORY_LEGACY_ALIASES_ = {
  'significant building threatened': 'building_threatened',
  'building threatened': 'building_threatened',
  'lot split / subdividing historic lot': 'lot_split',
  'lot split': 'lot_split',
  'neighborhood / district context impact': 'context_impact',
  'context impact': 'context_impact',
  'institutional / cultural site': 'context_impact',
  'setback / walkable realm variance': 'variance_dpv',
  'variance / dpv': 'variance_dpv'
};

var STAFF_ONLY_WATCHLIST_FIELD_SPECS_ = [
  { keys: ['parcelId', 'parcel_id'], rowCol: 'parcel_id', type: 'string' },
  { keys: ['campusGroupId', 'campus_group_id'], rowCol: '', type: 'string' },
  { keys: ['significanceLevel', 'significance_level'], rowCol: '', type: 'string' },
  { keys: ['advocacyStatus', 'advocacy_status'], rowCol: 'advocacy_status', type: 'string' },
  { keys: ['outcome'], rowCol: 'outcome', type: 'string' },
  { keys: ['attentionOverride', 'attention_override'], rowCol: '', type: 'string' },
  { keys: ['attentionLevel', 'attention_level'], rowCol: 'attention_level', type: 'string' },
  { keys: ['contributingOverride', 'contributing_override'], rowCol: '', type: 'string' },
  { keys: ['graduateToLost'], rowCol: '', type: 'boolean' },
  { keys: ['tier'], rowCol: '', type: 'string' },
  { keys: ['tierConfirmed'], rowCol: '', type: 'boolean' },
  { keys: ['trackerStatus'], rowCol: '', type: 'string' },
  { keys: ['archivedAt'], rowCol: '', type: 'string' },
  { keys: ['removedFromWatchlist'], rowCol: '', type: 'boolean' },
  { keys: ['removalReason'], rowCol: '', type: 'string' }
];

var TERMINAL_OUTCOMES_ = {
  lost: true, lost_before_review: true, not_relevant: true,
  saved: true, moved: true, no_longer_threatened: true
};

var WATCHLIST_TOMBSTONE_STATUSES_ = {
  'Removed from Watchlist': true,
  'Removed (Tier 3)': true,
  'Removed (Tier 4)': true
};

var PRIORITY_AREA_SEEDS_ = [
  { area_id: 'area:priority:sunnyside', name: 'Sunnyside', area_type: 'neighborhood', priority_status: 'priority', age_rule_cutoff_year: 1976 },
  { area_id: 'area:priority:acres_homes', name: 'Acres Homes', aliases: ['Acres Home'], area_type: 'neighborhood', priority_status: 'priority', age_rule_cutoff_year: 1976 },
  { area_id: 'area:priority:fifth_ward', name: 'Fifth Ward', area_type: 'neighborhood', priority_status: 'priority', age_rule_cutoff_year: 1976 },
  { area_id: 'area:priority:independence_heights', name: 'Independence Heights', area_type: 'neighborhood', priority_status: 'priority', age_rule_cutoff_year: 1976 },
  { area_id: 'area:priority:third_ward', name: 'Third Ward', area_type: 'neighborhood', priority_status: 'priority', age_rule_cutoff_year: 1976 }
];

var ALLOWED_PREF_KEYS_ = {
  actStream: true, actGroupBy: true, lastMode: true, cycleViewMode: true,
  reviewerName: true, inspectorWide: true, ecosystemTheme: true, actRange: true,
  hideStaffNotes: true
};

function sanitizeDashesServer_(val) {
  return String(val === null || val === undefined ? '' : val)
    .replace(/ \u2014 /g, ' - ')
    .replace(/\u2014/g, '-')
    .replace(/ \u2013 /g, ' - ')
    .replace(/\u2013/g, '-');
}

function parseMonitoringBoolServer_(val) {
  return val === true || String(val === null || val === undefined ? '' : val).trim().toLowerCase() === 'true';
}

function hasExplicitMonitoringBoolServer_(val) {
  if (val === true || val === false) return true;
  var low = String(val === null || val === undefined ? '' : val).trim().toLowerCase();
  return low === 'true' || low === 'false';
}

function sanitizeSheetFormulaPrefix_(val, preserveNewlines) {
  var s = sanitizeDashesServer_(val)
    .replace(/\r\n?/g, '\n');
  s = preserveNewlines
    ? s.replace(/\t+/g, ' ').trim()
    : s.replace(/[\n\t]+/g, ' ').trim();
  if (s && /^[=+\-@']/.test(s)) return SQUOTE_ + s.replace(/^'+/, '');
  return s;
}

function stripLeadingSheetTick_(val) {
  var s = String(val === null || val === undefined ? '' : val);
  return s.charAt(0) === SQUOTE_ ? s.slice(1) : s;
}

function normalizeHcadKeyServer_(rawVal) {
  var clean = stripLeadingSheetTick_(rawVal || '').trim();
  if (!clean) return '';
  var parts = clean.split('#');
  if (/^\d{10,12}$/.test(parts[0])) {
    while (parts[0].length < 13) parts[0] = '0' + parts[0];
  }
  return parts.length > 1 ? (parts[0] + '#' + parts.slice(1).join('#')) : parts[0];
}

function slugifyTokenServer_(rawVal, fallback) {
  var slug = sanitizeDashesServer_(rawVal)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return slug || fallback || 'UNKNOWN';
}

function canonicalizeCampusIdServer_(rawVal) {
  var cleaned = stripLeadingSheetTick_(rawVal || '').trim().replace(/^campus:/i, '').trim();
  return 'CAMPUS:' + slugifyTokenServer_(cleaned, 'UNKNOWN');
}

function normalizeParcelIdServer_(rawParcelId, rawCampusGroupId) {
  var camp = stripLeadingSheetTick_(rawCampusGroupId || '').trim();
  if (camp) {
    return canonicalizeCampusIdServer_(camp);
  }
  var rawStr = stripLeadingSheetTick_(rawParcelId || '').trim();
  if (rawStr && /^campus:/i.test(rawStr)) {
    return canonicalizeCampusIdServer_(rawStr);
  }
  if (rawStr && /^unparceled:/i.test(rawStr)) {
    return 'UNPARCELED:' + rawStr.slice(11).trim();
  }
  return normalizeHcadKeyServer_(rawStr);
}

function constantTimeEquals_(a, b) {
  var sa = String(a || '');
  var sb = String(b || '');
  if (!sa || !sb || sa.length !== sb.length) return false;
  var diff = 0;
  for (var i = 0; i < sa.length; i++) {
    diff |= (sa.charCodeAt(i) ^ sb.charCodeAt(i));
  }
  return diff === 0;
}

function findTaggedJsonSpansServer_(text, prefix, caseInsensitive) {
  var s = String(text || '');
  var needle = caseInsensitive ? String(prefix || '').toUpperCase() : String(prefix || '');
  var hay = caseInsensitive ? s.toUpperCase() : s;
  if (!s || !needle || hay.indexOf(needle) === -1) return [];
  var spans = [];
  var pos = 0;
  while (pos < s.length) {
    var idx = hay.indexOf(needle, pos);
    if (idx < 0) break;
    var cur = idx + needle.length;
    while (cur < s.length && /\s/.test(s.charAt(cur))) cur++;
    var openCh = s.charAt(cur);
    if (openCh !== '{' && openCh !== '[') {
      pos = idx + needle.length;
      continue;
    }
    var stack = [openCh];
    var inStr = false;
    var esc = false;
    var endJson = -1;
    for (var i = cur + 1; i < s.length; i++) {
      var ch = s.charAt(i);
      if (inStr) {
        if (esc) { esc = false; }
        else if (ch === '\\') { esc = true; }
        else if (ch === DQUOTE_) { inStr = false; }
        continue;
      }
      if (ch === DQUOTE_) { inStr = true; }
      else if (ch === '{' || ch === '[') { stack.push(ch); }
      else if (ch === '}' || ch === ']') {
        var top = stack[stack.length - 1];
        if ((ch === '}' && top === '{') || (ch === ']' && top === '[')) {
          stack.pop();
          if (!stack.length) {
            endJson = i + 1;
            break;
          }
        } else {
          break;
        }
      }
    }
    if (endJson < 0) {
      pos = idx + needle.length;
      continue;
    }
    var closeIdx = endJson;
    while (closeIdx < s.length && /\s/.test(s.charAt(closeIdx))) closeIdx++;
    if (s.charAt(closeIdx) !== ']') {
      pos = idx + needle.length;
      continue;
    }
    try {
      spans.push({ start: idx, end: closeIdx + 1, value: JSON.parse(s.slice(cur, endJson)) });
      pos = closeIdx + 1;
    } catch (_e) {
      pos = idx + needle.length;
    }
  }
  return spans;
}

function extractBalancedTagJson_(text, prefix) {
  var spans = findTaggedJsonSpansServer_(text, prefix, false);
  return spans.length ? spans[spans.length - 1].value : null;
}

function stripTaggedJsonSpanServer_(text, prefix) {
  var s = String(text || '');
  var spans = findTaggedJsonSpansServer_(s, prefix, true);
  if (!spans.length) return sanitizeDashesServer_(s).trim();
  var parts = [];
  var last = 0;
  for (var i = 0; i < spans.length; i++) {
    parts.push(s.slice(last, spans[i].start));
    last = spans[i].end;
  }
  parts.push(s.slice(last));
  return sanitizeDashesServer_(parts.join(''))
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s*\|\s*$/, '')
    .replace(/^\s*\|\s*/, '')
    .replace(/\s*\|\s*\|\s*/g, ' | ')
    .trim();
}

function defaultHostEnv_() {
  return {
    spreadsheetApp: typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp : null,
    driveApp: (typeof globalThis !== 'undefined' && globalThis['Drive' + 'App']) ? globalThis['Drive' + 'App'] : null,
    cacheService: typeof CacheService !== 'undefined' ? CacheService : null,
    propertiesService: typeof PropertiesService !== 'undefined' ? PropertiesService : null,
    lockService: typeof LockService !== 'undefined' ? LockService : null,
    urlFetchApp: typeof UrlFetchApp !== 'undefined' ? UrlFetchApp : null,
    contentService: typeof ContentService !== 'undefined' ? ContentService : null,
    nowMs: function() { return new Date().getTime(); }
  };
}

function nextMonotonicIsoServer_(env, prevIso) {
  var nowMs = (env && typeof env.nowMs === 'function') ? env.nowMs() : new Date().getTime();
  var prevMs = prevIso ? Date.parse(String(prevIso).trim()) : NaN;
  var nextMs = (isFinite(prevMs) && prevMs >= nowMs) ? (prevMs + 1) : nowMs;
  return new Date(nextMs).toISOString();
}

function getScriptCacheSafe_(env) {
  var cs = env && env.cacheService;
  if (cs && typeof cs.getScriptCache === 'function') {
    try { return cs.getScriptCache(); } catch (_e) { return null; }
  }
  return null;
}

function getScriptPropsSafe_(env) {
  var ps = env && env.propertiesService;
  if (ps && typeof ps.getScriptProperties === 'function') {
    try { return ps.getScriptProperties(); } catch (_e) { return null; }
  }
  return null;
}

function getPropString_(env, key) {
  var p = getScriptPropsSafe_(env);
  if (!p || !key) return '';
  try { return String(p.getProperty(key) || '').trim(); } catch (_e) { return ''; }
}

function invalidateCacheKey_(env, key) {
  var c = getScriptCacheSafe_(env);
  if (c && key) {
    try { c.remove(key); } catch (_e) {}
  }
}

function createTextResponse_(env, text, mimeKind) {
  var cs = env && env.contentService;
  var mime = (cs && cs.MimeType && cs.MimeType[mimeKind]) ? cs.MimeType[mimeKind] : (mimeKind === 'CSV' ? 'text/csv' : 'application/json');
  if (cs && typeof cs.createTextOutput === 'function') {
    return cs.createTextOutput(String(text || '')).setMimeType(mime);
  }
  return {
    getMimeType: function() { return mime; },
    getContent: function() { return String(text || ''); }
  };
}

function createJsonResponse_(env, obj) {
  return createTextResponse_(env, JSON.stringify(obj), 'JSON');
}

function sheetToCsvText_(sheet) {
  var values = (sheet && typeof sheet.getDataRange === 'function') ? sheet.getDataRange().getValues() : [];
  var dqRe = new RegExp(DQUOTE_, 'g');
  return values.map(function(row) {
    return row.map(function(cell) {
      var s = String(cell === null || cell === undefined ? '' : cell);
      return (s.indexOf(',') !== -1 || s.indexOf(DQUOTE_) !== -1 || s.indexOf('\n') !== -1) ? DQUOTE_ + s.replace(dqRe, DQUOTE_ + DQUOTE_) + DQUOTE_ : s;
    }).join(',');
  }).join('\n');
}

/* ---------- Declarative Header-Keyed Table Engine ---------- */

function ensureTableSheet_(ss, spec) {
  if (!ss || !spec) return null;
  var sheet = ss.getSheetByName(spec.sheetName);
  if (!sheet && typeof ss.insertSheet === 'function') {
    sheet = ss.insertSheet(spec.sheetName);
    sheet.getRange(1, 1, 1, spec.headers.length).setValues([spec.headers.slice()]);
    if (spec.hidden && typeof sheet.hideSheet === 'function') {
      sheet.hideSheet();
    }
  }
  if (!sheet) return null;
  var vals = (typeof sheet.getDataRange === 'function') ? sheet.getDataRange().getValues() : [];
  if (!vals.length || String(vals[0][0] || '').trim() === '') {
    sheet.getRange(1, 1, 1, spec.headers.length).setValues([spec.headers.slice()]);
  } else {
    var existingHdr = vals[0].map(function(h) { return String(h || '').trim(); });
    var added = false;
    for (var i = 0; i < spec.headers.length; i++) {
      if (existingHdr.indexOf(spec.headers[i]) === -1) {
        existingHdr.push(spec.headers[i]);
        added = true;
      }
    }
    if (added) {
      sheet.getRange(1, 1, 1, existingHdr.length).setValues([existingHdr]);
    }
  }
  return sheet;
}

function readTableObjects_(ss, spec) {
  if (!ss || !spec) return [];
  var sheet = ss.getSheetByName(spec.sheetName);
  if (!sheet || typeof sheet.getDataRange !== 'function') return [];
  var vals = sheet.getDataRange().getValues();
  if (!vals || vals.length < 2) return [];
  var hdr = vals[0].map(function(h) { return String(h || '').trim(); });
  var pkIdx = hdr.indexOf(spec.primaryKey);
  if (pkIdx === -1) return [];
  var out = [];
  for (var r = 1; r < vals.length; r++) {
    var row = vals[r];
    var pkVal = stripLeadingSheetTick_(row[pkIdx]).trim();
    if (!pkVal) continue;
    var obj = {};
    for (var c = 0; c < hdr.length; c++) {
      var colName = hdr[c];
      if (!colName) continue;
      obj[colName] = stripLeadingSheetTick_(row[c]);
    }
    out.push(obj);
  }
  return out;
}

var CHECKBOX_BOOLEAN_HEADERS_ = {
  active: true
};

function parseSheetBooleanCell_(rawVal) {
  if (typeof rawVal === 'boolean') return rawVal;
  if (rawVal === null || rawVal === undefined) return null;
  var lowBool = String(rawVal).trim().toLowerCase();
  if (lowBool === 'true' || lowBool === '1' || lowBool === 'yes') return true;
  if (lowBool === 'false' || lowBool === '0' || lowBool === 'no') return false;
  return null;
}

function formatCellForHeader_(colName, rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === '') return '';
  if (CHECKBOX_BOOLEAN_HEADERS_[colName]) {
    var parsedCheckbox = parseSheetBooleanCell_(rawVal);
    if (parsedCheckbox !== null) return parsedCheckbox;
  }
  if (typeof rawVal === 'boolean') return rawVal ? 'true' : 'false';
  if (typeof rawVal === 'number') return isFinite(rawVal) ? rawVal : '';
  var s = sanitizeDashesServer_(rawVal);
  if (colName === 'hcad_num' || (colName === 'parcel_id' && /^\d{10,13}$/.test(s.trim()))) {
    var padded = normalizeHcadKeyServer_(s);
    return /^\d{13}$/.test(padded) ? (SQUOTE_ + padded) : sanitizeSheetFormulaPrefix_(padded);
  }
  var multilineCol = colName === 'screening_notes' || colName === 'building_summary' ||
    colName === 'strategy_notes' || colName === 'owner_relationship_notes' || colName === 'notes';
  var clean = sanitizeSheetFormulaPrefix_(s, multilineCol);
  if (clean.length > MAX_SHEET_CELL_CHAR_LIMIT_) {
    clean = clean.slice(0, MAX_SHEET_CELL_CHAR_LIMIT_);
  }
  return clean;
}

function upsertTableObjectsBatch_(ss, spec, records, opts) {
  if (!ss || !spec || !Array.isArray(records) || !records.length) {
    return { inserted: 0, updated: 0 };
  }
  var replacePkByPk = (opts && opts.replacePkByPk) ? opts.replacePkByPk : {};
  var sheet = ensureTableSheet_(ss, spec);
  if (!sheet) return { inserted: 0, updated: 0 };
  var vals = sheet.getDataRange().getValues();
  var hdr = vals.length ? vals[0].map(function(h) { return String(h || '').trim(); }) : spec.headers.slice();
  var pkIdx = hdr.indexOf(spec.primaryKey);
  if (pkIdx === -1) return { inserted: 0, updated: 0 };
  var campIdx = spec.sheetName === 'Parcels' ? hdr.indexOf('campus_group_id') : -1;

  var normPkFn = function(val, campVal) {
    var base = stripLeadingSheetTick_(val).trim();
    if (spec.primaryKey === 'parcel_id') return normalizeParcelIdServer_(base, campVal || '');
    if (spec.primaryKey === 'hcad_num') return normalizeHcadKeyServer_(base);
    return base;
  };

  var rowByPk = {};
  var grid = [];
  for (var r = 0; r < vals.length; r++) {
    var copyRow = [];
    for (var c = 0; c < hdr.length; c++) {
      copyRow.push(r === 0 ? hdr[c] : (vals[r][c] !== undefined ? vals[r][c] : ''));
    }
    grid.push(copyRow);
    if (r > 0) {
      var exPk = normPkFn(copyRow[pkIdx], campIdx !== -1 ? copyRow[campIdx] : '');
      if (exPk) rowByPk[exPk] = r;
      if (campIdx !== -1) {
        var rawExPk = normPkFn(copyRow[pkIdx], '');
        if (rawExPk && rowByPk[rawExPk] === undefined) rowByPk[rawExPk] = r;
      }
    }
  }
  if (!grid.length) {
    grid.push(hdr.slice());
  }

  var inserted = 0;
  var updated = 0;
  for (var i = 0; i < records.length; i++) {
    var rec = records[i];
    if (!rec || typeof rec !== 'object') continue;
    var pk = normPkFn(rec[spec.primaryKey], campIdx !== -1 ? rec.campus_group_id : '');
    if (!pk) continue;
    var rawReplacePk = replacePkByPk[pk] || '';
    var fallbackPk = (rawReplacePk && rowByPk[pk] === undefined) ? normPkFn(rawReplacePk, '') : '';
    var existingRowIdx = rowByPk[pk] !== undefined ? rowByPk[pk] : (fallbackPk ? rowByPk[fallbackPk] : undefined);
    if (existingRowIdx !== undefined) {
      var target = grid[existingRowIdx];
      for (var hc = 0; hc < hdr.length; hc++) {
        var col = hdr[hc];
        if (Object.prototype.hasOwnProperty.call(rec, col) && rec[col] !== undefined) {
          target[hc] = formatCellForHeader_(col, rec[col]);
        }
      }
      rowByPk[pk] = existingRowIdx;
      updated++;
    } else {
      var newRow = [];
      for (var nc = 0; nc < hdr.length; nc++) {
        var nCol = hdr[nc];
        newRow.push(formatCellForHeader_(nCol, rec[nCol]));
      }
      rowByPk[pk] = grid.length;
      grid.push(newRow);
      inserted++;
    }
  }

  sheet.getRange(1, 1, grid.length, hdr.length).setValues(grid);
  return { inserted: inserted, updated: updated };
}

/* ---------- Roaming User State CRDT ---------- */

function toSafeEpochMs_(val, fallbackVal) {
  if (typeof val === 'number' && isFinite(val) && val > 0) return Math.floor(val);
  var s = String(val || '').trim();
  if (!s) return fallbackVal;
  var ms = Date.parse(s);
  return isFinite(ms) && ms > 0 ? Math.floor(ms) : fallbackVal;
}

function readFlagRankServer_(r) {
  if (r === 0) return 0;
  if (r === 1) return 1;
  return 2;
}

function sanitizePlainPrefVal_(val) {
  if (typeof val === 'string') return sanitizeDashesServer_(val).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 500);
  if (typeof val === 'boolean' || (typeof val === 'number' && isFinite(val))) return val;
  return '';
}

function normalizeRoamingUserObj_(raw, maxReadCap, maxAuditCap) {
  var readCap = maxReadCap || 300;
  var auditCap = maxAuditCap || 300;
  if (!raw || typeof raw !== 'object') {
    return { schemaVersion: 1, updatedAt: '', caughtUpAt: '', caughtUpUpdatedAt: 0, readLedger: {}, prefs: {}, auditDecisions: {} };
  }
  var cuRaw = String(raw.caughtUpAt || '').trim();
  var cuMs = Date.parse(cuRaw);
  var caughtUpAt = isFinite(cuMs) && cuMs > 0 ? new Date(cuMs).toISOString() : '';
  var caughtUpUpdatedAt = toSafeEpochMs_(raw.caughtUpUpdatedAt, isFinite(cuMs) && cuMs > 0 ? Math.floor(cuMs) : 0);

  var mergedRawLedger = {};
  if (raw.readLedger && typeof raw.readLedger === 'object') {
    for (var lk in raw.readLedger) {
      if (Object.prototype.hasOwnProperty.call(raw.readLedger, lk)) mergedRawLedger[lk] = raw.readLedger[lk];
    }
  }
  if (Array.isArray(raw.readEventIds)) {
    var legTs = isFinite(cuMs) && cuMs > 0 ? Math.floor(cuMs) : 1;
    for (var ri = 0; ri < raw.readEventIds.length; ri++) {
      var rid = String(raw.readEventIds[ri] || '').trim().slice(0, 180);
      if (rid && !mergedRawLedger[rid]) mergedRawLedger[rid] = { r: 1, t: legTs };
    }
  }
  if (Array.isArray(raw.unreadEventIds)) {
    var legUTs = (isFinite(cuMs) && cuMs > 0 ? Math.floor(cuMs) : 1) + 1;
    for (var ui = 0; ui < raw.unreadEventIds.length; ui++) {
      var uid = String(raw.unreadEventIds[ui] || '').trim().slice(0, 180);
      if (uid && !mergedRawLedger[uid]) mergedRawLedger[uid] = { r: 0, t: legUTs };
    }
  }

  var ledgerArr = [];
  for (var id in mergedRawLedger) {
    if (!Object.prototype.hasOwnProperty.call(mergedRawLedger, id)) continue;
    var cleanId = String(id || '').trim().slice(0, 180);
    var ent = mergedRawLedger[id];
    if (!cleanId || !ent || typeof ent !== 'object') continue;
    var rFlag = ent.r === -1 ? -1 : ((ent.r === 0 || ent.read === false) ? 0 : 1);
    var tMs = toSafeEpochMs_(ent.t !== undefined ? ent.t : ent.at, 1);
    ledgerArr.push([cleanId, { r: rFlag, t: tMs }]);
  }
  ledgerArr.sort(function(a, b) {
    if (b[1].t !== a[1].t) return b[1].t - a[1].t;
    var ra = readFlagRankServer_(a[1].r);
    var rb = readFlagRankServer_(b[1].r);
    if (ra !== rb) return ra - rb;
    return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0);
  });
  var readLedger = {};
  for (var li = 0; li < ledgerArr.length && li < readCap; li++) {
    readLedger[ledgerArr[li][0]] = ledgerArr[li][1];
  }

  var prefs = {};
  var rawPrefs = (raw.prefs && typeof raw.prefs === 'object') ? raw.prefs : {};
  for (var pk in rawPrefs) {
    if (!Object.prototype.hasOwnProperty.call(rawPrefs, pk) || !ALLOWED_PREF_KEYS_[pk]) continue;
    var pv = rawPrefs[pk];
    if (pv && typeof pv === 'object' && ('v' in pv)) {
      prefs[pk] = { v: sanitizePlainPrefVal_(pv.v), t: toSafeEpochMs_(pv.t, 1) };
    } else if (pv !== undefined && pv !== null) {
      prefs[pk] = { v: sanitizePlainPrefVal_(pv), t: 1 };
    }
  }

  var rawAud = (raw.auditDecisions && typeof raw.auditDecisions === 'object') ? raw.auditDecisions : {};
  var audArr = [];
  for (var ak in rawAud) {
    if (!Object.prototype.hasOwnProperty.call(rawAud, ak)) continue;
    var av = rawAud[ak];
    if (!av || typeof av !== 'object' || !av.status) continue;
    var aMs = toSafeEpochMs_(av.at !== undefined ? av.at : (av.updatedAt || av.updated_at || av.decidedAt), 1);
    var cleanAud = { status: String(av.status).slice(0, 40), at: aMs, updated_at: new Date(aMs).toISOString() };
    if (av.hcad_num) cleanAud.hcad_num = String(av.hcad_num).slice(0, 32);
    if (av.category) cleanAud.category = String(av.category).slice(0, 64);
    if (av.suggestedYear !== undefined && av.suggestedYear !== null && av.suggestedYear !== '') {
      var sYr = Number(av.suggestedYear);
      if (isFinite(sYr)) cleanAud.suggestedYear = Math.floor(sYr);
    }
    if (av.note) cleanAud.note = sanitizeDashesServer_(av.note).slice(0, 200);
    audArr.push([String(ak).slice(0, 120), cleanAud]);
  }
  audArr.sort(function(a, b) {
    if (b[1].at !== a[1].at) return b[1].at - a[1].at;
    return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0);
  });
  var auditDecisions = {};
  for (var ai = 0; ai < audArr.length && ai < auditCap; ai++) {
    auditDecisions[audArr[ai][0]] = audArr[ai][1];
  }

  var maxTs = caughtUpUpdatedAt;
  for (var rk in readLedger) { if (readLedger[rk].t > maxTs) maxTs = readLedger[rk].t; }
  for (var pfk in prefs) { if (prefs[pfk].t > maxTs) maxTs = prefs[pfk].t; }
  for (var adk in auditDecisions) { if (auditDecisions[adk].at > maxTs) maxTs = auditDecisions[adk].at; }
  var expMs = toSafeEpochMs_(raw.updatedAt, 0);
  if (expMs > maxTs) maxTs = expMs;

  return {
    schemaVersion: 1,
    updatedAt: maxTs > 0 ? new Date(maxTs).toISOString() : '',
    caughtUpAt: caughtUpAt,
    caughtUpUpdatedAt: caughtUpUpdatedAt,
    readLedger: readLedger,
    prefs: prefs,
    auditDecisions: auditDecisions
  };
}

function mergeUserRoamingStateServer_(stateA, stateB) {
  var a = normalizeRoamingUserObj_(stateA, 300, 300);
  var b = normalizeRoamingUserObj_(stateB, 300, 300);
  var cuAt = a.caughtUpAt;
  var cuUpd = a.caughtUpUpdatedAt;
  if (b.caughtUpUpdatedAt > a.caughtUpUpdatedAt) {
    cuAt = b.caughtUpAt;
    cuUpd = b.caughtUpUpdatedAt;
  } else if (b.caughtUpUpdatedAt === a.caughtUpUpdatedAt) {
    if (toSafeEpochMs_(b.caughtUpAt, -1) > toSafeEpochMs_(a.caughtUpAt, -1)) cuAt = b.caughtUpAt;
  }
  var mergedLedger = {};
  var k;
  for (k in a.readLedger) { if (Object.prototype.hasOwnProperty.call(a.readLedger, k)) mergedLedger[k] = a.readLedger[k]; }
  for (k in b.readLedger) {
    if (!Object.prototype.hasOwnProperty.call(b.readLedger, k)) continue;
    var ex = mergedLedger[k];
    var inc = b.readLedger[k];
    if (!ex || inc.t > ex.t) mergedLedger[k] = inc;
    else if (inc.t === ex.t) mergedLedger[k] = { r: readFlagRankServer_(inc.r) < readFlagRankServer_(ex.r) ? inc.r : ex.r, t: ex.t };
  }
  var mergedPrefs = {};
  for (k in a.prefs) { if (Object.prototype.hasOwnProperty.call(a.prefs, k)) mergedPrefs[k] = a.prefs[k]; }
  for (k in b.prefs) {
    if (!Object.prototype.hasOwnProperty.call(b.prefs, k)) continue;
    var exP = mergedPrefs[k];
    var incP = b.prefs[k];
    if (!exP || incP.t > exP.t) mergedPrefs[k] = incP;
    else if (incP.t === exP.t && ((typeof incP.v) + ':' + String(incP.v)) > ((typeof exP.v) + ':' + String(exP.v))) mergedPrefs[k] = incP;
  }
  var mergedAudit = {};
  for (k in a.auditDecisions) { if (Object.prototype.hasOwnProperty.call(a.auditDecisions, k)) mergedAudit[k] = a.auditDecisions[k]; }
  for (k in b.auditDecisions) {
    if (!Object.prototype.hasOwnProperty.call(b.auditDecisions, k)) continue;
    var exA = mergedAudit[k];
    var incA = b.auditDecisions[k];
    if (!exA || incA.at > exA.at) mergedAudit[k] = incA;
    else if (incA.at === exA.at && JSON.stringify(incA) > JSON.stringify(exA)) mergedAudit[k] = incA;
  }
  var maxUpd = Math.max(toSafeEpochMs_(a.updatedAt, 0), toSafeEpochMs_(b.updatedAt, 0), cuUpd);
  return normalizeRoamingUserObj_({
    schemaVersion: 1,
    updatedAt: maxUpd > 0 ? new Date(maxUpd).toISOString() : '',
    caughtUpAt: cuAt,
    caughtUpUpdatedAt: cuUpd,
    readLedger: mergedLedger,
    prefs: mergedPrefs,
    auditDecisions: mergedAudit
  }, 300, 300);
}

function readUserRoamingState_(env, ss, rawEmail) {
  var email = String(rawEmail || '').trim().toLowerCase();
  if (!email) return null;
  var cacheKey = 'USER_STATE_V1:' + email;
  var cache = getScriptCacheSafe_(env);
  if (cache) {
    try {
      var cachedStr = cache.get(cacheKey);
      if (cachedStr) return JSON.parse(cachedStr);
    } catch (_e) {}
  }
  var fromProps = null;
  var props = getScriptPropsSafe_(env);
  if (props) {
    try {
      var propStr = props.getProperty(cacheKey);
      if (propStr) fromProps = JSON.parse(propStr);
    } catch (_e2) {}
  }
  var fromSheet = null;
  if (ss && typeof ss.getSheetByName === 'function') {
    var uSheet = ss.getSheetByName('_Staff_User_State');
    if (uSheet && typeof uSheet.getDataRange === 'function') {
      var vals = uSheet.getDataRange().getValues();
      for (var i = 1; i < vals.length; i++) {
        if (stripLeadingSheetTick_(vals[i][0]).trim().toLowerCase() === email) {
          try { fromSheet = JSON.parse(stripLeadingSheetTick_(vals[i][2])); } catch (_e3) {}
          break;
        }
      }
    }
  }
  if (!fromProps && !fromSheet) return null;
  var combined = (fromProps && fromSheet) ? mergeUserRoamingStateServer_(fromProps, fromSheet) : normalizeRoamingUserObj_(fromSheet || fromProps, 300, 300);
  if (cache && combined) {
    try { cache.put(cacheKey, JSON.stringify(combined), 600); } catch (_e4) {}
  }
  return combined;
}

function writeUserRoamingState_(env, ss, rawEmail, incomingRaw) {
  var email = String(rawEmail || '').trim().toLowerCase();
  if (!email) return null;
  var current = readUserRoamingState_(env, ss, email);
  var merged = current ? mergeUserRoamingStateServer_(current, incomingRaw) : normalizeRoamingUserObj_(incomingRaw, 300, 300);
  var fullJson = JSON.stringify(merged);
  if (fullJson.length > 44000) {
    merged = normalizeRoamingUserObj_(merged, 120, 120);
    fullJson = JSON.stringify(merged);
  }
  var cacheKey = 'USER_STATE_V1:' + email;
  var props = getScriptPropsSafe_(env);
  if (props) {
    var propJson = fullJson.length <= 7800 ? fullJson : JSON.stringify(normalizeRoamingUserObj_(merged, 60, 50));
    if (propJson.length <= 8500) {
      try { props.setProperty(cacheKey, propJson); } catch (_ep) {}
    } else {
      try { props.deleteProperty(cacheKey); } catch (_ed) {}
    }
  }
  if (ss && typeof ss.getSheetByName === 'function') {
    var uSheet = ss.getSheetByName('_Staff_User_State');
    if (!uSheet && typeof ss.insertSheet === 'function') {
      uSheet = ss.insertSheet('_Staff_User_State');
      uSheet.getRange(1, 1, 1, 3).setValues([['email', 'updated_at', 'state_json']]);
      if (typeof uSheet.hideSheet === 'function') uSheet.hideSheet();
    }
    if (uSheet) {
      var colA = uSheet.getRange('A:A').getValues();
      var targetRow = 0;
      var lastPopRow = 1;
      for (var r = 1; r < colA.length; r++) {
        var existingEm = stripLeadingSheetTick_(colA[r][0]).trim().toLowerCase();
        if (existingEm !== '') {
          lastPopRow = r + 1;
          if (existingEm === email) { targetRow = r + 1; break; }
        }
      }
      var writeR = targetRow > 0 ? targetRow : (lastPopRow + 1);
      uSheet.getRange(writeR, 1, 1, 3).setValues([[
        sanitizeSheetFormulaPrefix_(email),
        merged.updatedAt || new Date().toISOString(),
        sanitizeSheetFormulaPrefix_(fullJson)
      ]]);
    }
  }
  var cache = getScriptCacheSafe_(env);
  if (cache && fullJson.length <= 90000) {
    try { cache.put(cacheKey, fullJson, 600); } catch (_ec) {}
  }
  return merged;
}

/* ---------- Capability-Scoped Authentication & Role Resolution ---------- */

function resolveActorDisplayLabel_(rawLabel, email, role) {
  var cleanLabel = sanitizeDashesServer_(rawLabel).trim();
  if (cleanLabel) return cleanLabel;
  var cleanEmail = String(email || '').trim();
  var atIdx = cleanEmail.indexOf('@');
  if (atIdx > 0) {
    var localPart = sanitizeDashesServer_(cleanEmail.slice(0, atIdx)).trim();
    if (localPart) return localPart;
  }
  return String(role || '').trim().toLowerCase() === 'staff' ? 'Preservation Staff' : 'Screener';
}

function normalizeAreaLookupKeyServer_(val) {
  return sanitizeDashesServer_(val)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeAreaSlugKeyServer_(val) {
  return sanitizeDashesServer_(val)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function buildAreaLookupIndex_(areasRows) {
  var byExact = Object.create(null);
  var byNameKey = Object.create(null);
  var bySlug = Object.create(null);

  var indexEntry = function(areaId, name, aliases) {
    var cleanId = sanitizeDashesServer_(areaId).trim();
    if (!cleanId) return;
    byExact[cleanId.toLowerCase()] = cleanId;
    var lastColon = cleanId.lastIndexOf(':');
    if (lastColon !== -1 && lastColon < cleanId.length - 1) {
      var idTail = normalizeAreaSlugKeyServer_(cleanId.slice(lastColon + 1));
      if (idTail) {
        bySlug[idTail] = cleanId;
        byExact[('area:' + idTail).toLowerCase()] = cleanId;
      }
    }
    var names = [name].concat(Array.isArray(aliases) ? aliases : []);
    for (var i = 0; i < names.length; i++) {
      var n = sanitizeDashesServer_(names[i]).trim();
      if (!n) continue;
      var nk = normalizeAreaLookupKeyServer_(n);
      var sk = normalizeAreaSlugKeyServer_(n);
      if (nk) byNameKey[nk] = cleanId;
      if (sk) {
        bySlug[sk] = cleanId;
        byExact[('area:' + sk).toLowerCase()] = cleanId;
      }
    }
  };

  for (var si = 0; si < PRIORITY_AREA_SEEDS_.length; si++) {
    var seed = PRIORITY_AREA_SEEDS_[si];
    indexEntry(seed.area_id, seed.name, seed.aliases);
  }
  var list = Array.isArray(areasRows) ? areasRows : [];
  for (var ri = 0; ri < list.length; ri++) {
    var row = list[ri];
    if (!row || typeof row !== 'object') continue;
    indexEntry(row.area_id, row.name, null);
  }
  return { byExact: byExact, byNameKey: byNameKey, bySlug: bySlug };
}

function resolveAssignedAreaTokens_(rawVal, areaIndex) {
  var rawStr = sanitizeDashesServer_(rawVal).trim();
  if (!rawStr) return { areaIds: [], unresolvedTokens: [] };
  var tokens = rawStr.split(/[;|,]+/).map(function(s) { return s.trim(); }).filter(Boolean);
  if (!tokens.length) return { areaIds: [], unresolvedTokens: [] };
  if (tokens.length === 1 && tokens[0].toLowerCase() === 'all') {
    return { areaIds: [], unresolvedTokens: [] };
  }
  var idx = areaIndex || buildAreaLookupIndex_([]);
  var areaIds = [];
  var unresolvedTokens = [];
  var seen = Object.create(null);
  var pushId = function(id) {
    if (id && !seen[id]) {
      seen[id] = true;
      areaIds.push(id);
    }
  };
  for (var i = 0; i < tokens.length; i++) {
    var tok = tokens[i];
    var low = tok.toLowerCase();
    if (low === 'all') continue;
    if (idx.byExact[low]) {
      pushId(idx.byExact[low]);
      continue;
    }
    var legacyBody = low.indexOf('area:') === 0 ? low.slice(5) : low;
    var slug = normalizeAreaSlugKeyServer_(legacyBody);
    if (slug && idx.bySlug[slug]) {
      pushId(idx.bySlug[slug]);
      continue;
    }
    var nameKey = normalizeAreaLookupKeyServer_(tok);
    if (nameKey && idx.byNameKey[nameKey]) {
      pushId(idx.byNameKey[nameKey]);
      continue;
    }
    // Fail closed: never collapse unrecognized non-empty area tokens to [] (all areas).
    var sentinel = 'UNRESOLVED:' + tok;
    unresolvedTokens.push(tok);
    pushId(sentinel);
  }
  return { areaIds: areaIds, unresolvedTokens: unresolvedTokens };
}

function isRoleRowExplicitlyActive_(rawActive) {
  return parseSheetBooleanCell_(rawActive) === true;
}

function readMonitoringRolesMap_(ss) {
  var rows = readTableObjects_(ss, TABLE_REGISTRY_._Monitoring_Roles);
  var areasRows = readTableObjects_(ss, TABLE_REGISTRY_.Areas);
  var areaIndex = buildAreaLookupIndex_(areasRows);
  var byEmail = {};
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var em = String(r.email || '').trim().toLowerCase();
    if (!em) continue;
    if (!isRoleRowExplicitlyActive_(r.active)) {
      byEmail[em] = { email: em, active: false };
      continue;
    }
    var role = String(r.role || '').trim().toLowerCase();
    if (role !== 'staff' && role !== 'screener') continue;
    var resolvedAreas = resolveAssignedAreaTokens_(r.assigned_areas, areaIndex);
    byEmail[em] = {
      email: em,
      active: true,
      role: role,
      assignedAreas: resolvedAreas.areaIds,
      unresolvedAssignedAreas: resolvedAreas.unresolvedTokens,
      displayLabel: resolveActorDisplayLabel_(r.display_label, em, role)
    };
  }
  return byEmail;
}

function collectSheetEditorEmails_(ss) {
  var emails = [];
  if (!ss) return emails;
  if (typeof ss.getOwner === 'function' && ss.getOwner()) {
    var ow = String(ss.getOwner().getEmail() || '').trim().toLowerCase();
    if (ow) emails.push(ow);
  }
  if (typeof ss.getEditors === 'function') {
    var eds = ss.getEditors() || [];
    for (var i = 0; i < eds.length; i++) {
      var em = String(eds[i].getEmail() || '').trim().toLowerCase();
      if (em && emails.indexOf(em) === -1) emails.push(em);
    }
  }
  return emails;
}

function resolveUserRoleEntry_(ss, email) {
  var normEmail = String(email || '').trim().toLowerCase();
  if (!normEmail) return null;
  var rolesMap = readMonitoringRolesMap_(ss);
  if (Object.prototype.hasOwnProperty.call(rolesMap, normEmail)) {
    return rolesMap[normEmail].active === false ? null : rolesMap[normEmail];
  }
  var editors = collectSheetEditorEmails_(ss);
  if (editors.indexOf(normEmail) !== -1) {
    return {
      email: normEmail,
      active: true,
      role: 'staff',
      assignedAreas: [],
      unresolvedAssignedAreas: [],
      displayLabel: resolveActorDisplayLabel_('', normEmail, 'staff')
    };
  }
  return null;
}

function normalizeThreatCategoryKeysServer_(rawVal) {
  var list = Array.isArray(rawVal) ? rawVal : parseDelimitedListServer_(rawVal);
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var parts = parseDelimitedListServer_(list[i]);
    for (var j = 0; j < parts.length; j++) {
      var low = String(parts[j] || '').trim().toLowerCase();
      var mapped = VALID_THREAT_CATEGORY_KEYS_[low]
        ? low
        : (Object.prototype.hasOwnProperty.call(THREAT_CATEGORY_LEGACY_ALIASES_, low)
          ? THREAT_CATEGORY_LEGACY_ALIASES_[low]
          : '');
      if (mapped && out.indexOf(mapped) === -1) out.push(mapped);
    }
  }
  return out;
}

function normalizeWaitingStateJsonServer_(rawVal) {
  if (!rawVal) return '';
  var obj = rawVal;
  if (typeof rawVal === 'string') {
    var trimmed = sanitizeDashesServer_(rawVal).trim();
    if (!trimmed) return '';
    try { obj = JSON.parse(trimmed); } catch (_we) { return ''; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  if (!obj.waitingForDocs) return '';
  var snap = (obj.waitingDocSnapshot && typeof obj.waitingDocSnapshot === 'object') ? obj.waitingDocSnapshot : {};
  var outObj = {
    waitingForDocs: true,
    waitingSinceIso: sanitizeDashesServer_(obj.waitingSinceIso || '').trim(),
    waitingDocSnapshot: {
      hasPlatPdf: Boolean(snap.hasPlatPdf),
      hasNoticePdf: Boolean(snap.hasNoticePdf)
    }
  };
  var heldCycle = sanitizeDashesServer_(obj.heldCycleKey || '').trim();
  var heldApp = sanitizeDashesServer_(obj.heldAppNo || '').trim();
  if (heldCycle) outObj.heldCycleKey = heldCycle;
  if (heldApp) outObj.heldAppNo = heldApp;
  return JSON.stringify(outObj);
}

function deleteTableRowByPrimaryKey_(ss, spec, targetPk) {
  if (!ss || !spec || !targetPk) return { deleted: false };
  var sheet = ss.getSheetByName(spec.sheetName);
  if (!sheet || typeof sheet.getDataRange !== 'function') return { deleted: false };
  var vals = sheet.getDataRange().getValues();
  if (!vals || vals.length < 2) return { deleted: false };
  var hdr = vals[0].map(function(h) { return String(h || '').trim(); });
  var pkIdx = hdr.indexOf(spec.primaryKey);
  if (pkIdx === -1) return { deleted: false };
  var cleanTarget = String(targetPk).trim();
  for (var r = vals.length - 1; r >= 1; r--) {
    var rowPk = stripLeadingSheetTick_(vals[r][pkIdx]).trim();
    if (rowPk === cleanTarget) {
      if (typeof sheet.deleteRow === 'function') {
        sheet.deleteRow(r + 1);
      } else {
        var remaining = vals.slice(0, r).concat(vals.slice(r + 1));
        sheet.clearContents();
        if (remaining.length) {
          sheet.getRange(1, 1, remaining.length, hdr.length).setValues(remaining);
        }
      }
      return { deleted: true };
    }
  }
  return { deleted: false };
}

function buildAllowedActionsForActor_(actorType) {
  if (actorType === 'pipeline') {
    return {
      pipeline_pull_monitoring: true,
      pipeline_push_sweep_results: true,
      pipeline_create_drive_backup: true
    };
  }
  if (actorType === 'screener') {
    return {
      verify_admin: true,
      get_user_state: true,
      put_user_state: true,
      pull_monitoring_state: true,
      upsert_parcel_decision: true,
      upsert_watchlist_dossier: true
    };
  }
  if (actorType === 'staff') {
    return {
      verify_admin: true,
      get_user_state: true,
      put_user_state: true,
      pull_monitoring_state: true,
      upsert_parcel_decision: true,
      dismiss_screener_suggestion: true,
      upsert_watchlist_dossier: true,
      rollback_watchlist_dossier: true,
      upsert_staff_only: true,
      list_pending_submissions: true,
      list_pending_moderation: true,
      moderate_submission: true,
      admin_approve: true,
      bootstrap_phase1_vaults: true,
      format_human_sheets: true,
      pipeline_pull_monitoring: true,
      pipeline_push_sweep_results: true,
      pipeline_create_drive_backup: true
    };
  }
  return {};
}

function resolveMonitoringAuth_(env, ss, payload) {
  var req = payload || {};
  var configuredClientId = getPropString_(env, 'GOOGLE_OAUTH_CLIENT_ID');

  // 1. Scoped Machine Pipeline Token (constant-time check; never grants interactive staff/moderation rights)
  var suppliedPipeToken = String(req.pipeline_token || '').trim();
  if (suppliedPipeToken) {
    var expectedPipeToken = getPropString_(env, 'PIPELINE_SYNC_TOKEN');
    if (expectedPipeToken && constantTimeEquals_(suppliedPipeToken, expectedPipeToken)) {
      return {
        authorized: true,
        actorType: 'pipeline',
        role: 'pipeline',
        email: 'automated-pipeline@houston-building-atlas.local',
        displayLabel: 'Automated Pipeline',
        assignedAreas: [],
        googleClientId: configuredClientId,
        allowedActions: buildAllowedActionsForActor_('pipeline')
      };
    }
    return { authorized: false, actorType: 'public', error: 'Invalid pipeline synchronization token.' };
  }

  // 2. Audience-Verified Google OIDC ID Token (`google_id_token`)
  var idToken = String(req.google_id_token || '').trim();
  if (idToken) {
    var fetcher = env && env.urlFetchApp;
    if (!fetcher || typeof fetcher.fetch !== 'function') {
      return { authorized: false, actorType: 'public', error: 'OIDC verification service unavailable.' };
    }
    var resp = fetcher.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
    if (!resp || resp.getResponseCode() !== 200) {
      return { authorized: false, actorType: 'public', error: 'Invalid or expired Google Sign-In token.' };
    }
    var info = {};
    try { info = JSON.parse(resp.getContentText() || '{}'); } catch (_e) {}
    var emailVerified = (info.email_verified === true || String(info.email_verified).toLowerCase() === 'true');
    if (!emailVerified) {
      return { authorized: false, actorType: 'public', error: 'Google account email is not verified.' };
    }
    if (configuredClientId && String(info.aud || '').trim() !== configuredClientId) {
      return { authorized: false, actorType: 'public', error: 'Google Sign-In token audience mismatch.' };
    }
    var expSec = Number(info.exp || 0);
    var nowMs = (env && typeof env.nowMs === 'function') ? env.nowMs() : new Date().getTime();
    if (expSec > 0 && (expSec * 1000) < (nowMs - 30000)) {
      return { authorized: false, actorType: 'public', error: 'Google Sign-In session expired; please sign in again.' };
    }
    var tokenEmail = String(info.email || '').trim().toLowerCase();
    var roleEntry = resolveUserRoleEntry_(ss, tokenEmail);
    if (!roleEntry) {
      return { authorized: false, actorType: 'public', error: 'Google account is not authorized on the Monitoring Roster.' };
    }
    return {
      authorized: true,
      actorType: roleEntry.role,
      role: roleEntry.role,
      email: roleEntry.email,
      displayLabel: roleEntry.displayLabel,
      assignedAreas: roleEntry.assignedAreas,
      unresolvedAssignedAreas: roleEntry.unresolvedAssignedAreas || [],
      googleClientId: configuredClientId,
      allowedActions: buildAllowedActionsForActor_(roleEntry.role)
    };
  }

  // 3. Role-Bound Passkey Verification (never defaults blank email to Owner; Screener secret cannot spoof Staff)
  var claimedEmail = String(req.admin_email || req.verified_by || '').trim().toLowerCase();
  var passkey = String(req.admin_passkey || '').trim();
  if (!claimedEmail || !passkey) {
    return { authorized: false, actorType: 'public', error: 'Please provide both an authorized email and passkey, or use Sign in with Google.' };
  }
  var claimedEntry = resolveUserRoleEntry_(ss, claimedEmail);
  if (!claimedEntry) {
    return { authorized: false, actorType: 'public', error: 'Account email is not authorized on the Monitoring Roster or Sheet Editors list.' };
  }
  var cfgSheet = (ss && typeof ss.getSheetByName === 'function') ? ss.getSheetByName('Instructions_&_Apps_Script') : null;
  var cellPasskey = cfgSheet ? String(cfgSheet.getRange('B6').getValue() || '').trim() : '';
  var staffSecret = getPropString_(env, 'STAFF_SYNC_PASSKEY') || cellPasskey;
  var screenerSecret = getPropString_(env, 'SCREENER_SYNC_PASSKEY');

  if (claimedEntry.role === 'staff') {
    if (staffSecret && constantTimeEquals_(passkey, staffSecret)) {
      return {
        authorized: true,
        actorType: 'staff',
        role: 'staff',
        email: claimedEntry.email,
        displayLabel: claimedEntry.displayLabel,
        assignedAreas: claimedEntry.assignedAreas,
        unresolvedAssignedAreas: claimedEntry.unresolvedAssignedAreas || [],
        googleClientId: configuredClientId,
        allowedActions: buildAllowedActionsForActor_('staff')
      };
    }
    return { authorized: false, actorType: 'public', error: 'Invalid Staff Sync Passkey.' };
  }

  if (claimedEntry.role === 'screener') {
    if (screenerSecret && !constantTimeEquals_(screenerSecret, staffSecret) && constantTimeEquals_(passkey, screenerSecret)) {
      return {
        authorized: true,
        actorType: 'screener',
        role: 'screener',
        email: claimedEntry.email,
        displayLabel: claimedEntry.displayLabel,
        assignedAreas: claimedEntry.assignedAreas,
        unresolvedAssignedAreas: claimedEntry.unresolvedAssignedAreas || [],
        googleClientId: configuredClientId,
        allowedActions: buildAllowedActionsForActor_('screener')
      };
    }
    return { authorized: false, actorType: 'public', error: 'Screener sign-in requires Sign in with Google or a dedicated Screener passkey.' };
  }

  return { authorized: false, actorType: 'public', error: 'Unauthorized monitoring credentials.' };
}

/* ---------- Server-Side Attention & History Compaction Helpers ---------- */

function parseDelimitedListServer_(rawVal, splitArrayElements) {
  var out = [];
  var seen = Object.create(null);
  var pushItem = function(item) {
    var clean = sanitizeDashesServer_(item).trim();
    if (clean && !seen[clean]) {
      seen[clean] = true;
      out.push(clean);
    }
  };
  if (Array.isArray(rawVal)) {
    for (var ai = 0; ai < rawVal.length; ai++) {
      if (splitArrayElements) {
        var sub = parseDelimitedListServer_(rawVal[ai], true);
        for (var si = 0; si < sub.length; si++) pushItem(sub[si]);
      } else {
        pushItem(rawVal[ai]);
      }
    }
    return out;
  }
  var s = sanitizeDashesServer_(rawVal).trim();
  if (!s) return out;
  var parts = s.split(/[;|,]+/);
  for (var pi = 0; pi < parts.length; pi++) pushItem(parts[pi]);
  return out;
}

var DESIGNATION_PATTERNS_ = {
  protectedLandmark: /\bprotected\s+landmark\b|\bplm\b/,
  cityLandmark: /\bcity\s+landmark\b/,
  cityHistoricDistrictExplicit: /\bcity\s+historic\s+district\b|\bcoh\s+historic\s+district\b/,
  historicDistrictGeneric: /\bhistoric\s+district\b/,
  potentialDistrict: /\bpotential\b/,
  nrhpGeneric: /\bnational\s+register\b|\bnrhp\b/,
  rthl: /\brecorded\s+texas\s+historic\s+landmark\b|\brthl\b/,
  sal: /\bstate\s+antiquities\b|\bsal\b/,
};

// Evaluate binding COH Historic District patterns per delimited segment to prevent
// cross-segment bleed (e.g. NRHP or potential districts combined with binding districts).
// Keep in parity with isBindingHistoricDistrictText (parcelMonitoringModel.js) and
// is_binding_historic_district_text (parcel_monitoring_model.py).
function isBindingHistoricDistrictTextServer_(rawText) {
  var segs = parseDelimitedListServer_(rawText);
  for (var i = 0; i < segs.length; i++) {
    var seg = segs[i].toLowerCase();
    if (!seg || DESIGNATION_PATTERNS_.potentialDistrict.test(seg)) continue;
    if (DESIGNATION_PATTERNS_.cityHistoricDistrictExplicit.test(seg)) return true;
    if (DESIGNATION_PATTERNS_.historicDistrictGeneric.test(seg) &&
        !DESIGNATION_PATTERNS_.nrhpGeneric.test(seg)) {
      return true;
    }
  }
  return false;
}

function classifyProtectionServer_(desig) {
  var s = sanitizeDashesServer_(desig).toLowerCase();
  if (DESIGNATION_PATTERNS_.protectedLandmark.test(s) || isBindingHistoricDistrictTextServer_(s)) {
    return 'binding';
  }
  if (DESIGNATION_PATTERNS_.cityLandmark.test(s) ||
      DESIGNATION_PATTERNS_.nrhpGeneric.test(s) ||
      DESIGNATION_PATTERNS_.rthl.test(s) ||
      DESIGNATION_PATTERNS_.sal.test(s)) {
    return 'limited';
  }
  return 'none';
}

var MIN_STANDING_YEAR_ = 1836;
var MAX_STANDING_YEAR_ = 2035;

function normalizeParcelThreatStageServer_(parcel) {
  if (String(parcel.advocacy_status || '').toLowerCase() === 'closed' ||
      TERMINAL_OUTCOMES_[String(parcel.outcome || '').toLowerCase()]) {
    return 6;
  }
  return Number(parcel.threat_stage) === 6 ? 0 : parcel.threat_stage;
}

function normalizeAreaMatchKeyServer_(rawVal) {
  var cleaned = sanitizeDashesServer_(rawVal)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .replace(/^(?:GREATER|THE)\s+/, '')
    .replace(/\s+AREA$/, '')
    .trim();
}

function inferTrackedAreaIdsServer_(superNeighborhood, subdivisionName, areasMap) {
  var keysByAreaId = Object.create(null);
  var areaOrder = [];
  var pushRec = function(rec) {
    if (!rec || typeof rec !== 'object') return;
    var aid = sanitizeDashesServer_(rec.area_id || '').trim();
    if (!aid) return;
    var labels = [rec.name || ''];
    if (Array.isArray(rec.aliases)) {
      for (var ai = 0; ai < rec.aliases.length; ai++) labels.push(rec.aliases[ai]);
    }
    for (var li = 0; li < labels.length; li++) {
      var key = normalizeAreaMatchKeyServer_(labels[li]);
      if (!key) continue;
      if (!keysByAreaId[aid]) {
        keysByAreaId[aid] = Object.create(null);
        areaOrder.push(aid);
      }
      keysByAreaId[aid][key] = true;
    }
  };
  if (Array.isArray(areasMap)) {
    for (var aIdx = 0; aIdx < areasMap.length; aIdx++) pushRec(areasMap[aIdx]);
  } else if (areasMap && typeof areasMap === 'object') {
    for (var ak in areasMap) {
      if (Object.prototype.hasOwnProperty.call(areasMap, ak)) pushRec(areasMap[ak]);
    }
  }
  for (var si = 0; si < PRIORITY_AREA_SEEDS_.length; si++) {
    pushRec(PRIORITY_AREA_SEEDS_[si]);
  }
  if (!areaOrder.length) return [];

  var rawInputs = [superNeighborhood, subdivisionName];
  var candidateKeys = Object.create(null);
  var hasCand = false;
  for (var ri = 0; ri < rawInputs.length; ri++) {
    var parts = parseDelimitedListServer_(rawInputs[ri], true);
    for (var pi = 0; pi < parts.length; pi++) {
      var ck = normalizeAreaMatchKeyServer_(parts[pi]);
      if (ck) {
        candidateKeys[ck] = true;
        hasCand = true;
      }
    }
  }
  if (!hasCand) return [];

  var matched = [];
  for (var oi = 0; oi < areaOrder.length; oi++) {
    var candidateAid = areaOrder[oi];
    var kMap = keysByAreaId[candidateAid];
    for (var cKey in candidateKeys) {
      if (kMap[cKey]) {
        matched.push(candidateAid);
        break;
      }
    }
  }
  return matched;
}

function lookupAreaRecordServer_(areasMap, areaId) {
  if (!areasMap || !areaId) return null;
  if (Array.isArray(areasMap)) {
    for (var i = 0; i < areasMap.length; i++) {
      if (areasMap[i] && areasMap[i].area_id === areaId) return areasMap[i];
    }
    return null;
  }
  if (typeof areasMap === 'object') {
    return Object.prototype.hasOwnProperty.call(areasMap, areaId) ? (areasMap[areaId] || null) : null;
  }
  return null;
}

var CLEARED_AREA_IDS_SENTINEL_ = 'none';

function isExplicitClearedAreaIdsServer_(rawVal) {
  var tokens = parseDelimitedListServer_(rawVal);
  return tokens.length === 1 && tokens[0].toLowerCase() === CLEARED_AREA_IDS_SENTINEL_;
}

function filterActiveAreaIdsServer_(rawVal) {
  var tokens = parseDelimitedListServer_(rawVal);
  var out = [];
  for (var i = 0; i < tokens.length; i++) {
    if (tokens[i].toLowerCase() !== CLEARED_AREA_IDS_SENTINEL_) {
      out.push(tokens[i]);
    }
  }
  return out;
}

/**
 * Resolve merged `area_ids` across existing row, incoming patch, and Priority Area inference.
 * Uniform options-object contract matching JS `resolveMergedAreaIds` and Python
 * `resolve_merged_area_ids`:
 * - Pipeline sweeps (`preserveExistingOverPatch: true`) preserve existing `area_ids` (including
 *   explicit `CLEARED_AREA_IDS_SENTINEL_ = 'none'`) and ignore `replaceAreaIds`.
 * - Human upserts (`preserveExistingOverPatch: false`) preserve existing `'none'` across unrelated
 *   saves unless a non-empty `patchAreaIds` enters a tracked area.
 * - When `opts.replaceAreaIds === true` (with `!opts.preserveExistingOverPatch`), suppresses both
 *   `existingAreaIds` and `existingSubdivisionName` and returns `CLEARED_AREA_IDS_SENTINEL_`
 *   (`'none'`) when no tracked area matches so future saves and daily sweeps keep the exit durable.
 */
function resolveMergedAreaIdsServer_(opts) {
  var o = opts && typeof opts === 'object' ? opts : {};
  var preserveExisting = Boolean(o.preserveExistingOverPatch);
  var effectiveReplace = Boolean(!preserveExisting && o.replaceAreaIds === true);
  var existingIsCleared = !effectiveReplace && isExplicitClearedAreaIdsServer_(o.existingAreaIds);
  var patchIsCleared = isExplicitClearedAreaIdsServer_(o.patchAreaIds);
  var cleanExisting = (effectiveReplace || existingIsCleared)
    ? ''
    : filterActiveAreaIdsServer_(o.existingAreaIds).join('; ');
  var cleanPatch = patchIsCleared ? '' : filterActiveAreaIdsServer_(o.patchAreaIds).join('; ');
  if (preserveExisting) {
    if (existingIsCleared) return CLEARED_AREA_IDS_SENTINEL_;
    if (cleanExisting) return cleanExisting;
    if (patchIsCleared) return CLEARED_AREA_IDS_SENTINEL_;
    if (cleanPatch) return cleanPatch;
  } else {
    if (cleanPatch) return cleanPatch;
    if (patchIsCleared) return CLEARED_AREA_IDS_SENTINEL_;
    if (cleanExisting) return cleanExisting;
    if (existingIsCleared) return CLEARED_AREA_IDS_SENTINEL_;
  }
  var cleanPatchSub = sanitizeDashesServer_(o.patchSubdivisionName || '').trim();
  var cleanExistingSub = effectiveReplace ? '' : sanitizeDashesServer_(o.existingSubdivisionName || '').trim();
  var effectiveSub = cleanPatchSub || cleanExistingSub;
  var inferred = inferTrackedAreaIdsServer_(
    o.superNeighborhood || '',
    effectiveSub,
    o.areasById || null
  );
  if (inferred.length > 0) return inferred.join('; ');
  return effectiveReplace ? CLEARED_AREA_IDS_SENTINEL_ : '';
}

function computeContributingServer_(parcel, areasMap) {
  var ov = String(parcel.contributing_override || '').trim().toLowerCase();
  if (ov === 'contributing' || ov === 'non_contributing' || ov === 'outside_area') return ov;
  var out = String(parcel.outcome || '').trim().toLowerCase();
  if (out === 'lost' || out === 'lost_before_review' || out === 'not_relevant') return 'non_contributing';
  var areaIds = filterActiveAreaIdsServer_(parcel.area_ids);
  var maxCutoff = 1976;
  var inArea = false;
  for (var i = 0; i < areaIds.length; i++) {
    inArea = true;
    var aRec = lookupAreaRecordServer_(areasMap, areaIds[i]);
    if (aRec) {
      var c = Math.max(Number(aRec.age_rule_cutoff_year) || 0, Number(aRec.dev_period_end) || 0);
      if (c > maxCutoff) maxCutoff = c;
    }
  }
  var inDist = /\bhistoric\s+district\b/i.test(String(parcel.designation_summary || ''));
  if (!inArea && !inDist) return 'outside_area';
  var yr = Number(parcel.year_built) || 0;
  return (yr >= MIN_STANDING_YEAR_ && yr <= maxCutoff) ? 'contributing' : 'non_contributing';
}

function toChicagoYmdServer_(msOrIso) {
  if (typeof msOrIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(msOrIso.trim())) {
    return msOrIso.trim();
  }
  var d = (typeof msOrIso === 'number' && isFinite(msOrIso)) ? new Date(msOrIso) : (msOrIso ? new Date(msOrIso) : new Date());
  if (!d || isNaN(d.getTime())) return '';
  try {
    if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
      var fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Chicago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      var out = fmt.format(d);
      if (/^\d{4}-\d{2}-\d{2}$/.test(out)) return out;
    }
  } catch (_ie) {}
  return d.toISOString().slice(0, 10);
}

function computeAttentionServer_(parcel, areasMap, asOfYmd, nextHearingYmd) {
  var attOv = String(parcel.attention_override || '').trim().toLowerCase();
  if (attOv === 'act' || attOv === 'watch' || attOv === 'record') return attOv;
  var adv = String(parcel.advocacy_status || '').trim().toLowerCase();
  var out = String(parcel.outcome || '').trim().toLowerCase();
  if (adv === 'closed' || TERMINAL_OUTCOMES_[out]) return 'record';
  if (adv === 'recording_only') return 'record';

  var rawSt = Number(parcel.threat_stage);
  var st = isFinite(rawSt) ? Math.max(0, Math.min(6, Math.floor(rawSt))) : 0;
  var hasActive = (st >= 1 && st <= 5);
  var activeSt = hasActive ? st : 0;
  var hasUrgentHearing = false;
  if (st !== 6 && asOfYmd && nextHearingYmd && /^\d{4}-\d{2}-\d{2}$/.test(asOfYmd) && /^\d{4}-\d{2}-\d{2}$/.test(nextHearingYmd)) {
    var deltaDays = Math.round((Date.parse(nextHearingYmd + 'T00:00:00Z') - Date.parse(asOfYmd + 'T00:00:00Z')) / 86400000);
    if (deltaDays >= 0 && deltaDays <= 14) hasUrgentHearing = true;
  }
  var hasActiveThreat = hasActive || hasUrgentHearing;

  var effSig = String(parcel.significance_level || '').trim().toLowerCase() ||
               String(parcel.recommended_significance || '').trim().toLowerCase() ||
               (String(parcel.review_status || '').trim().toLowerCase() === 'needs_research' ? 'needs_research' : '');
  var prot = String(parcel.protection_level || '').trim().toLowerCase() || classifyProtectionServer_(parcel.designation_summary || '');

  if (effSig === 'high' || effSig === 'moderate' || effSig === 'needs_research') {
    if (hasActiveThreat) {
      if (prot === 'binding' && activeSt <= 3) return 'watch';
      return 'act';
    }
    return 'watch';
  }

  var areaIds = filterActiveAreaIdsServer_(parcel.area_ids);
  var isPriority = false;
  for (var i = 0; i < areaIds.length; i++) {
    var aid = areaIds[i];
    var ar = lookupAreaRecordServer_(areasMap, aid);
    var isAreaPriority = ar
      ? String(ar.priority_status || '').trim().toLowerCase() === 'priority'
      : aid.indexOf('area:priority:') === 0;
    if (isAreaPriority) {
      isPriority = true;
      break;
    }
  }
  var contrib = String(parcel.contributing_status || '').trim().toLowerCase() || computeContributingServer_(parcel, areasMap);
  if (prot === 'binding' && contrib === 'contributing' && hasActiveThreat) {
    return activeSt >= 4 ? 'act' : 'watch';
  }
  if (isPriority && contrib === 'contributing' && activeSt >= 3 && activeSt <= 5) return 'watch';
  return 'record';
}

function compactHistoryJsonServer_(entries, maxChars) {
  var limit = maxChars || 48000;
  var kept = Array.isArray(entries) ? entries.slice() : [];
  var dropped = 0;
  var encode = function(arr, d) {
    return JSON.stringify(d > 0 ? { truncatedCount: d, entries: arr } : { entries: arr });
  };
  var str = encode(kept, dropped);
  while (str.length > limit && kept.length > 1) {
    kept.shift();
    dropped++;
    str = encode(kept, dropped);
  }
  if (str.length > limit && kept.length === 1) {
    var single = {};
    for (var k in kept[0]) {
      if (Object.prototype.hasOwnProperty.call(kept[0], k)) single[k] = kept[0][k];
    }
    if (typeof single.note === 'string') single.note = single.note.slice(0, Math.max(120, limit - 512));
    str = encode([single], dropped);
  }
  return str;
}

function compactWatchlistDossierServer_(rawObj, maxChars) {
  var limit = maxChars || 48000;
  var clean = {};
  if (rawObj && typeof rawObj === 'object' && !Array.isArray(rawObj)) {
    try { clean = JSON.parse(JSON.stringify(rawObj)); } catch (_e) { clean = {}; }
  }
  var str = JSON.stringify(clean);
  if (str.length <= limit) return str;

  if (clean.photoDataUrl) {
    clean.photoDataUrl = '';
    clean.photoDataUrlOmittedInCompactCell = true;
    str = JSON.stringify(clean);
    if (str.length <= limit) return str;
  }

  if (Array.isArray(clean.findingsLog) && clean.findingsLog.length > 0) {
    clean.findingsLog = [];
    str = JSON.stringify(clean);
    if (str.length <= limit) return str;
  }

  var droppedChecks = Number(clean.truncatedCheckCount) || 0;
  while (str.length > limit && Array.isArray(clean.checklist)) {
    var targetRow = null;
    var maxLen = 1;
    for (var i = 0; i < clean.checklist.length; i++) {
      var row = clean.checklist[i];
      if (row && Array.isArray(row.checks) && row.checks.length > maxLen) {
        maxLen = row.checks.length;
        targetRow = row;
      }
    }
    if (!targetRow) break;
    targetRow.checks.shift();
    droppedChecks++;
    clean.truncatedCheckCount = droppedChecks;
    str = JSON.stringify(clean);
  }

  if (str.length > limit) {
    var tKeys = ['notes', 'buildingHistory', 'phPastActions'];
    for (var ti = 0; ti < tKeys.length; ti++) {
      if (str.length <= limit) break;
      var tk = tKeys[ti];
      if (typeof clean[tk] === 'string' && clean[tk].length > 200) {
        var excess = str.length - limit + 256;
        clean[tk] = clean[tk].slice(0, Math.max(200, clean[tk].length - excess));
        str = JSON.stringify(clean);
      }
    }
  }
  return str;
}

function isExplicitDemolishedYearTextServer_(rawVal) {
  var low = sanitizeDashesServer_(rawVal).trim().toLowerCase();
  if (!low) return false;
  if (/^(?:0|vacant(?:\s+lot)?|demolished)$/.test(low)) return true;
  if (/\bdemolished\b/.test(low) && /\b(?:vacant|cleared|empty|lot|gone|slab)\b/.test(low)) return true;
  if (/\b(?:vacant|cleared|empty)\s+lot\b/.test(low)) return true;
  return false;
}

function isVacantSuppressPayload_(payload, rawSourceType, rawSuggestedYear, parsedSuggestedYr, hasValidStandingYr, hasCustomGeom, allowOverrideCustomGeom) {
  if (!allowOverrideCustomGeom && hasCustomGeom) return false;
  if (payload.suppress_only === true) return true;
  var lowYr = String(rawSuggestedYear || '').trim().toLowerCase();
  if (isExplicitDemolishedYearTextServer_(lowYr)) {
    if (payload.suppress_only === false && lowYr === '0') return false;
    return true;
  }
  if (hasValidStandingYr) return false;
  var isBlankOrNonNumericNote = (rawSuggestedYear === '' || parsedSuggestedYr === 0 || lowYr === 'none' || lowYr === 'n/a');
  if (!isBlankOrNonNumericNote) return false;
  var footprintIssueStr = String(payload.footprint_issue || '');
  var footprintNotesStr = String(payload.footprint_notes || payload.notes || '');
  var citationStr = String(payload.source_citation || '');
  var combinedVacantMeta = [footprintIssueStr, rawSourceType, citationStr].join(' | ');
  var legacyIssueAndSrc = footprintIssueStr + ' | ' + rawSourceType;
  var legacyNotesAndCite = footprintNotesStr + ' | ' + citationStr;
  if (/(\[demolished\s*\/\s*vacant\s+lot|demolished\s*[-:\/]?\s*lot\s+currently\s+vacant|vacant\s+lot\s*\(hide\s+footprint\)|\bsuppress_only\b)/i.test(combinedVacantMeta)) {
    return true;
  }
  if (/building\s+demolished\s+or\s+replaced/i.test(legacyIssueAndSrc) && /\bvacant\b|\bcleared\b|\bempty\s+lot\b|\bno\s+replacement\b/i.test(legacyNotesAndCite)) {
    return true;
  }
  return false;
}

/* ---------- Split-Range Formula-Safe Pending_Submissions Helpers ---------- */

var PENDING_COL_ = {
  STATUS: 0,
  HCAD: 1,
  ADDRESS: 2,
  YEAR_BUILT: 3,
  ORIG_HCAD_YEAR: 4,
  DISTRICT: 5,
  CONTRIBUTING: 6,
  SOURCE_TYPE: 7,
  CITATION: 8,
  SOURCE_URL: 9,
  MODERATED_BY: 10,
  SUBMITTED_BY: 11,
  SUBMITTED_AT: 12,
  MOD_NOTE: 13,
  BUILDING_NAME: 14,
  ALT_NAMES: 15,
  BLD_STYLE: 16,
  ARCHITECT: 17,
  ATO_R_WIDTH: 18,
  GEOMETRY_W: 22,
  WIDTH: 23
};

var FIELD_SURVEY_COL_ = {
  SURVEY_ID: 0,
  SUBMITTED_AT: 1,
  REVIEW_STATUS: 2,
  HCAD: 3,
  ADDRESS: 4,
  DISTRICT: 5,
  INTEGRITY_GRADE: 6,
  CONDITION_RATING: 7,
  CONTRIBUTING: 8,
  WINDOWS_STATUS: 9,
  CLADDING_MATERIAL: 10,
  PORCH_INTEGRITY: 11,
  ORIG_HCAD_YEAR: 12,
  OBSERVED_YEAR: 13,
  PHOTO_URL: 14,
  FIELD_NOTES: 15,
  SURVEYOR_NAME: 16,
  GPS_LAT_LNG_ACC: 17,
  WIDTH: 18
};

function writePendingRowPreservingFormulas_(sheet, rowIdx, colsAtoR, colWGeom) {
  var row18 = [];
  for (var i = 0; i < PENDING_COL_.ATO_R_WIDTH; i++) {
    row18.push(colsAtoR[i] !== undefined ? colsAtoR[i] : '');
  }
  // Write A:R (cols 1..18) and W (col 23) separately so S:V (cols 19..22) ARRAYFORMULAs are never touched!
  sheet.getRange(rowIdx, 1, 1, PENDING_COL_.ATO_R_WIDTH).setValues([row18]);
  sheet.getRange(rowIdx, PENDING_COL_.GEOMETRY_W + 1, 1, 1).setValues([[colWGeom ? sanitizeSheetFormulaPrefix_(colWGeom) : '']]);
}

function openStaffOnlyWorkbookSafe_(env) {
  var staffSheetId = getPropString_(env, 'STAFF_ONLY_SHEET_ID');
  if (!staffSheetId || !env || !env.spreadsheetApp || typeof env.spreadsheetApp.openById !== 'function') {
    return null;
  }
  try {
    return env.spreadsheetApp.openById(staffSheetId);
  } catch (_e) {
    return null;
  }
}

function countPendingModerationItems_(ss) {
  var pendingCount = 0;
  var pSheet = ss ? ss.getSheetByName('Pending_Submissions') : null;
  if (pSheet && typeof pSheet.getDataRange === 'function') {
    var pVals = pSheet.getDataRange().getValues();
    for (var i = 1; i < pVals.length; i++) {
      var st = String(pVals[i][PENDING_COL_.STATUS] || '').trim().toLowerCase();
      var hk = stripLeadingSheetTick_(pVals[i][PENDING_COL_.HCAD]).trim();
      if (st === 'pending' && hk && hk.indexOf('PLAT_REV:') !== 0 && hk.indexOf('WATCH_PROP:') !== 0) {
        pendingCount++;
      }
    }
  }
  var sSheet = ss ? ss.getSheetByName('Field_Surveys') : null;
  if (sSheet && typeof sSheet.getDataRange === 'function') {
    var sVals = sSheet.getDataRange().getValues();
    for (var j = 1; j < sVals.length; j++) {
      var sid = stripLeadingSheetTick_(sVals[j][FIELD_SURVEY_COL_.SURVEY_ID]).trim();
      var rev = String(sVals[j][FIELD_SURVEY_COL_.REVIEW_STATUS] || '').trim().toLowerCase();
      if (sid && (rev === 'unreviewed' || rev === 'needs follow-up')) {
        pendingCount++;
      }
    }
  }
  return pendingCount;
}

function listPendingModerationItems_(ss, limitCount) {
  var cap = limitCount || 200;
  var items = [];
  var pSheet = ss ? ss.getSheetByName('Pending_Submissions') : null;
  if (pSheet && typeof pSheet.getDataRange === 'function') {
    var pVals = pSheet.getDataRange().getValues();
    for (var r = 1; r < pVals.length && items.length < cap; r++) {
      var row = pVals[r];
      var st = String(row[PENDING_COL_.STATUS] || '').trim();
      var hcad = stripLeadingSheetTick_(row[PENDING_COL_.HCAD]).trim();
      if (!hcad || hcad.indexOf('PLAT_REV:') === 0 || hcad.indexOf('WATCH_PROP:') === 0) continue;
      if (st.toLowerCase() !== 'pending' && st.toLowerCase() !== 'needs info' && st.toLowerCase() !== 'on hold') continue;
      items.push({
        queueId: 'Pending_Submissions:' + (r + 1) + ':' + hcad,
        sourceTab: 'Pending_Submissions',
        rowNumber: r + 1,
        status: st,
        hcad_num: hcad,
        address: stripLeadingSheetTick_(row[PENDING_COL_.ADDRESS]),
        suggested_year_built: stripLeadingSheetTick_(row[PENDING_COL_.YEAR_BUILT]),
        original_hcad_year: stripLeadingSheetTick_(row[PENDING_COL_.ORIG_HCAD_YEAR]),
        historic_district: stripLeadingSheetTick_(row[PENDING_COL_.DISTRICT]),
        contributing: stripLeadingSheetTick_(row[PENDING_COL_.CONTRIBUTING]),
        source_type: stripLeadingSheetTick_(row[PENDING_COL_.SOURCE_TYPE]),
        source_citation: stripLeadingSheetTick_(row[PENDING_COL_.CITATION]),
        source_url: stripLeadingSheetTick_(row[PENDING_COL_.SOURCE_URL]),
        submitted_by: stripLeadingSheetTick_(row[PENDING_COL_.SUBMITTED_BY]),
        submitted_at: stripLeadingSheetTick_(row[PENDING_COL_.SUBMITTED_AT]),
        notes: stripLeadingSheetTick_(row[PENDING_COL_.MOD_NOTE]),
        building_name: stripLeadingSheetTick_(row[PENDING_COL_.BUILDING_NAME]),
        alt_names: stripLeadingSheetTick_(row[PENDING_COL_.ALT_NAMES]),
        bld_style: stripLeadingSheetTick_(row[PENDING_COL_.BLD_STYLE]),
        architect: stripLeadingSheetTick_(row[PENDING_COL_.ARCHITECT]),
        geometry_geojson: stripLeadingSheetTick_(row[PENDING_COL_.GEOMETRY_W] || '')
      });
    }
  }
  var sSheet = ss ? ss.getSheetByName('Field_Surveys') : null;
  if (sSheet && typeof sSheet.getDataRange === 'function') {
    var sVals = sSheet.getDataRange().getValues();
    for (var sr = 1; sr < sVals.length && items.length < cap; sr++) {
      var sRow = sVals[sr];
      var surveyId = stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.SURVEY_ID]).trim();
      var revSt = String(sRow[FIELD_SURVEY_COL_.REVIEW_STATUS] || '').trim();
      if (!surveyId) continue;
      if (revSt.toLowerCase() !== 'unreviewed' && revSt.toLowerCase() !== 'needs follow-up') continue;
      items.push({
        queueId: 'Field_Surveys:' + (sr + 1) + ':' + surveyId,
        sourceTab: 'Field_Surveys',
        rowNumber: sr + 1,
        survey_id: surveyId,
        status: revSt,
        submitted_at: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.SUBMITTED_AT]),
        hcad_num: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.HCAD]),
        address: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.ADDRESS]),
        historic_district: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.DISTRICT]),
        integrity_grade: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.INTEGRITY_GRADE]),
        condition_rating: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.CONDITION_RATING]),
        contributing: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.CONTRIBUTING]),
        original_hcad_year: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.ORIG_HCAD_YEAR]),
        suggested_year_built: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.OBSERVED_YEAR]),
        source_url: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.PHOTO_URL]),
        source_citation: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.FIELD_NOTES]),
        submitted_by: stripLeadingSheetTick_(sRow[FIELD_SURVEY_COL_.SURVEYOR_NAME]),
        source_type: 'FIELD_SURVEY_OBSERVATION'
      });
    }
  }
  return items;
}

function pickStandingCellServer_(payloadVal, rowVal, priorVal, isVacant) {
  var pv = payloadVal !== undefined && payloadVal !== null ? String(payloadVal).trim() : '';
  if (pv !== '') return pv;
  var rv = stripLeadingSheetTick_(rowVal).trim();
  if (rv !== '') return rv;
  return (!isVacant && priorVal !== undefined && priorVal !== null) ? stripLeadingSheetTick_(priorVal).trim() : '';
}

function splitBuildingNamesServer_(rawBldName, rawAltNames) {
  rawBldName = String(rawBldName || '').trim();
  var nameParts = rawBldName
    ? rawBldName.split(/[;|]/).map(function(s) { return s.trim(); }).filter(Boolean)
    : [];
  var primaryName = nameParts.length > 0 ? nameParts[0] : '';
  var extraNames = nameParts.length > 1 ? nameParts.slice(1).join('; ') : '';
  var explicitAlt = String(rawAltNames || '').trim();
  var altNames = (extraNames && explicitAlt && extraNames.toLowerCase().indexOf(explicitAlt.toLowerCase()) === -1)
    ? (extraNames + '; ' + explicitAlt)
    : (extraNames || explicitAlt);
  return { primaryName: primaryName, altNames: altNames };
}

function mergeStandingPendingColumnsServer_(opts) {
  var payload = opts.payload || {};
  var rowVals = opts.rowVals || null;
  var priorRow = opts.priorApprovedRow || null;
  var srcType = String(payload.source_type || (rowVals ? stripLeadingSheetTick_(rowVals[PENDING_COL_.SOURCE_TYPE]) : '') || opts.defaultSourceType || '').trim();
  var isDisputeFlag = /(?:PHOTO_MISATTRIBUTION_FLAG|CLAIM_DISPUTE_FLAG|NARRATIVE_ERROR_FLAG)$/i.test(srcType);
  var isNonYrType = /(?:_FLAG|FIELD_SURVEY_OBSERVATION)$/i.test(srcType);

  // In queue moderation (rowVals !== null), an explicit empty string from #mq-year clears the
  // submitted year so resolution falls back to priorRow; in direct writeback (rowVals === null),
  // an empty suggested_year_built falls through to payload.year_built.
  var hasPayloadSuggestedYr = payload.suggested_year_built !== undefined && payload.suggested_year_built !== null;
  var trimmedSuggestedYr = hasPayloadSuggestedYr ? String(payload.suggested_year_built).trim() : '';
  var rawSuggestedYear = '';
  if (rowVals && hasPayloadSuggestedYr) {
    rawSuggestedYear = trimmedSuggestedYr;
  } else if (!rowVals && trimmedSuggestedYr !== '') {
    rawSuggestedYear = trimmedSuggestedYr;
  } else if (!rowVals && payload.year_built !== undefined && payload.year_built !== null && String(payload.year_built).trim() !== '') {
    rawSuggestedYear = String(payload.year_built).trim();
  } else if (rowVals) {
    rawSuggestedYear = stripLeadingSheetTick_(rowVals[PENDING_COL_.YEAR_BUILT]).trim();
  }
  var parsedYr = (rawSuggestedYear !== '' && isFinite(Number(rawSuggestedYear))) ? Math.round(Number(rawSuggestedYear)) : NaN;
  var hasStandingYr = isFinite(parsedYr) && parsedYr >= MIN_STANDING_YEAR_ && parsedYr <= MAX_STANDING_YEAR_;
  var effectiveStatus = (opts.requestedDecision === 'Approved' && isDisputeFlag && !hasStandingYr && payload.suppress_only !== true)
    ? 'Resolved'
    : opts.requestedDecision;
  var isPublicPending = (effectiveStatus === 'Pending' && !rowVals && !priorRow);

  var citationStr = payload.source_citation !== undefined ? String(payload.source_citation) : (rowVals ? stripLeadingSheetTick_(rowVals[PENDING_COL_.CITATION]) : '');
  var incomingGeomStr = '';
  if (payload.geometry_geojson !== undefined && payload.geometry_geojson !== null) {
    if (typeof payload.geometry_geojson === 'object') incomingGeomStr = JSON.stringify(payload.geometry_geojson);
    else incomingGeomStr = String(payload.geometry_geojson).trim();
  } else if (rowVals) {
    incomingGeomStr = stripLeadingSheetTick_(rowVals[PENDING_COL_.GEOMETRY_W] || '').trim();
  }

  var hasGeomOrTag = isPublicPending
    ? (Boolean(incomingGeomStr) || citationStr.indexOf('[GEOMETRY_GEOJSON:') !== -1)
    : Boolean(incomingGeomStr);
  var allowGeomOverride = !isPublicPending && (payload.suppress_only === true || isExplicitDemolishedYearTextServer_(rawSuggestedYear));
  var isVacCandidate = !isDisputeFlag && !(isPublicPending && isNonYrType) && isVacantSuppressPayload_(
    {
      suppress_only: payload.suppress_only,
      footprint_issue: payload.footprint_issue,
      footprint_notes: payload.footprint_notes,
      notes: payload.notes,
      source_citation: citationStr
    },
    srcType,
    rawSuggestedYear,
    parsedYr,
    hasStandingYr,
    hasGeomOrTag,
    allowGeomOverride
  );
  var isVac = effectiveStatus === 'Approved' && isVacCandidate;

  var geomGeoJsonStr = '';
  if (isVac) {
    citationStr = stripTaggedJsonSpanServer_(citationStr, '[GEOMETRY_GEOJSON:');
    if (citationStr.indexOf('[DEMOLISHED / VACANT LOT') === -1) {
      citationStr = ('[DEMOLISHED / VACANT LOT - HIDE FOOTPRINT] ' + citationStr).trim();
    }
  } else {
    geomGeoJsonStr = incomingGeomStr || (effectiveStatus === 'Approved' && priorRow ? stripLeadingSheetTick_(priorRow[PENDING_COL_.GEOMETRY_W] || '').trim() : '');
  }
  if (geomGeoJsonStr.length > 49000) {
    return { ok: false, error: 'geometry_geojson exceeds Google Sheets 49,000-character limit.' };
  }

  var resolvedYrCell = '';
  if (isPublicPending) {
    resolvedYrCell = isNonYrType ? '' : (isVacCandidate ? 0 : (hasStandingYr ? parsedYr : ''));
  } else if (effectiveStatus !== 'Approved') {
    resolvedYrCell = hasStandingYr ? parsedYr : (rowVals ? stripLeadingSheetTick_(rowVals[PENDING_COL_.YEAR_BUILT]).trim() : '');
  } else if (isDisputeFlag) {
    resolvedYrCell = hasStandingYr ? parsedYr : '';
  } else if (isVac) {
    resolvedYrCell = 0;
  } else if (hasStandingYr) {
    resolvedYrCell = parsedYr;
  } else if (priorRow && priorRow[PENDING_COL_.YEAR_BUILT] !== '' && priorRow[PENDING_COL_.YEAR_BUILT] !== undefined) {
    var prYrNum = Number(priorRow[PENDING_COL_.YEAR_BUILT]);
    resolvedYrCell = (isFinite(prYrNum) && prYrNum >= MIN_STANDING_YEAR_ && prYrNum <= MAX_STANDING_YEAR_) ? Math.round(prYrNum) : '';
  }

  var payloadOrigYr = Number(payload.hcad_year_built || payload.original_hcad_year || 0) || '';
  var rowOrigYr = rowVals ? stripLeadingSheetTick_(rowVals[PENDING_COL_.ORIG_HCAD_YEAR]).trim() : '';
  var priorOrigYr = priorRow ? stripLeadingSheetTick_(priorRow[PENDING_COL_.ORIG_HCAD_YEAR]).trim() : '';
  var resolvedOrigYr = payloadOrigYr !== ''
    ? payloadOrigYr
    : (rowOrigYr !== '' ? (Number(rowOrigYr) || rowOrigYr) : (priorOrigYr !== '' ? (Number(priorOrigYr) || priorOrigYr) : ''));

  var rawNameCombined = pickStandingCellServer_(payload.building_name, rowVals ? rowVals[PENDING_COL_.BUILDING_NAME] : '', priorRow ? priorRow[PENDING_COL_.BUILDING_NAME] : '', isVac);
  var rawAltCombined = pickStandingCellServer_(payload.alt_names, rowVals ? rowVals[PENDING_COL_.ALT_NAMES] : '', priorRow ? priorRow[PENDING_COL_.ALT_NAMES] : '', isVac);
  var splitNames = splitBuildingNamesServer_(rawNameCombined, rawAltCombined);

  var submitterStr = rowVals
    ? stripLeadingSheetTick_(rowVals[PENDING_COL_.SUBMITTED_BY])
    : String(payload.submitter_name || payload.submitted_by || opts.defaultSubmitter || opts.authLabel || '');
  var dateStr = (rowVals && stripLeadingSheetTick_(rowVals[PENDING_COL_.SUBMITTED_AT])) ? stripLeadingSheetTick_(rowVals[PENDING_COL_.SUBMITTED_AT]) : new Date().toISOString().slice(0, 10);
  var modNoteStr = String(payload.moderation_note || (rowVals ? stripLeadingSheetTick_(rowVals[PENDING_COL_.MOD_NOTE]) : '') || opts.defaultModerationNote || '');

  var colsAtoR = [
    effectiveStatus,
    /^\d{13}$/.test(opts.targetHcad) ? (SQUOTE_ + opts.targetHcad) : sanitizeSheetFormulaPrefix_(opts.targetHcad),
    sanitizeSheetFormulaPrefix_(pickStandingCellServer_(payload.address, rowVals ? rowVals[PENDING_COL_.ADDRESS] : '', priorRow ? priorRow[PENDING_COL_.ADDRESS] : '', false)),
    resolvedYrCell,
    resolvedOrigYr,
    sanitizeSheetFormulaPrefix_(pickStandingCellServer_(payload.historic_district, rowVals ? rowVals[PENDING_COL_.DISTRICT] : '', priorRow ? priorRow[PENDING_COL_.DISTRICT] : '', false)),
    sanitizeSheetFormulaPrefix_(pickStandingCellServer_(payload.contributing, rowVals ? rowVals[PENDING_COL_.CONTRIBUTING] : '', priorRow ? priorRow[PENDING_COL_.CONTRIBUTING] : '', false)),
    sanitizeSheetFormulaPrefix_(srcType),
    sanitizeSheetFormulaPrefix_(citationStr),
    sanitizeSheetFormulaPrefix_(pickStandingCellServer_(payload.source_url, rowVals ? rowVals[PENDING_COL_.SOURCE_URL] : '', priorRow ? priorRow[PENDING_COL_.SOURCE_URL] : '', isVac)),
    sanitizeSheetFormulaPrefix_(opts.authLabel || ''),
    sanitizeSheetFormulaPrefix_(submitterStr),
    dateStr,
    sanitizeSheetFormulaPrefix_(modNoteStr),
    sanitizeSheetFormulaPrefix_(splitNames.primaryName),
    sanitizeSheetFormulaPrefix_(splitNames.altNames),
    sanitizeSheetFormulaPrefix_(pickStandingCellServer_(payload.bld_style, rowVals ? rowVals[PENDING_COL_.BLD_STYLE] : '', priorRow ? priorRow[PENDING_COL_.BLD_STYLE] : '', isVac)),
    sanitizeSheetFormulaPrefix_(pickStandingCellServer_(payload.architect, rowVals ? rowVals[PENDING_COL_.ARCHITECT] : '', priorRow ? priorRow[PENDING_COL_.ARCHITECT] : '', isVac))
  ];
  return {
    ok: true,
    effectiveStatus: effectiveStatus,
    colsAtoR: colsAtoR,
    geomGeoJsonStr: geomGeoJsonStr
  };
}

function upsertApprovedPendingRow_(ss, env, payload, authLabel) {
  var sheet = ss.getSheetByName('Pending_Submissions') || ss.insertSheet('Pending_Submissions');
  var cleanKey = normalizeHcadKeyServer_(payload.hcad_num || '');
  if (!cleanKey) {
    return { ok: false, error: 'Missing hcad_num for Approved_Edits writeback.' };
  }

  var vals = sheet.getDataRange().getValues();
  var targetRow = 0;
  var lastRow = 1;
  var matchingApprovedRows = [];
  for (var r = 1; r < vals.length; r++) {
    var rStatus = String(vals[r][PENDING_COL_.STATUS] || '').trim().toLowerCase();
    var rKey = normalizeHcadKeyServer_(vals[r][PENDING_COL_.HCAD]);
    if (rKey !== '') {
      lastRow = r + 1;
      if (rKey === cleanKey && rStatus === 'approved') {
        matchingApprovedRows.push(r + 1);
      }
    }
  }
  var priorApprovedRow = matchingApprovedRows.length
    ? vals[matchingApprovedRows[matchingApprovedRows.length - 1] - 1]
    : null;

  var merged = mergeStandingPendingColumnsServer_({
    targetHcad: cleanKey,
    requestedDecision: 'Approved',
    payload: payload,
    rowVals: null,
    priorApprovedRow: priorApprovedRow,
    authLabel: authLabel,
    defaultSourceType: 'Preservation Houston Archival Review',
    defaultModerationNote: 'Approved via Staff In-App Writeback'
  });
  if (!merged.ok) return merged;

  if (merged.effectiveStatus === 'Approved' && matchingApprovedRows.length) {
    targetRow = matchingApprovedRows[matchingApprovedRows.length - 1];
    for (var m = 0; m < matchingApprovedRows.length - 1; m++) {
      sheet.getRange(matchingApprovedRows[m], PENDING_COL_.STATUS + 1, 1, 1).setValues([['Superseded']]);
    }
  }
  var writeRowIdx = targetRow > 0 ? targetRow : (lastRow + 1);
  writePendingRowPreservingFormulas_(sheet, writeRowIdx, merged.colsAtoR, merged.geomGeoJsonStr);
  invalidateCacheKey_(env, 'APPROVED_EDITS_CSV_V1');
  return { ok: true, status: merged.effectiveStatus, rowNumber: writeRowIdx, upserted: targetRow > 0, hcad_num: cleanKey };
}

/* ---------- Decoupled Rolling Google Drive Backup Snapshot ---------- */

function createDriveBackupSnapshot_(env, ss) {
  var nowIso = new Date().toISOString();
  var stamp = nowIso.replace(/[:.]/g, '-');
  var staffSs = openStaffOnlyWorkbookSafe_(env);
  var snapshot = {
    schemaVersion: '1.0',
    createdAt: nowIso,
    monitoringCore: {
      areas: readTableObjects_(ss, TABLE_REGISTRY_.Areas),
      parcels: readTableObjects_(ss, TABLE_REGISTRY_.Parcels),
      decisions: readTableObjects_(ss, TABLE_REGISTRY_.Decisions),
      events: readTableObjects_(ss, TABLE_REGISTRY_.Events),
      watchlistDossiers: readTableObjects_(ss, TABLE_REGISTRY_.Watchlist_Dossiers),
      roles: readTableObjects_(ss, TABLE_REGISTRY_._Monitoring_Roles)
    },
    staffOnly: staffSs ? {
      parcelStrategy: readTableObjects_(staffSs, TABLE_REGISTRY_.Staff_Parcel_Strategy),
      watchedEntities: readTableObjects_(staffSs, TABLE_REGISTRY_.Watched_People_And_Firms)
    } : null
  };
  var serialized = JSON.stringify(snapshot);
  var folderId = getPropString_(env, 'BACKUP_FOLDER_ID');
  if (folderId && env && env.driveApp && typeof env.driveApp.getFolderById === 'function') {
    try {
      var folder = env.driveApp.getFolderById(folderId);
      var fileName = 'atlas_monitoring_backup_' + stamp + '.json';
      folder.createFile(fileName, serialized, 'application/json');
      var filesIter = folder.getFiles();
      var allFiles = [];
      while (filesIter && typeof filesIter.hasNext === 'function' && filesIter.hasNext()) {
        var f = filesIter.next();
        if (String(f.getName() || '').indexOf('atlas_monitoring_backup_') === 0) {
          allFiles.push(f);
        }
      }
      allFiles.sort(function(a, b) {
        var nameA = String(a.getName() || '');
        var nameB = String(b.getName() || '');
        return nameB < nameA ? -1 : (nameB > nameA ? 1 : 0);
      });
      var pruned = 0;
      for (var p = 60; p < allFiles.length; p++) {
        if (typeof allFiles[p].setTrashed === 'function') {
          allFiles[p].setTrashed(true);
          pruned++;
        }
      }
      return { ok: true, target: 'drive_folder', fileName: fileName, prunedCount: pruned, createdAt: nowIso };
    } catch (_driveErr) {}
  }

  // Lossless multi-chunk vault spreadsheet (`BACKUP_VAULT_SHEET_ID`) using SpreadsheetApp scope when Drive folder is unconfigured
  var backupSheetId = getPropString_(env, 'BACKUP_VAULT_SHEET_ID');
  if (backupSheetId && env && env.spreadsheetApp && typeof env.spreadsheetApp.openById === 'function') {
    var vaultSs = env.spreadsheetApp.openById(backupSheetId);
    var logSheet = vaultSs.getSheetByName('Backup_Snapshots') || vaultSs.insertSheet('Backup_Snapshots');
    var vals = logSheet.getDataRange().getValues();
    var chunkSize = 45000;
    var chunks = [];
    for (var ci = 0; ci < serialized.length; ci += chunkSize) {
      var part = serialized.slice(ci, ci + chunkSize);
      chunks.push((part && /^[=+\-@']/.test(part)) ? (SQUOTE_ + part) : part);
    }
    if (!chunks.length) chunks.push('{}');
    var baseHeaders = ['snapshot_id', 'created_at', 'parcel_count', 'dossier_count', 'byte_length', 'chunk_count', 'summary_json'];
    var neededCols = baseHeaders.length + chunks.length;
    var curHeaderCount = vals.length ? vals[0].length : 0;
    if (!vals.length || String(vals[0][0] || '') !== 'snapshot_id' || curHeaderCount < neededCols) {
      var fullHeaders = baseHeaders.slice();
      var maxChunkCols = Math.max(chunks.length, curHeaderCount > baseHeaders.length ? (curHeaderCount - baseHeaders.length) : chunks.length);
      for (var hc = 1; hc <= maxChunkCols; hc++) fullHeaders.push('chunk_' + hc);
      logSheet.getRange(1, 1, 1, fullHeaders.length).setValues([fullHeaders]);
      vals = logSheet.getDataRange().getValues();
    }
    var summaryMeta = JSON.stringify({
      areas: snapshot.monitoringCore.areas.length,
      parcels: snapshot.monitoringCore.parcels.length,
      decisions: snapshot.monitoringCore.decisions.length,
      events: snapshot.monitoringCore.events.length,
      watchlistDossiers: snapshot.monitoringCore.watchlistDossiers.length,
      staffOnlyIncluded: Boolean(snapshot.staffOnly)
    });
    var rowValues = [
      'SNAP_' + stamp,
      nowIso,
      snapshot.monitoringCore.parcels.length,
      snapshot.monitoringCore.watchlistDossiers.length,
      serialized.length,
      chunks.length,
      sanitizeSheetFormulaPrefix_(summaryMeta)
    ].concat(chunks);
    var nextRow = vals.length + 1;
    logSheet.getRange(nextRow, 1, 1, rowValues.length).setValues([rowValues]);
    var prunedRows = 0;
    if (typeof logSheet.getLastRow === 'function' && typeof logSheet.deleteRow === 'function') {
      while (logSheet.getLastRow() > 31) {
        logSheet.deleteRow(2);
        prunedRows++;
      }
    }
    return {
      ok: true,
      target: 'backup_vault_sheet',
      snapshotId: 'SNAP_' + stamp,
      byteLength: serialized.length,
      chunkCount: chunks.length,
      prunedCount: prunedRows,
      createdAt: nowIso
    };
  }
  return { ok: true, target: 'in_place_sheets_only', createdAt: nowIso };
}

/* ---------- Modular HTTP & RPC Action Handlers ---------- */

function handleDoGetRequest_(env, e) {
  // Always evict retired public plat_sync cache key so stale cached rows never survive cutover
  invalidateCacheKey_(env, 'PLAT_SYNC_CSV_V1');
  var feed = (e && e.parameter && e.parameter.feed) ? String(e.parameter.feed).trim().toLowerCase() : '';
  if (feed && feed !== 'approved_edits') {
    return createJsonResponse_(env, {
      ok: false,
      authorized: false,
      error: 'Retired endpoint: internal monitoring state requires authenticated POST pull_monitoring_state.'
    });
  }
  var ss = env.spreadsheetApp.getActiveSpreadsheet();
  var cache = getScriptCacheSafe_(env);
  if (cache) {
    var cachedApp = cache.get('APPROVED_EDITS_CSV_V1');
    if (cachedApp) return createTextResponse_(env, cachedApp, 'CSV');
  }
  var sheet = ss.getSheetByName('Approved_Edits');
  var csv = sheetToCsvText_(sheet);
  if (cache && csv && csv.length <= 95000) {
    try { cache.put('APPROVED_EDITS_CSV_V1', csv, 180); } catch (_e2) {}
  }
  return createTextResponse_(env, csv, 'CSV');
}

function handlePipelineDriveBackupAction_(env, payload) {
  var ssBackup = env.spreadsheetApp.getActiveSpreadsheet();
  var bAuth = resolveMonitoringAuth_(env, ssBackup, payload);
  if (!bAuth.authorized || !bAuth.allowedActions.pipeline_create_drive_backup) {
    return createJsonResponse_(env, { ok: false, authorized: false, error: bAuth.error || 'Unauthorized backup request.' });
  }
  return createJsonResponse_(env, createDriveBackupSnapshot_(env, ssBackup));
}

function handleVerifyAdminAction_(ctx) {
  var vAuth = ctx.auth;
  return createJsonResponse_(ctx.env, {
    ok: true,
    authorized: true,
    version: APPS_SCRIPT_VERSION_,
    email: vAuth.email,
    role: vAuth.role,
    displayLabel: vAuth.displayLabel,
    assignedAreas: vAuth.assignedAreas,
    unresolvedAssignedAreas: vAuth.unresolvedAssignedAreas || [],
    googleClientId: vAuth.googleClientId || '',
    supportsRoamingSync: true,
    supportsPhase1Monitoring: true,
    userState: readUserRoamingState_(ctx.env, ctx.ss, vAuth.email)
  });
}

function handleGetUserStateAction_(ctx) {
  var gAuth = ctx.auth;
  return createJsonResponse_(ctx.env, {
    ok: true,
    authorized: true,
    role: gAuth.role,
    supportsRoamingSync: true,
    email: gAuth.email,
    userState: readUserRoamingState_(ctx.env, ctx.ss, gAuth.email)
  });
}

function handlePutUserStateAction_(ctx) {
  var pAuth = ctx.auth;
  var savedState = writeUserRoamingState_(ctx.env, ctx.ss, pAuth.email, ctx.payload.user_state || {});
  return createJsonResponse_(ctx.env, {
    ok: true,
    authorized: true,
    role: pAuth.role,
    supportsRoamingSync: true,
    email: pAuth.email,
    userState: savedState
  });
}

function handlePullMonitoringStateAction_(ctx) {
  var env = ctx.env;
  var ss = ctx.ss;
  var pullAuth = ctx.auth;
  var areas = readTableObjects_(ss, TABLE_REGISTRY_.Areas);
  var parcels = readTableObjects_(ss, TABLE_REGISTRY_.Parcels);
  var decisions = readTableObjects_(ss, TABLE_REGISTRY_.Decisions);
  var events = readTableObjects_(ss, TABLE_REGISTRY_.Events);
  var rawDossiers = readTableObjects_(ss, TABLE_REGISTRY_.Watchlist_Dossiers);
  var parsedDossiers = [];
  for (var di = 0; di < rawDossiers.length; di++) {
    var dr = rawDossiers[di];
    var dObj = null;
    if (dr.dossier_json) {
      try { dObj = JSON.parse(dr.dossier_json); } catch (_de) { dObj = null; }
    }
    if (dObj && typeof dObj === 'object' && dr.updated_at) {
      dObj.updatedAt = dr.updated_at;
    }
    parsedDossiers.push(dObj || dr);
  }
  var respBody = {
    ok: true,
    authorized: true,
    role: pullAuth.role,
    email: pullAuth.email,
    assignedAreas: pullAuth.assignedAreas,
    areas: areas,
    parcels: parcels,
    decisions: decisions,
    events: events,
    watchlistDossiers: parsedDossiers
  };
  if (pullAuth.actorType === 'staff') {
    var staffSs = openStaffOnlyWorkbookSafe_(env);
    respBody.staffOnly = {
      parcelStrategy: staffSs ? readTableObjects_(staffSs, TABLE_REGISTRY_.Staff_Parcel_Strategy) : [],
      watchedEntities: staffSs ? readTableObjects_(staffSs, TABLE_REGISTRY_.Watched_People_And_Firms) : []
    };
    respBody.pendingModerationCount = countPendingModerationItems_(ss);
  } else if (pullAuth.actorType === 'pipeline') {
    // Pipeline receives watched entity names ONLY for automated sweep matching, never strategy/contact notes!
    var pipeStaffSs = openStaffOnlyWorkbookSafe_(env);
    var rawWatched = pipeStaffSs ? readTableObjects_(pipeStaffSs, TABLE_REGISTRY_.Watched_People_And_Firms) : [];
    respBody.watchedEntitiesForMatching = rawWatched.map(function(w) {
      return {
        entity_id: w.entity_id,
        entity_name: w.entity_name,
        normalized_key: w.normalized_key,
        entity_role: w.entity_role,
        active: w.active
      };
    });
  }
  return createJsonResponse_(env, respBody);
}

function validateParcelDecisionRbac_(env, isStaffActor, payload, patch) {
  for (var sc in STAFF_ONLY_DECISION_COLS_) {
    if (Object.prototype.hasOwnProperty.call(STAFF_ONLY_DECISION_COLS_, sc) &&
        patch[sc] !== undefined && !isStaffActor) {
      return createJsonResponse_(env, {
        ok: false,
        authorized: false,
        forbiddenField: sc,
        error: 'Screener role cannot modify staff-only field: ' + sc
      });
    }
  }
  if (!isStaffActor) {
    if (payload.campus_group_id !== undefined && String(payload.campus_group_id).trim() !== '') {
      return createJsonResponse_(env, {
        ok: false,
        authorized: false,
        forbiddenField: 'campus_group_id',
        error: 'Screener role cannot modify staff-only parcel field: campus_group_id'
      });
    }
    for (var smc in STAFF_ONLY_PARCEL_META_COLS_) {
      if (Object.prototype.hasOwnProperty.call(STAFF_ONLY_PARCEL_META_COLS_, smc) &&
          patch[smc] !== undefined) {
        return createJsonResponse_(env, {
          ok: false,
          authorized: false,
          forbiddenField: smc,
          error: 'Screener role cannot modify staff-only parcel field: ' + smc
        });
      }
    }
    for (var pk in patch) {
      if (!Object.prototype.hasOwnProperty.call(patch, pk) || patch[pk] === undefined) continue;
      if (!SCREENER_WRITABLE_DECISION_COLS_[pk] &&
          !SCREENER_WRITABLE_PARCEL_META_COLS_[pk] &&
          !SCREENER_ALLOWED_ROUTING_PATCH_KEYS_[pk]) {
        return createJsonResponse_(env, {
          ok: false,
          authorized: false,
          forbiddenField: pk,
          error: 'Screener role is not allowed to write field: ' + pk
        });
      }
    }
  }
  if (patch.recommended_outcome !== undefined) {
    var recOutCheck = sanitizeDashesServer_(patch.recommended_outcome).trim().toLowerCase();
    if (!RECOMMENDED_OUTCOMES_[recOutCheck]) {
      return createJsonResponse_(env, {
        ok: false,
        error: 'Invalid recommended_outcome value: ' + String(patch.recommended_outcome)
      });
    }
  }
  return null;
}

function findExistingParcelAndDecision_(ss, parcelId, rawLookupPid) {
  var existingParcels = readTableObjects_(ss, TABLE_REGISTRY_.Parcels);
  var existingDecisions = readTableObjects_(ss, TABLE_REGISTRY_.Decisions);
  var curParcel = null;
  var fallbackParcel = null;
  for (var pi = 0; pi < existingParcels.length; pi++) {
    var exPid = normalizeParcelIdServer_(existingParcels[pi].parcel_id, existingParcels[pi].campus_group_id);
    var exRawPid = normalizeParcelIdServer_(existingParcels[pi].parcel_id, '');
    if (exPid === parcelId) {
      curParcel = existingParcels[pi];
      break;
    }
    if (!fallbackParcel && rawLookupPid && (exPid === rawLookupPid || exRawPid === rawLookupPid)) {
      fallbackParcel = existingParcels[pi];
    }
  }
  if (!curParcel) curParcel = fallbackParcel;

  var decId = 'DEC:' + parcelId;
  var curDec = null;
  var fallbackDec = null;
  for (var dci = 0; dci < existingDecisions.length; dci++) {
    var exDecRow = existingDecisions[dci];
    var exDecPid = normalizeParcelIdServer_(exDecRow.parcel_id, '');
    if (exDecRow.decision_id === decId || exDecPid === parcelId) {
      curDec = exDecRow;
      break;
    }
    if (!fallbackDec && rawLookupPid && (exDecRow.decision_id === ('DEC:' + rawLookupPid) || exDecPid === rawLookupPid)) {
      fallbackDec = exDecRow;
    }
  }
  if (!curDec) curDec = fallbackDec;
  return { decId: decId, curParcel: curParcel, curDec: curDec };
}

function validateScreenerCampusGuard_(env, isStaffActor, parcelId, explicitReplacePid, curParcel, curDec) {
  if (isStaffActor) return null;
  var curCanonicalPid = curParcel
    ? normalizeParcelIdServer_(curParcel.parcel_id, curParcel.campus_group_id)
    : '';
  var curDecPid = curDec ? normalizeParcelIdServer_(curDec.parcel_id, '') : '';
  var touchesCampus =
    parcelId.indexOf('CAMPUS:') === 0 ||
    explicitReplacePid.indexOf('CAMPUS:') === 0 ||
    curCanonicalPid.indexOf('CAMPUS:') === 0 ||
    curDecPid.indexOf('CAMPUS:') === 0;
  if (touchesCampus && (
      !curParcel ||
      curCanonicalPid !== parcelId ||
      (explicitReplacePid && explicitReplacePid !== parcelId) ||
      (curDecPid && curDecPid !== parcelId))) {
    return createJsonResponse_(env, {
      ok: false,
      authorized: false,
      forbiddenField: 'campus_group_id',
      error: 'Screener role cannot create, dismantle, or re-key CAMPUS parcel assemblages.'
    });
  }
  return null;
}

function pickMergedDecisionField_(patchObj, baseD, baseP, key, fallback) {
  if (patchObj && patchObj[key] !== undefined && patchObj[key] !== null) {
    return patchObj[key];
  }
  if (baseD && baseD[key] !== undefined && baseD[key] !== null && String(baseD[key]).trim() !== '') {
    return baseD[key];
  }
  if (baseP && baseP[key] !== undefined && baseP[key] !== null && String(baseP[key]).trim() !== '') {
    return baseP[key];
  }
  return fallback !== undefined ? fallback : '';
}

function pickMergedBoolField_(patchObj, baseD, baseP, key) {
  if (patchObj && patchObj[key] !== undefined && patchObj[key] !== null) {
    return parseMonitoringBoolServer_(patchObj[key]);
  }
  if (baseD && hasExplicitMonitoringBoolServer_(baseD[key])) {
    return parseMonitoringBoolServer_(baseD[key]);
  }
  return parseMonitoringBoolServer_(baseP && baseP[key]);
}

function handleUpsertParcelDecisionAction_(ctx) {
  var env = ctx.env;
  var ss = ctx.ss;
  var payload = ctx.payload;
  var decAuth = ctx.auth;
  var patch = payload.patch || payload.decision || {};
  var isStaffActor = decAuth.actorType === 'staff';
  var rbacErr = validateParcelDecisionRbac_(env, isStaffActor, payload, patch);
  if (rbacErr) return rbacErr;

  var explicitReplacePid = normalizeParcelIdServer_(
    patch.replace_parcel_id || payload.replace_parcel_id || '',
    ''
  );
  var rawLookupPid = normalizeParcelIdServer_(
    patch.replace_parcel_id || payload.replace_parcel_id || patch.parcel_id || payload.parcel_id || '',
    ''
  );
  var parcelId = normalizeParcelIdServer_(patch.parcel_id || payload.parcel_id || '', patch.campus_group_id || payload.campus_group_id || '');
  if (!parcelId) {
    return createJsonResponse_(env, { ok: false, error: 'Missing parcel_id for decision upsert.' });
  }
  if (parcelId.indexOf('CAMPUS:') === 0 && (!rawLookupPid || rawLookupPid === parcelId) && patch.hcad_num) {
    rawLookupPid = normalizeHcadKeyServer_(String(patch.hcad_num).split(/[;|,]/)[0]);
  }
  var areasList = readTableObjects_(ss, TABLE_REGISTRY_.Areas);
  var areasMap = Object.create(null);
  for (var ai = 0; ai < areasList.length; ai++) areasMap[areasList[ai].area_id] = areasList[ai];

  var foundRows = findExistingParcelAndDecision_(ss, parcelId, rawLookupPid);
  var decId = foundRows.decId;
  var curParcel = foundRows.curParcel;
  var curDec = foundRows.curDec;

  var campusErr = validateScreenerCampusGuard_(env, isStaffActor, parcelId, explicitReplacePid, curParcel, curDec);
  if (campusErr) return campusErr;

  var expUpd = String(payload.expected_updated_at || '').trim();
  if (expUpd && curDec && curDec.decided_at && expUpd !== String(curDec.decided_at).trim()) {
    return createJsonResponse_(env, {
      ok: false,
      conflict: true,
      error: 'Parcel decision was updated by another session; reload latest state before saving.',
      currentParcel: curParcel,
      currentDecision: curDec
    });
  }

  var nowIso = nextMonotonicIsoServer_(env, curDec && curDec.decided_at);
  var baseP = curParcel || { parcel_id: parcelId, added_at: nowIso };
  var baseD = curDec || { decision_id: decId, parcel_id: parcelId };
  var staffPatch = isStaffActor ? patch : null;
  var actorLabel = decAuth.displayLabel || (isStaffActor ? 'Preservation Staff' : 'Screener');
  var normBasis = Array.isArray(patch.significance_basis)
    ? patch.significance_basis.join('; ')
    : pickMergedDecisionField_(patch, baseD, baseP, 'significance_basis', '');
  var nextNoHistoricImpact = pickMergedBoolField_(patch, baseD, baseP, 'no_historic_impact');
  var nextThreatCategories = nextNoHistoricImpact
    ? ''
    : normalizeThreatCategoryKeysServer_(
        pickMergedDecisionField_(patch, baseD, baseP, 'threat_categories', '')
      ).join('; ');
  var nextBuildingSummary = sanitizeDashesServer_(
    pickMergedDecisionField_(patch, baseD, baseP, 'building_summary', '')
  ).trim().slice(0, BUILDING_SUMMARY_MAX_CHARS_);
  var nextDesignationNote = sanitizeDashesServer_(
    pickMergedDecisionField_(staffPatch, baseD, baseP, 'designation_note', '')
  ).trim().slice(0, DESIGNATION_NOTE_MAX_CHARS_);
  var nextWaitingStateJson = normalizeWaitingStateJsonServer_(
    pickMergedDecisionField_(patch, baseD, baseP, 'waiting_state_json', '')
  );
  var rawNextRecOut = sanitizeDashesServer_(
    pickMergedDecisionField_(patch, baseD, baseP, 'recommended_outcome', '')
  ).trim().toLowerCase();
  var nextRecOutcome = RECOMMENDED_OUTCOMES_[rawNextRecOut] ? rawNextRecOut : '';

  var nextDec = {
    decision_id: decId,
    parcel_id: parcelId,
    hcad_num: normalizeHcadKeyServer_(pickMergedDecisionField_(patch, baseD, baseP, 'hcad_num', '')),
    latest_app_no: pickMergedDecisionField_(patch, baseD, null, 'latest_app_no', ''),
    latest_cycle_key: pickMergedDecisionField_(patch, baseD, null, 'latest_cycle_key', ''),
    actor_role: decAuth.actorType,
    review_status: pickMergedDecisionField_(patch, baseD, baseP, 'review_status', 'not_reviewed'),
    recommended_significance: pickMergedDecisionField_(patch, baseD, baseP, 'recommended_significance', ''),
    significance_level: pickMergedDecisionField_(staffPatch, baseD, baseP, 'significance_level', ''),
    significance_basis: normBasis,
    contributing_override: pickMergedDecisionField_(staffPatch, baseD, baseP, 'contributing_override', ''),
    integrity: pickMergedDecisionField_(patch, baseD, baseP, 'integrity', ''),
    standing_status: pickMergedDecisionField_(patch, baseD, null, 'standing_status', ''),
    advocacy_status: pickMergedDecisionField_(staffPatch, baseD, baseP, 'advocacy_status', 'monitoring'),
    outcome: pickMergedDecisionField_(staffPatch, baseD, baseP, 'outcome', ''),
    attention_override: pickMergedDecisionField_(staffPatch, baseD, baseP, 'attention_override', ''),
    screening_notes: pickMergedDecisionField_(patch, baseD, null, 'screening_notes', ''),
    story_check_json: typeof patch.story_check_json === 'object' && patch.story_check_json !== null
      ? sanitizeDashesServer_(JSON.stringify(patch.story_check_json))
      : pickMergedDecisionField_(patch, baseD, null, 'story_check_json', ''),
    atlas_writeback_summary: pickMergedDecisionField_(staffPatch, baseD, null, 'atlas_writeback_summary', ''),
    decided_by: actorLabel,
    decided_at: nowIso,
    history_json: '',
    recommended_outcome: nextRecOutcome,
    threat_categories: nextThreatCategories,
    no_historic_impact: nextNoHistoricImpact,
    building_summary: nextBuildingSummary,
    designation_note: nextDesignationNote,
    waiting_state_json: nextWaitingStateJson
  };

  var histList = [];
  if (baseD.history_json) {
    try {
      var ph = JSON.parse(baseD.history_json);
      if (Array.isArray(ph)) histList = ph;
      else if (ph && Array.isArray(ph.entries)) histList = ph.entries;
    } catch (_he) {}
  }
  histList.push({
    at: nowIso,
    role: decAuth.actorType,
    by: actorLabel,
    review_status: nextDec.review_status,
    recommended_significance: nextDec.recommended_significance,
    recommended_outcome: nextDec.recommended_outcome,
    significance_level: nextDec.significance_level,
    advocacy_status: nextDec.advocacy_status,
    outcome: nextDec.outcome,
    note: String(nextDec.screening_notes || '').slice(0, 280)
  });
  nextDec.history_json = compactHistoryJsonServer_(histList, SAFE_SHEET_CELL_CHAR_LIMIT_);

  var nextParcel = {};
  for (var bk in baseP) { if (Object.prototype.hasOwnProperty.call(baseP, bk)) nextParcel[bk] = baseP[bk]; }
  var screenerMetaCols = Object.keys(SCREENER_WRITABLE_PARCEL_META_COLS_);
  var staffMetaCols = Object.keys(STAFF_ONLY_PARCEL_META_COLS_);
  var allowedMetaCols = isStaffActor ? screenerMetaCols.concat(staffMetaCols) : screenerMetaCols;
  for (var mi = 0; mi < allowedMetaCols.length; mi++) {
    var mc = allowedMetaCols[mi];
    if (patch[mc] !== undefined) {
      nextParcel[mc] = patch[mc];
    }
  }
  nextParcel.parcel_id = parcelId;
  if (nextParcel.hcad_num) {
    nextParcel.hcad_num = normalizeHcadKeyServer_(nextParcel.hcad_num);
  }
  if (parcelId.indexOf('CAMPUS:') === 0) {
    nextParcel.campus_group_id = parcelId;
  }
  var parcelReplaceMap = {};
  if (curParcel && curParcel.parcel_id && curParcel.parcel_id !== parcelId) {
    parcelReplaceMap[parcelId] = curParcel.parcel_id;
  }
  var decisionReplaceMap = {};
  if (curDec && curDec.decision_id && curDec.decision_id !== decId) {
    decisionReplaceMap[decId] = curDec.decision_id;
  }
  nextParcel.review_status = nextDec.review_status;
  nextParcel.recommended_significance = nextDec.recommended_significance;
  nextParcel.recommended_outcome = nextDec.recommended_outcome;
  nextParcel.significance_level = nextDec.significance_level;
  nextParcel.significance_basis = nextDec.significance_basis;
  nextParcel.contributing_override = nextDec.contributing_override;
  nextParcel.integrity = nextDec.integrity;
  nextParcel.advocacy_status = nextDec.advocacy_status;
  nextParcel.outcome = nextDec.outcome;
  nextParcel.attention_override = nextDec.attention_override;
  nextParcel.threat_categories = nextDec.threat_categories;
  nextParcel.no_historic_impact = nextDec.no_historic_impact;
  nextParcel.building_summary = nextDec.building_summary;
  nextParcel.designation_note = nextDec.designation_note;
  nextParcel.waiting_state_json = nextDec.waiting_state_json;
  var rawProt = String(nextParcel.protection_level || '').trim().toLowerCase();
  nextParcel.protection_level = (rawProt === 'binding' || rawProt === 'limited' || rawProt === 'none')
    ? rawProt
    : classifyProtectionServer_(nextParcel.designation_summary || '');
  if (!curParcel && patch.threat_stage === undefined && nextDec.latest_app_no) {
    nextParcel.threat_stage = 3;
  }
  nextParcel.threat_stage = normalizeParcelThreatStageServer_(nextParcel);
  // When patch.replace_area_ids === true, resolveMergedAreaIdsServer_ suppresses both
  // baseP.area_ids and baseP.subdivision_name so exiting a Priority Area recomputes strictly
  // from patch.area_ids, patch.super_neighborhood/neighborhood, and patch.subdivision_name.
  nextParcel.area_ids = resolveMergedAreaIdsServer_({
    existingAreaIds: baseP.area_ids,
    patchAreaIds: patch.area_ids,
    superNeighborhood: patch.super_neighborhood || patch.neighborhood || '',
    existingSubdivisionName: baseP.subdivision_name || '',
    patchSubdivisionName: patch.subdivision_name || '',
    areasById: areasMap,
    preserveExistingOverPatch: false,
    replaceAreaIds: patch.replace_area_ids === true
  });
  var asOfYmd = String(payload.as_of_date_cst || toChicagoYmdServer_(env.nowMs ? env.nowMs() : null)).trim();
  var nextHearingYmd = String(patch.next_hearing_date_cst || payload.next_hearing_date_cst || '').trim();
  nextParcel.contributing_status = computeContributingServer_(nextParcel, areasMap);
  nextParcel.attention_level = computeAttentionServer_(nextParcel, areasMap, asOfYmd, nextHearingYmd);
  nextParcel.added_at = baseP.added_at || nowIso;
  nextParcel.updated_by = actorLabel;
  nextParcel.updated_at = nowIso;

  upsertTableObjectsBatch_(ss, TABLE_REGISTRY_.Parcels, [nextParcel], { replacePkByPk: parcelReplaceMap });
  upsertTableObjectsBatch_(ss, TABLE_REGISTRY_.Decisions, [nextDec], { replacePkByPk: decisionReplaceMap });

  return createJsonResponse_(env, {
    ok: true,
    authorized: true,
    role: decAuth.role,
    parcel: nextParcel,
    decision: nextDec
  });
}

function handleDismissScreenerSuggestionAction_(ctx) {
  var env = ctx.env;
  var ss = ctx.ss;
  var payload = ctx.payload || {};
  var decAuth = ctx.auth;
  if (!decAuth || decAuth.actorType !== 'staff') {
    return createJsonResponse_(env, {
      ok: false,
      authorized: false,
      error: 'Dismissing a Screener suggestion requires verified Staff authorization.'
    });
  }
  var patchObj = payload.patch || payload.decision || {};
  var parcelId = normalizeParcelIdServer_(
    payload.parcel_id || patchObj.parcel_id || '',
    payload.campus_group_id || patchObj.campus_group_id || ''
  );
  if (!parcelId) {
    return createJsonResponse_(env, { ok: false, error: 'Missing parcel_id for Screener suggestion dismissal.' });
  }
  var lookupPid = normalizeParcelIdServer_(
    payload.lookup_parcel_id || payload.hcad_num || patchObj.hcad_num || '',
    ''
  ) || parcelId;
  var foundRows = findExistingParcelAndDecision_(ss, parcelId, lookupPid);
  var decId = foundRows.decId;
  var curParcel = foundRows.curParcel;
  var curDec = foundRows.curDec;
  if (!curParcel && !curDec) {
    return createJsonResponse_(env, { ok: false, error: 'Parcel record not found for Screener suggestion dismissal.' });
  }
  var expUpd = String(payload.expected_updated_at || '').trim();
  if (expUpd && curDec && curDec.decided_at && expUpd !== String(curDec.decided_at).trim()) {
    return createJsonResponse_(env, {
      ok: false,
      conflict: true,
      error: 'Parcel decision was updated by another session; reload latest state before dismissing.',
      currentParcel: curParcel,
      currentDecision: curDec
    });
  }

  var nowIso = nextMonotonicIsoServer_(env, curDec && curDec.decided_at);
  var baseP = curParcel || { parcel_id: parcelId, added_at: nowIso };
  var baseD = curDec || { decision_id: decId, parcel_id: parcelId };
  var actorLabel = resolveActorDisplayLabel_(decAuth.displayLabel, decAuth.email, 'staff');

  var prevRecOutcome = sanitizeDashesServer_(baseD.recommended_outcome || baseP.recommended_outcome || '').trim();
  var prevRecSig = sanitizeDashesServer_(baseD.recommended_significance || baseP.recommended_significance || '').trim();
  var prevReviewStatus = sanitizeDashesServer_(baseD.review_status || baseP.review_status || 'not_reviewed').trim() || 'not_reviewed';
  var previousRecommendation = {
    recommended_outcome: prevRecOutcome,
    recommended_significance: prevRecSig,
    review_status: prevReviewStatus
  };

  var existingSig = sanitizeDashesServer_(baseD.significance_level || baseP.significance_level || '').trim();
  var existingOutcome = sanitizeDashesServer_(baseD.outcome || baseP.outcome || '').trim();
  var existingAdv = sanitizeDashesServer_(baseD.advocacy_status || baseP.advocacy_status || '').trim().toLowerCase();
  var existingAttnOverride = sanitizeDashesServer_(baseD.attention_override || baseP.attention_override || '').trim();
  var hasStaffConfirmation = Boolean(
    existingSig ||
    existingOutcome ||
    existingAttnOverride ||
    (existingAdv && existingAdv !== 'monitoring')
  );
  var nextReviewStatus = hasStaffConfirmation ? 'assessed' : 'not_reviewed';

  var nextDec = {};
  for (var dk in baseD) {
    if (Object.prototype.hasOwnProperty.call(baseD, dk)) nextDec[dk] = baseD[dk];
  }
  nextDec.decision_id = decId;
  nextDec.parcel_id = parcelId;
  nextDec.hcad_num = normalizeHcadKeyServer_(baseD.hcad_num || baseP.hcad_num || '');
  nextDec.actor_role = 'staff';
  nextDec.review_status = nextReviewStatus;
  nextDec.recommended_outcome = '';
  nextDec.recommended_significance = '';
  nextDec.decided_by = actorLabel;
  nextDec.decided_at = nowIso;

  var histList = [];
  if (baseD.history_json) {
    try {
      var ph = JSON.parse(baseD.history_json);
      if (Array.isArray(ph)) histList = ph;
      else if (ph && Array.isArray(ph.entries)) histList = ph.entries;
    } catch (_he) {}
  }
  histList.push({
    at: nowIso,
    role: 'staff',
    by: actorLabel,
    action: 'dismiss_screener_suggestion',
    dismissed_outcome: prevRecOutcome,
    dismissed_significance: prevRecSig,
    review_status: nextReviewStatus,
    significance_level: existingSig,
    advocacy_status: baseD.advocacy_status || baseP.advocacy_status || 'monitoring',
    outcome: existingOutcome
  });
  nextDec.history_json = compactHistoryJsonServer_(histList, SAFE_SHEET_CELL_CHAR_LIMIT_);

  var areasList = readTableObjects_(ss, TABLE_REGISTRY_.Areas);
  var areasMap = Object.create(null);
  for (var ai = 0; ai < areasList.length; ai++) areasMap[areasList[ai].area_id] = areasList[ai];

  var nextParcel = {};
  for (var pk in baseP) {
    if (Object.prototype.hasOwnProperty.call(baseP, pk)) nextParcel[pk] = baseP[pk];
  }
  nextParcel.parcel_id = parcelId;
  nextParcel.review_status = nextReviewStatus;
  nextParcel.recommended_outcome = '';
  nextParcel.recommended_significance = '';
  nextParcel.contributing_status = computeContributingServer_(nextParcel, areasMap);
  var asOfYmd = String(payload.as_of_date_cst || toChicagoYmdServer_(env.nowMs ? env.nowMs() : null)).trim();
  nextParcel.attention_level = computeAttentionServer_(nextParcel, areasMap, asOfYmd, '');
  nextParcel.added_at = baseP.added_at || nowIso;
  nextParcel.updated_by = actorLabel;
  nextParcel.updated_at = nowIso;

  upsertTableObjectsBatch_(ss, TABLE_REGISTRY_.Parcels, [nextParcel]);
  upsertTableObjectsBatch_(ss, TABLE_REGISTRY_.Decisions, [nextDec]);

  return createJsonResponse_(env, {
    ok: true,
    authorized: true,
    role: decAuth.role,
    parcel: nextParcel,
    decision: nextDec,
    previousRecommendation: previousRecommendation
  });
}

/* ---------- Human-Editable Admin Hub Sheet UX Formatter & Custom Menu (v14) ---------- */

var ADMIN_HUB_HUMAN_SHEET_SPECS_ = [
  {
    sheetName: 'Admin_Hub_&_Quick_Filter',
    tabColor: '#8ea96d',
    alwaysVisible: true,
    preserveLayout: true
  },
  {
    sheetName: '_Monitoring_Roles',
    tabColor: '#2f5d8a',
    freezeRows: 1,
    headerBg: '#1e2b38',
    headerFg: '#ffffff',
    columns: {
      email: {
        width: 260,
        note: 'Authorized Google account email (lowercase). Required to sign in.'
      },
      role: {
        width: 115,
        validation: { type: 'list', values: ['staff', 'screener'], strict: true },
        note: 'staff = full Staff access & decision confirmation; screener = area-scoped suggestions only.'
      },
      assigned_areas: {
        width: 300,
        validation: { type: 'range', formula: '=Areas!$B$2:$B', strict: false },
        note: 'Choose readable Area Names from the Areas tab dropdown (or use Atlas Admin -> Open Area Checkboxes Sidebar (Optional)). Leave blank for all areas.'
      },
      display_label: {
        width: 175,
        note: 'Short display name shown in history and blue suggestion banners (falls back to email prefix if blank).'
      },
      active: {
        width: 85,
        validation: { type: 'checkbox' },
        note: 'Checked = sign-in enabled. Blank or unchecked = access blocked (fail-closed).'
      },
      updated_at: {
        width: 175,
        note: 'Auto-managed UTC timestamp (leave blank when adding a new user).'
      }
    },
    conditionalFormats: [
      { header: 'role', type: 'TEXT_EQ', value: 'staff', bg: '#e3ecf5', fg: '#1e3a5f', bold: true },
      { header: 'role', type: 'TEXT_EQ', value: 'screener', bg: '#fef3c7', fg: '#78350f', bold: true },
      { header: 'active', type: 'TEXT_EQ', value: 'TRUE', bg: '#e1f3e8', fg: '#1b6e3d', bold: true },
      { header: 'active', type: 'TEXT_EQ', value: 'FALSE', bg: '#f8e4e2', fg: '#b3261e', bold: true }
    ]
  },
  {
    sheetName: 'Areas',
    tabColor: '#3d85c6',
    freezeRows: 1,
    headerBg: '#1e2b38',
    headerFg: '#ffffff',
    columns: {
      area_id: {
        width: 220,
        note: 'Stable canonical ID (e.g., area:priority:fifth_ward). Do not rename existing IDs.'
      },
      name: {
        width: 220,
        note: 'Human-readable Area Name referenced by _Monitoring_Roles.assigned_areas dropdowns.'
      },
      area_type: {
        width: 165,
        validation: { type: 'list', values: ['neighborhood', 'historic_subdivision', 'corridor'], strict: true },
        note: 'Geographic classification: neighborhood, historic_subdivision, or corridor.'
      },
      priority_status: {
        width: 135,
        validation: { type: 'list', values: ['priority', 'candidate', 'standard'], strict: true },
        note: 'priority = elevated screening attention; candidate = tracked emerging area; standard = baseline.'
      },
      age_rule_cutoff_year: {
        width: 145,
        note: 'Standing building age cutoff year for screening alerts (default 1976).'
      },
      dev_period_start: { width: 125, note: 'Historical development period start year (optional).' },
      dev_period_end: { width: 125, note: 'Historical development period end year (optional).' },
      dev_period_confidence: {
        width: 155,
        validation: { type: 'list', values: ['high', 'moderate', 'low'], strict: true },
        note: 'Confidence in the recorded development period dates.'
      },
      assigned_screeners: {
        width: 260,
        validation: { type: 'range', formula: '=_Monitoring_Roles!$A$2:$A', strict: false },
        note: 'Optional screener emails assigned to this area (references _Monitoring_Roles!A2:A).'
      },
      local_partners: { width: 220, note: 'Neighborhood associations or local preservation contacts.' },
      notes: { width: 320, note: 'Context notes for Staff and Screeners.' },
      updated_at: { width: 170, note: 'Auto-managed UTC timestamp.' }
    },
    conditionalFormats: [
      { header: 'priority_status', type: 'TEXT_EQ', value: 'priority', bg: '#fef3c7', fg: '#78350f', bold: true },
      { header: 'priority_status', type: 'TEXT_EQ', value: 'candidate', bg: '#e3ecf5', fg: '#1e3a5f', bold: true },
      { header: 'priority_status', type: 'TEXT_EQ', value: 'standard', bg: '#edf1f3', fg: '#4c5760', bold: false }
    ]
  },
  {
    sheetName: 'Pending_Submissions',
    tabColor: '#f1c232',
    preserveLayout: true,
    columns: {
      Status: {
        validation: { type: 'list', values: ['Pending', 'Approved', 'Needs Info', 'On Hold', 'Duplicate', 'Rejected'], strict: false },
        note: 'Moderation status. Set to Approved to publish into Approved_Edits.'
      },
      status: {
        validation: { type: 'list', values: ['Pending', 'Approved', 'Needs Info', 'On Hold', 'Duplicate', 'Rejected'], strict: false },
        note: 'Moderation status. Set to Approved to publish into Approved_Edits.'
      },
      District_Status: {
        validation: { type: 'list', values: ['Contributing', 'Non-Contributing', 'Protected Landmark', 'Landmark', 'Outside Historic District'], strict: false },
        note: 'Historic designation status for the submitted parcel.'
      },
      contributing: {
        validation: { type: 'list', values: ['Contributing', 'Non-Contributing', 'Protected Landmark', 'Landmark', 'Outside Historic District'], strict: false },
        note: 'Historic designation status for the submitted parcel.'
      }
    }
  },
  {
    sheetName: 'Field_Surveys',
    tabColor: '#e69138',
    preserveLayout: true,
    columns: {
      Status: {
        validation: { type: 'list', values: ['Pending', 'Approved', 'Needs Info', 'On Hold', 'Duplicate', 'Rejected'], strict: false },
        note: 'Review status for Walk-the-Block field survey observations.'
      },
      status: {
        validation: { type: 'list', values: ['Pending', 'Approved', 'Needs Info', 'On Hold', 'Duplicate', 'Rejected'], strict: false },
        note: 'Review status for Walk-the-Block field survey observations.'
      }
    }
  },
  {
    sheetName: 'Missing_Landmark_PDFs_TPIA',
    tabColor: '#cc4125',
    preserveLayout: true,
    columns: {
      Status: {
        validation: { type: 'list', values: ['Needs TPIA Request', 'Requested from HPO', 'PDF Received', 'Ingested into Atlas', 'On Hold'], strict: false },
        note: 'TPIA request progress for missing City of Houston landmark designation PDFs.'
      },
      status: {
        validation: { type: 'list', values: ['Needs TPIA Request', 'Requested from HPO', 'PDF Received', 'Ingested into Atlas', 'On Hold'], strict: false },
        note: 'TPIA request progress for missing City of Houston landmark designation PDFs.'
      }
    }
  },
  {
    sheetName: '1927_Cutoff_Triage',
    tabColor: '#d97706',
    preserveLayout: true
  },
  {
    sheetName: 'Historical_Audit_Queue',
    tabColor: '#b45309',
    preserveLayout: true
  },
  {
    sheetName: 'HAHC_Landmark_Candidates',
    tabColor: '#0f766e',
    preserveLayout: true
  },
  {
    sheetName: 'Good_Brick_Awards',
    tabColor: '#b45f06',
    preserveLayout: true,
    columns: {
      award_year: { note: 'Calendar year the Good Brick Award was presented.' },
      project_name: { note: 'Official Good Brick Award project or building name.' },
      address: { note: 'Street address in Houston.' }
    }
  },
  {
    sheetName: 'Building_Photos',
    tabColor: '#8e7cc3',
    preserveLayout: true,
    columns: {
      hcad_num: { note: '13-digit Harris County Appraisal District account number.' },
      photo_year: { note: 'Approximate or exact year the photograph was taken.' },
      image_url: { note: 'Direct HTTPS image URL (leave formula column L untouched).' }
    }
  },
  {
    sheetName: 'Lost_Houston_Catalog',
    tabColor: '#674ea7',
    preserveLayout: true
  }
];

var ADMIN_HUB_MACHINE_TABS_ = [
  'Parcels',
  'Decisions',
  'Events',
  'Watchlist_Dossiers',
  'Plat_&_Watchlist_Sync',
  'PC_Agenda_Current_Cycle',
  '_Staff_User_State',
  '_CityDir_Batch_Archive',
  'Backup_Snapshots',
  'Instructions_&_Apps_Script',
  'Approved_Edits'
];

function trySheetOp_(report, contextLabel, fn) {
  try {
    fn();
    return true;
  } catch (err) {
    if (report && Array.isArray(report.warnings)) {
      report.warnings.push(contextLabel + ': ' + String(err));
    }
    return false;
  }
}

function coerceCheckboxColumnBooleans_(sheetCtx, colPos, colName) {
  var sh = sheetCtx.sh;
  var vals = sheetCtx.vals;
  if (!vals || vals.length <= 1 || typeof sh.getRange !== 'function') return;
  var coerced = [];
  var anyCoerced = false;
  for (var rIdx = 1; rIdx < vals.length; rIdx++) {
    var rawCell = vals[rIdx][colPos - 1];
    if ((typeof rawCell === 'string' && rawCell.trim() !== '') || typeof rawCell === 'number') {
      var parsedBool = parseSheetBooleanCell_(rawCell);
      if (parsedBool !== null) {
        coerced.push([parsedBool]);
        anyCoerced = true;
      } else {
        coerced.push([rawCell]);
      }
    } else {
      coerced.push([rawCell]);
    }
  }
  if (anyCoerced) {
    trySheetOp_(sheetCtx.report, sheetCtx.sheetName + '.' + colName + ' coerceBooleans', function() {
      sh.getRange(2, colPos, coerced.length, 1).setValues(coerced);
    });
  }
}

var FIRST_DATA_ROW_ = 2;

function normalizeRangeFormulaTarget_(formulaRef) {
  var clean = String(formulaRef || '').trim().replace(/^=/, '');
  var bangIdx = clean.indexOf('!');
  if (bangIdx <= 0) return null;
  var sheetName = clean.slice(0, bangIdx).replace(/^'+|'+$/g, '').trim().toLowerCase();
  var a1Part = clean.slice(bangIdx + 1).replace(/\$/g, '').trim().toUpperCase();
  if (!sheetName || !a1Part) return null;
  var openColMatch = /^([A-Z]+)(\d+):([A-Z]+)$/.exec(a1Part);
  return {
    sheetName: sheetName,
    a1: a1Part,
    openCol: openColMatch
      ? { startCol: openColMatch[1], startRow: Number(openColMatch[2]), endCol: openColMatch[3] }
      : null
  };
}

function isMatchingA1RangeNotation_(actualA1, expectedTarget, rangeSheet) {
  if (actualA1 === expectedTarget.a1) return true;
  if (!expectedTarget.openCol) return false;
  // In live Google Apps Script, Range.getA1Notation() on an open-ended column validation
  // such as Areas!$B$2:$B returns bounded row notation (e.g. B2:B1000 matching sheet.getMaxRows()).
  var bounded = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(actualA1);
  if (!bounded) return false;
  var oc = expectedTarget.openCol;
  if (bounded[1] !== oc.startCol || Number(bounded[2]) !== oc.startRow || bounded[3] !== oc.endCol) {
    return false;
  }
  var endRow = Number(bounded[4]);
  var minEndRow = (rangeSheet && typeof rangeSheet.getMaxRows === 'function')
    ? Number(rangeSheet.getMaxRows() || 0)
    : oc.startRow;
  return endRow >= Math.max(oc.startRow, minEndRow);
}

function isMatchingValueInRangeDv_(cellDv, expectedTarget) {
  if (!cellDv || typeof cellDv.getCriteriaType !== 'function') return false;
  if (String(cellDv.getCriteriaType() || '') !== 'VALUE_IN_RANGE') return false;
  // Minimal unit mocks without getCriteriaValues() still preserve VALUE_IN_RANGE semantics;
  // live Google Apps Script always exposes getCriteriaValues() -> [Range].
  if (!expectedTarget || typeof cellDv.getCriteriaValues !== 'function') return true;
  try {
    var critVals = cellDv.getCriteriaValues();
    var critRange = Array.isArray(critVals) && critVals.length > 0 ? critVals[0] : null;
    if (!critRange) return false;
    var rSheet = typeof critRange.getSheet === 'function' ? critRange.getSheet() : null;
    var rSheetName = rSheet && typeof rSheet.getName === 'function'
      ? String(rSheet.getName() || '').trim().toLowerCase()
      : '';
    var rA1 = typeof critRange.getA1Notation === 'function'
      ? String(critRange.getA1Notation() || '').replace(/\$/g, '').trim().toUpperCase()
      : '';
    if (!rSheetName && !rA1) return true;
    return rSheetName === expectedTarget.sheetName && isMatchingA1RangeNotation_(rA1, expectedTarget, rSheet);
  } catch (_e) {
    return false;
  }
}

function groupContiguousOffsets_(offsets) {
  var spans = [];
  if (!Array.isArray(offsets) || offsets.length === 0) return spans;
  var start = offsets[0];
  var end = offsets[0];
  for (var i = 1; i < offsets.length; i++) {
    if (offsets[i] === end + 1) {
      end = offsets[i];
    } else {
      spans.push({ start: start, end: end });
      start = offsets[i];
      end = offsets[i];
    }
  }
  spans.push({ start: start, end: end });
  return spans;
}

function repairRangeValidationPreservingMultiSelect_(sheetCtx, colPos, targetRange, valSpec) {
  var sh = sheetCtx.sh;
  var expectedTarget = normalizeRangeFormulaTarget_(valSpec.formula);
  var rawMatrix = null;
  if (typeof targetRange.getDataValidations === 'function') {
    rawMatrix = targetRange.getDataValidations();
  } else if (typeof targetRange.getDataValidation === 'function') {
    var singleDv = targetRange.getDataValidation();
    rawMatrix = singleDv ? [[singleDv]] : [];
  }
  var totalRows = sheetCtx.dataRowCount;
  var templateOffset = -1;
  var templateDv = null;
  var missingOffsets = [];
  if (Array.isArray(rawMatrix) && rawMatrix.length > 0) {
    for (var rIdx = 0; rIdx < totalRows; rIdx++) {
      var rowEntry = rIdx < rawMatrix.length ? rawMatrix[rIdx] : null;
      var cellDv = Array.isArray(rowEntry) ? rowEntry[0] : rowEntry;
      if (isMatchingValueInRangeDv_(cellDv, expectedTarget)) {
        if (templateOffset === -1) {
          templateOffset = rIdx;
          templateDv = cellDv;
        }
      } else {
        missingOffsets.push(rIdx);
      }
    }
  }
  if (templateOffset === -1) {
    return false;
  }
  if (missingOffsets.length === 0) {
    return true;
  }
  var copyPasteType = sheetCtx.spApp && sheetCtx.spApp.CopyPasteType ? sheetCtx.spApp.CopyPasteType : null;
  var templateCell = sh.getRange(FIRST_DATA_ROW_ + templateOffset, colPos, 1, 1);
  var spans = groupContiguousOffsets_(missingOffsets);
  for (var sIdx = 0; sIdx < spans.length; sIdx++) {
    var sp = spans[sIdx];
    var missRange = sh.getRange(FIRST_DATA_ROW_ + sp.start, colPos, sp.end - sp.start + 1, 1);
    if (
      copyPasteType &&
      copyPasteType.PASTE_DATA_VALIDATION &&
      templateCell &&
      typeof templateCell.copyTo === 'function'
    ) {
      templateCell.copyTo(missRange, copyPasteType.PASTE_DATA_VALIDATION, false);
    } else if (templateDv && typeof missRange.setDataValidation === 'function') {
      missRange.setDataValidation(templateDv);
    }
  }
  sheetCtx.report.validationsApplied++;
  return true;
}

function applyColumnUxSpec_(sheetCtx, colPos, colName, cSpec) {
  var sh = sheetCtx.sh;
  if (cSpec.width && typeof sh.setColumnWidth === 'function') {
    trySheetOp_(sheetCtx.report, sheetCtx.sheetName + '.' + colName + ' setColumnWidth', function() {
      sh.setColumnWidth(colPos, cSpec.width);
    });
  }
  if (cSpec.note && typeof sh.getRange === 'function') {
    trySheetOp_(sheetCtx.report, sheetCtx.sheetName + '.' + colName + ' setNote', function() {
      var hdrCell = sh.getRange(1, colPos);
      if (typeof hdrCell.setNote === 'function') {
        hdrCell.setNote(cSpec.note);
        sheetCtx.report.notesApplied++;
      }
    });
  }
  if (sheetCtx.dataRowCount < 1 || !cSpec.validation || !sheetCtx.newDvFn || typeof sh.getRange !== 'function') return;
  var valSpec = cSpec.validation;
  if (valSpec.type === 'checkbox') {
    coerceCheckboxColumnBooleans_(sheetCtx, colPos, colName);
  }
  trySheetOp_(sheetCtx.report, sheetCtx.sheetName + '.' + colName, function() {
    var targetRange = sh.getRange(FIRST_DATA_ROW_, colPos, sheetCtx.dataRowCount, 1);
    var dvBuilder = sheetCtx.newDvFn();
    var ruleBuilt = null;
    if (valSpec.type === 'checkbox' && typeof dvBuilder.requireCheckbox === 'function') {
      ruleBuilt = dvBuilder.requireCheckbox().setAllowInvalid(false).build();
    } else if (valSpec.type === 'list' && typeof dvBuilder.requireValueInList === 'function') {
      ruleBuilt = dvBuilder
        .requireValueInList(valSpec.values, true)
        .setAllowInvalid(!valSpec.strict)
        .build();
    } else if (valSpec.type === 'range' && typeof dvBuilder.requireValueInRange === 'function') {
      // Preserve intact UI-enabled multi-select chip dropdowns matching valSpec.formula while
      // still repairing missing rows (past Row 200 or cleared mid-column) or mis-targeted rules.
      if (repairRangeValidationPreservingMultiSelect_(sheetCtx, colPos, targetRange, valSpec)) {
        return;
      }
      var rangeRef = resolveA1SheetRange_(sheetCtx.ss, valSpec.formula);
      if (rangeRef) {
        ruleBuilt = dvBuilder
          .requireValueInRange(rangeRef, true)
          .setAllowInvalid(!valSpec.strict)
          .build();
      }
    }
    if (ruleBuilt && typeof targetRange.setDataValidation === 'function') {
      targetRange.setDataValidation(ruleBuilt);
      sheetCtx.report.validationsApplied++;
    }
  });
}

function applySheetConditionalFormats_(sheetCtx, spec, colIndexByName) {
  var sh = sheetCtx.sh;
  if (
    sheetCtx.dataRowCount < 1 ||
    !Array.isArray(spec.conditionalFormats) ||
    !spec.conditionalFormats.length ||
    !sheetCtx.newCfFn ||
    typeof sh.setConditionalFormatRules !== 'function'
  ) {
    return;
  }
  var nextRules = [];
  for (var fi = 0; fi < spec.conditionalFormats.length; fi++) {
    var cf = spec.conditionalFormats[fi];
    var cfCol = colIndexByName[cf.header];
    if (!cfCol) continue;
    trySheetOp_(sheetCtx.report, spec.sheetName + ' CF(' + cf.header + ')', function() {
      var cfRange = sh.getRange(2, cfCol, sheetCtx.dataRowCount, 1);
      var builder = sheetCtx.newCfFn().setRanges([cfRange]);
      if (cf.type === 'TEXT_EQ' && typeof builder.whenTextEqualTo === 'function') {
        builder = builder.whenTextEqualTo(cf.value);
      } else if (cf.type === 'TEXT_CONTAINS' && typeof builder.whenTextContains === 'function') {
        builder = builder.whenTextContains(cf.value);
      }
      if (cf.bg && typeof builder.setBackground === 'function') builder = builder.setBackground(cf.bg);
      if (cf.fg && typeof builder.setFontColor === 'function') builder = builder.setFontColor(cf.fg);
      if (cf.bold !== undefined && typeof builder.setBold === 'function') builder = builder.setBold(Boolean(cf.bold));
      nextRules.push(builder.build());
    });
  }
  if (nextRules.length) {
    trySheetOp_(sheetCtx.report, spec.sheetName + ' setConditionalFormatRules', function() {
      sh.setConditionalFormatRules(nextRules);
      sheetCtx.report.conditionalRulesApplied += nextRules.length;
    });
  }
}

function applyHumanSheetUxFormatting_(ss, env) {
  var report = {
    ok: true,
    revealedTabs: [],
    hiddenTabs: [],
    formattedTabs: [],
    validationsApplied: 0,
    notesApplied: 0,
    conditionalRulesApplied: 0,
    warnings: []
  };
  if (!ss || typeof ss.getSheetByName !== 'function') {
    report.ok = false;
    report.warnings.push('No active spreadsheet available.');
    return report;
  }

  var spApp = (env && env.spreadsheetApp) || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp : null);
  var newDvFn = spApp && typeof spApp.newDataValidation === 'function' ? function() { return spApp.newDataValidation(); } : null;
  var newCfFn = spApp && typeof spApp.newConditionalFormatRule === 'function' ? function() { return spApp.newConditionalFormatRule(); } : null;

  // Phase 1: Reveal and color all human-editable tabs FIRST so hiding machine tabs can never fail on last-visible-sheet.
  var visibleHumanCount = 0;
  for (var hi = 0; hi < ADMIN_HUB_HUMAN_SHEET_SPECS_.length; hi++) {
    var spec = ADMIN_HUB_HUMAN_SHEET_SPECS_[hi];
    var sh = ss.getSheetByName(spec.sheetName);
    if (!sh) continue;
    var showOk = true;
    if (typeof sh.showSheet === 'function') {
      showOk = trySheetOp_(report, spec.sheetName + ' showSheet', function() {
        sh.showSheet();
      });
    }
    var isConfirmedVisible = typeof sh.isSheetHidden === 'function'
      ? !sh.isSheetHidden()
      : showOk;
    if (isConfirmedVisible) {
      report.revealedTabs.push(spec.sheetName);
      visibleHumanCount++;
    }
    if (spec.tabColor && typeof sh.setTabColor === 'function') {
      trySheetOp_(report, spec.sheetName + ' setTabColor', function() {
        sh.setTabColor(spec.tabColor);
      });
    }
    var vals = typeof sh.getDataRange === 'function' ? sh.getDataRange().getValues() : [];
    var headerRow = (vals && vals.length && Array.isArray(vals[0])) ? vals[0] : [];
    var maxRows = typeof sh.getMaxRows === 'function' ? sh.getMaxRows() : Math.max(vals.length, 200);
    var dataRowCount = maxRows >= 2 ? Math.max(1, Math.min(Math.max(vals.length - 1, 200), maxRows - 1)) : 0;

    if (!spec.preserveLayout && spec.freezeRows && spec.freezeRows < maxRows && typeof sh.setFrozenRows === 'function') {
      trySheetOp_(report, spec.sheetName + ' setFrozenRows', function() {
        sh.setFrozenRows(spec.freezeRows);
      });
    }

    var colIndexByName = Object.create(null);
    for (var c = 0; c < headerRow.length; c++) {
      var hName = String(headerRow[c] || '').trim();
      if (hName && colIndexByName[hName] === undefined) {
        colIndexByName[hName] = c + 1;
      }
    }

    if (!spec.preserveLayout && headerRow.length && spec.headerBg && typeof sh.getRange === 'function') {
      trySheetOp_(report, spec.sheetName + ' headerStyle', function() {
        var hdrRange = sh.getRange(1, 1, 1, headerRow.length);
        if (typeof hdrRange.setBackground === 'function') hdrRange.setBackground(spec.headerBg);
        if (spec.headerFg && typeof hdrRange.setFontColor === 'function') hdrRange.setFontColor(spec.headerFg);
        if (typeof hdrRange.setFontWeight === 'function') hdrRange.setFontWeight('bold');
      });
    }

    var sheetCtx = {
      ss: ss,
      sh: sh,
      spApp: spApp,
      vals: vals,
      sheetName: spec.sheetName,
      dataRowCount: dataRowCount,
      newDvFn: newDvFn,
      newCfFn: newCfFn,
      report: report
    };
    var colSpecs = spec.columns || {};
    var colKeys = Object.keys(colSpecs);
    for (var ki = 0; ki < colKeys.length; ki++) {
      var colName = colKeys[ki];
      var colPos = colIndexByName[colName];
      if (!colPos) continue;
      applyColumnUxSpec_(sheetCtx, colPos, colName, colSpecs[colName]);
    }

    applySheetConditionalFormats_(sheetCtx, spec, colIndexByName);
    report.formattedTabs.push(spec.sheetName);
  }

  // Phase 2: Color and hide machine-managed system tabs ONLY if at least 1 human tab is confirmed visible.
  if (visibleHumanCount > 0) {
    for (var mi = 0; mi < ADMIN_HUB_MACHINE_TABS_.length; mi++) {
      var mName = ADMIN_HUB_MACHINE_TABS_[mi];
      if (mName === 'Admin_Hub_&_Quick_Filter') continue;
      var mSh = ss.getSheetByName(mName);
      if (!mSh) continue;
      if (typeof mSh.setTabColor === 'function') {
        trySheetOp_(report, mName + ' setTabColor', function() {
          mSh.setTabColor('#434343');
        });
      }
      if (typeof mSh.hideSheet === 'function') {
        if (trySheetOp_(report, 'Could not hide ' + mName, function() { mSh.hideSheet(); })) {
          report.hiddenTabs.push(mName);
        }
      }
    }
  }

  return report;
}

function resolveA1SheetRange_(ss, formulaRef) {
  var clean = String(formulaRef || '').trim().replace(/^=/, '');
  var bangIdx = clean.indexOf('!');
  if (bangIdx <= 0) return null;
  var sheetName = clean.slice(0, bangIdx).replace(/^'+|'+$/g, '');
  var a1Part = clean.slice(bangIdx + 1);
  var targetSh = ss && typeof ss.getSheetByName === 'function' ? ss.getSheetByName(sheetName) : null;
  if (!targetSh || typeof targetSh.getRange !== 'function') return null;
  try {
    return targetSh.getRange(a1Part);
  } catch (_e) {
    return null;
  }
}

function handleFormatHumanSheetsAction_(ctx) {
  var env = ctx.env;
  var ss = ctx.ss;
  var report = applyHumanSheetUxFormatting_(ss, env);
  return createJsonResponse_(env, {
    ok: report.ok,
    authorized: true,
    role: ctx.auth.role,
    version: APPS_SCRIPT_VERSION_,
    report: report
  });
}

function escapeHtmlServer_(val) {
  return String(val === null || val === undefined ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(new RegExp(DQUOTE_, 'g'), '&quot;')
    .replace(/'/g, '&#39;');
}

function buildAssignedAreasSidebarHtml_(opts) {
  var Q = DQUOTE_;
  var rowNum = Number(opts && opts.rowNum) || 2;
  var userEmail = String((opts && opts.userEmail) || '').trim();
  var allAreas = Array.isArray(opts && opts.areas) ? opts.areas : [];
  var selectedSet = Object.create(null);
  var selList = Array.isArray(opts && opts.selectedAreaIds) ? opts.selectedAreaIds : [];
  for (var i = 0; i < selList.length; i++) selectedSet[String(selList[i])] = true;

  var itemsHtml = '';
  for (var ai = 0; ai < allAreas.length; ai++) {
    var a = allAreas[ai];
    var checked = selectedSet[a.area_id] ? ' checked' : '';
    var badge = a.priority_status === 'priority' ? ' [Priority]' : (a.priority_status === 'candidate' ? ' [Candidate]' : '');
    itemsHtml += '<label class=' + Q + 'area-row' + Q + ' data-search=' + Q + escapeHtmlServer_((a.name + ' ' + a.area_id).toLowerCase()) + Q + '>' +
      '<input type=' + Q + 'checkbox' + Q + ' name=' + Q + 'area' + Q + ' value=' + Q + escapeHtmlServer_(a.name) + Q + checked + '> ' +
      '<span>' + escapeHtmlServer_(a.name) + '<small>' + escapeHtmlServer_(badge) + '</small></span>' +
      '</label>';
  }

  return '<!DOCTYPE html><html><head><style>' +
    'body{font-family:Arial,sans-serif;font-size:13px;color:#1e2b38;margin:12px}' +
    'h3{margin:0 0 6px;font-size:15px}' +
    '.sub{color:#5c6b78;font-size:12px;margin-bottom:10px}' +
    'input[type=search]{width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #c9d3da;border-radius:4px;margin-bottom:8px}' +
    '.list{max-height:360px;overflow:auto;border:1px solid #e1e7eb;border-radius:4px;padding:6px}' +
    '.area-row{display:flex;align-items:flex-start;gap:7px;padding:4px 2px;cursor:pointer}' +
    '.area-row small{color:#2f5d8a;font-weight:bold}' +
    '.btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}' +
    'button{padding:6px 11px;border-radius:4px;border:1px solid #c9d3da;background:#fff;cursor:pointer;font-size:12.5px}' +
    'button.primary{background:#2f5d8a;border-color:#2f5d8a;color:#fff;font-weight:bold}' +
    '#msg{margin-top:8px;font-size:12px;color:#1b6e3d}' +
    '</style></head><body>' +
    '<h3>Assign Areas (Row ' + rowNum + ')</h3>' +
    '<div class=' + Q + 'sub' + Q + '>' + (userEmail ? 'User: ' + escapeHtmlServer_(userEmail) + ' · ' : '') + 'Optional alternative to picking chips right in the cell dropdown. Leave all unchecked for all areas.</div>' +
    '<input id=' + Q + 'q' + Q + ' type=' + Q + 'search' + Q + ' placeholder=' + Q + 'Filter areas...' + Q + '>' +
    '<div class=' + Q + 'list' + Q + ' id=' + Q + 'areaList' + Q + '>' + itemsHtml + '</div>' +
    '<div class=' + Q + 'btns' + Q + '>' +
      '<button type=' + Q + 'button' + Q + ' id=' + Q + 'clearBtn' + Q + '>Clear All (All Areas)</button>' +
      '<button type=' + Q + 'button' + Q + ' class=' + Q + 'primary' + Q + ' id=' + Q + 'saveBtn' + Q + '>Save to Row ' + rowNum + '</button>' +
    '</div>' +
    '<div id=' + Q + 'msg' + Q + '></div>' +
    '<script>' +
    'var qEl=document.getElementById(\'q\');' +
    'qEl.addEventListener(\'input\',function(){var t=qEl.value.trim().toLowerCase();document.querySelectorAll(\'.area-row\').forEach(function(el){el.style.display=!t||el.dataset.search.indexOf(t)!==-1?\'flex\':\'none\';});});' +
    'document.getElementById(\'clearBtn\').addEventListener(\'click\',function(){document.querySelectorAll(\'input[name=area]\').forEach(function(cb){cb.checked=false;});});' +
    'document.getElementById(\'saveBtn\').addEventListener(\'click\',function(){' +
      'var btn=this;btn.disabled=true;btn.textContent=\'Saving...\';' +
      'var chosen=[];document.querySelectorAll(\'input[name=area]:checked\').forEach(function(cb){chosen.push(cb.value);});' +
      'google.script.run.withSuccessHandler(function(r){document.getElementById(\'msg\').textContent=\'Saved (\'+(r&&r.count?r.count+\' area(s)\':\'All Areas\')+\').\';btn.disabled=false;btn.textContent=\'Save to Row ' + rowNum + '\';})' +
      '.withFailureHandler(function(err){document.getElementById(\'msg\').style.color=\'#b3261e\';document.getElementById(\'msg\').textContent=String(err);btn.disabled=false;btn.textContent=\'Save to Row ' + rowNum + '\';})' +
      '.saveAssignedAreasFromSidebar(' + rowNum + ', chosen);' +
    '});' +
    '</script></body></html>';
}

function onOpen() {
  if (typeof SpreadsheetApp === 'undefined') return;
  try {
    SpreadsheetApp.getUi()
      .createMenu('Atlas Admin')
      .addItem('Open Area Checkboxes Sidebar (Optional)', 'openAssignedAreasSidebar')
      .addItem('Repair Human Tabs & Dropdowns', 'runFormatHumanSheetsFromMenu')
      .addToUi();
  } catch (_e) {}
}

function runFormatHumanSheetsFromMenu() {
  if (typeof SpreadsheetApp === 'undefined') return;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var report = applyHumanSheetUxFormatting_(ss, defaultHostEnv_());
  try {
    SpreadsheetApp.getUi().alert(
      'Atlas Admin Sheet Formatting Complete\n\n' +
      'Visible human tabs: ' + report.revealedTabs.length + '\n' +
      'Hidden system tabs: ' + report.hiddenTabs.length + '\n' +
      'Dropdown/checkbox rules applied: ' + report.validationsApplied + '\n' +
      'Header hover notes applied: ' + report.notesApplied
    );
  } catch (_e) {}
}

function openAssignedAreasSidebar() {
  if (typeof SpreadsheetApp === 'undefined' || typeof HtmlService === 'undefined') return;
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getActiveSheet();
  if (!sheet || sheet.getName() !== '_Monitoring_Roles') {
    ui.alert('Please select a user row (Row 2 or below) on the _Monitoring_Roles tab first.');
    return;
  }
  var range = sheet.getActiveRange();
  var rowNum = range ? range.getRow() : 0;
  if (rowNum < 2) {
    ui.alert('Please select Row 2 or below (a user row, not the header row) in _Monitoring_Roles.');
    return;
  }
  var hdr = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(h) { return String(h || '').trim(); });
  var emailIdx = hdr.indexOf('email');
  var areasIdx = hdr.indexOf('assigned_areas');
  if (areasIdx === -1) {
    ui.alert('Could not find the assigned_areas column header in _Monitoring_Roles.');
    return;
  }
  var rowVals = sheet.getRange(rowNum, 1, 1, hdr.length).getValues()[0];
  var userEmail = emailIdx !== -1 ? String(rowVals[emailIdx] || '').trim() : '';
  var curAreasVal = String(rowVals[areasIdx] || '').trim();

  var areasRows = readTableObjects_(ss, TABLE_REGISTRY_.Areas);
  var areaIndex = buildAreaLookupIndex_(areasRows);
  var resolved = resolveAssignedAreaTokens_(curAreasVal, areaIndex);
  var displayAreas = areasRows.length ? areasRows : PRIORITY_AREA_SEEDS_;
  var sortedAreas = displayAreas.slice().sort(function(a, b) {
    var pa = a.priority_status === 'priority' ? 0 : (a.priority_status === 'candidate' ? 1 : 2);
    var pb = b.priority_status === 'priority' ? 0 : (b.priority_status === 'candidate' ? 1 : 2);
    if (pa !== pb) return pa - pb;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
  var html = HtmlService.createHtmlOutput(
    buildAssignedAreasSidebarHtml_({
      rowNum: rowNum,
      userEmail: userEmail,
      areas: sortedAreas,
      selectedAreaIds: resolved.areaIds
    })
  ).setTitle('Area Checkboxes Sidebar');
  ui.showSidebar(html);
}

function saveAssignedAreasFromSidebar(rowNum, selectedAreaNames) {
  if (typeof SpreadsheetApp === 'undefined') return { ok: false, count: 0 };
  var rNum = Math.floor(Number(rowNum) || 0);
  if (rNum < 2) throw new Error('Invalid target row (must be Row 2 or below).');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('_Monitoring_Roles');
  if (!sheet) throw new Error('_Monitoring_Roles sheet not found.');
  var hdr = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(h) { return String(h || '').trim(); });
  var areasIdx = hdr.indexOf('assigned_areas');
  if (areasIdx === -1) throw new Error('assigned_areas column not found.');
  var list = Array.isArray(selectedAreaNames) ? selectedAreaNames : [];
  var cleanNames = [];
  var seen = Object.create(null);
  for (var i = 0; i < list.length; i++) {
    var safe = sanitizeSheetFormulaPrefix_(list[i], false);
    if (safe && !seen[safe]) {
      seen[safe] = true;
      cleanNames.push(safe);
    }
  }
  sheet.getRange(rNum, areasIdx + 1).setValue(cleanNames.join(', '));
  return { ok: true, count: cleanNames.length };
}

function handleBootstrapPhase1VaultsAction_(ctx) {
  var env = ctx.env;
  var ss = ctx.ss;
  var payload = ctx.payload;
  var coreKeys = ['Areas', 'Parcels', 'Decisions', 'Events', 'Watchlist_Dossiers', '_Monitoring_Roles'];
  for (var ck = 0; ck < coreKeys.length; ck++) {
    ensureTableSheet_(ss, TABLE_REGISTRY_[coreKeys[ck]]);
  }
  var bootProps = getScriptPropsSafe_(env);
  var staffVaultId = String(payload.staff_only_sheet_id || '').trim() || getPropString_(env, 'STAFF_ONLY_SHEET_ID');
  var staffSsBoot = null;
  if (staffVaultId && env.spreadsheetApp && typeof env.spreadsheetApp.openById === 'function') {
    try { staffSsBoot = env.spreadsheetApp.openById(staffVaultId); } catch (_eso) { staffSsBoot = null; }
  }
  if (!staffSsBoot && env.spreadsheetApp && typeof env.spreadsheetApp.create === 'function') {
    staffSsBoot = env.spreadsheetApp.create('Atlas_Monitoring_Staff_Only');
    staffVaultId = staffSsBoot.getId();
  }
  if (staffSsBoot) {
    ensureTableSheet_(staffSsBoot, TABLE_REGISTRY_.Staff_Parcel_Strategy);
    ensureTableSheet_(staffSsBoot, TABLE_REGISTRY_.Watched_People_And_Firms);
    var defS1 = staffSsBoot.getSheetByName('Sheet1');
    if (defS1 && typeof staffSsBoot.deleteSheet === 'function' && staffSsBoot.getSheets().length > 1) {
      try { staffSsBoot.deleteSheet(defS1); } catch (_eds1) {}
    }
    if (bootProps && staffVaultId) bootProps.setProperty('STAFF_ONLY_SHEET_ID', staffVaultId);
  }

  var backupVaultId = String(payload.backup_vault_sheet_id || '').trim() || getPropString_(env, 'BACKUP_VAULT_SHEET_ID');
  var backupSsBoot = null;
  if (backupVaultId && env.spreadsheetApp && typeof env.spreadsheetApp.openById === 'function') {
    try { backupSsBoot = env.spreadsheetApp.openById(backupVaultId); } catch (_ebo) { backupSsBoot = null; }
  }
  if (!backupSsBoot && env.spreadsheetApp && typeof env.spreadsheetApp.create === 'function') {
    backupSsBoot = env.spreadsheetApp.create('Atlas_Monitoring_Backups_Vault');
    backupVaultId = backupSsBoot.getId();
  }
  if (backupSsBoot) {
    var bSnapSheet = backupSsBoot.getSheetByName('Backup_Snapshots') || backupSsBoot.insertSheet('Backup_Snapshots');
    var bVals = bSnapSheet.getDataRange().getValues();
    if (!bVals.length || String(bVals[0][0] || '') !== 'snapshot_id') {
      bSnapSheet.getRange(1, 1, 1, 8).setValues([['snapshot_id', 'created_at', 'parcel_count', 'dossier_count', 'byte_length', 'chunk_count', 'summary_json', 'chunk_1']]);
    }
    var defB1 = backupSsBoot.getSheetByName('Sheet1');
    if (defB1 && typeof backupSsBoot.deleteSheet === 'function' && backupSsBoot.getSheets().length > 1) {
      try { backupSsBoot.deleteSheet(defB1); } catch (_edb1) {}
    }
    if (bootProps && backupVaultId) bootProps.setProperty('BACKUP_VAULT_SHEET_ID', backupVaultId);
  }

  if (bootProps) {
    if (payload.pipeline_sync_token) bootProps.setProperty('PIPELINE_SYNC_TOKEN', String(payload.pipeline_sync_token).trim());
    if (payload.screener_sync_passkey) bootProps.setProperty('SCREENER_SYNC_PASSKEY', String(payload.screener_sync_passkey).trim());
    if (payload.staff_sync_passkey) bootProps.setProperty('STAFF_SYNC_PASSKEY', String(payload.staff_sync_passkey).trim());
    if (payload.google_oauth_client_id !== undefined) bootProps.setProperty('GOOGLE_OAUTH_CLIENT_ID', String(payload.google_oauth_client_id).trim());
  }
  if (Array.isArray(payload.roles) && payload.roles.length) {
    upsertTableObjectsBatch_(ss, TABLE_REGISTRY_._Monitoring_Roles, payload.roles);
  }
  return createJsonResponse_(env, {
    ok: true,
    authorized: true,
    staffOnlySheetId: staffVaultId,
    backupVaultSheetId: backupVaultId,
    pipelineTokenConfigured: Boolean(getPropString_(env, 'PIPELINE_SYNC_TOKEN')),
    screenerPasskeyConfigured: Boolean(getPropString_(env, 'SCREENER_SYNC_PASSKEY'))
  });
}

function normalizeNonNullWatchlistStringServer_(val) {
  if (val === undefined || val === null) return '';
  return String(val).trim();
}

function resolveStaffOnlyWatchlistBaseline_(spec, fk, prevDoc, exWlRow) {
  var directPrev = normalizeNonNullWatchlistStringServer_(prevDoc[fk]);
  if (directPrev !== '') {
    return directPrev;
  }
  for (var i = 0; i < spec.keys.length; i++) {
    var alias = spec.keys[i];
    var aliasPrev = normalizeNonNullWatchlistStringServer_(prevDoc[alias]);
    if (aliasPrev !== '') {
      return aliasPrev;
    }
  }
  if (spec.rowCol && exWlRow && exWlRow[spec.rowCol] !== undefined && exWlRow[spec.rowCol] !== null) {
    return String(exWlRow[spec.rowCol]).trim();
  }
  return '';
}

function resolveStaffOnlyWatchlistBoolBaseline_(fk, prevDoc, exWlRow) {
  var prevStatus = String(prevDoc.trackerStatus || '').trim();
  var isTombstone =
    parseMonitoringBoolServer_(prevDoc.removedFromWatchlist) ||
    Object.prototype.hasOwnProperty.call(WATCHLIST_TOMBSTONE_STATUSES_, prevStatus);
  // Mirror client normalizeWatchProperty (app/js/watchlistSyncHelpers.js): tombstones always
  // normalize `tierConfirmed` to `false` and `removedFromWatchlist` to `prevStatus === 'Removed from Watchlist'`
  // even when legacy stored JSON carries conflicting boolean values.
  if (fk === 'removedFromWatchlist' && isTombstone) {
    return prevStatus === 'Removed from Watchlist';
  }
  if (fk === 'tierConfirmed' && isTombstone) {
    return false;
  }
  if (Object.prototype.hasOwnProperty.call(prevDoc, fk) && hasExplicitMonitoringBoolServer_(prevDoc[fk])) {
    return parseMonitoringBoolServer_(prevDoc[fk]);
  }
  if (fk === 'tierConfirmed') {
    var prevId = String(prevDoc.id || (exWlRow && exWlRow.watch_property_id) || '').trim();
    var hasSourcePlatApp = Boolean(String(prevDoc.appNo || prevDoc.sourcePlatApp || '').trim());
    var isPlatOriginated = prevId.indexOf('plat-') === 0 || hasSourcePlatApp;
    return !isPlatOriginated;
  }
  return false;
}

function validateScreenerWatchlistDossierRbac_(env, payload, dObj, exWlRow, prevDoc) {
  if (!exWlRow) {
    return createJsonResponse_(env, { ok: false, authorized: false, error: 'Only Staff can create or promote new Watchlist dossiers.' });
  }
  for (var si = 0; si < STAFF_ONLY_WATCHLIST_FIELD_SPECS_.length; si++) {
    var spec = STAFF_ONLY_WATCHLIST_FIELD_SPECS_[si];
    for (var ki = 0; ki < spec.keys.length; ki++) {
      var fk = spec.keys[ki];
      if (dObj[fk] === undefined) continue;
      if (spec.type === 'boolean') {
        var incomingBool = parseMonitoringBoolServer_(dObj[fk]);
        var prevBool = resolveStaffOnlyWatchlistBoolBaseline_(fk, prevDoc, exWlRow);
        if (incomingBool !== prevBool) {
          return createJsonResponse_(env, {
            ok: false,
            authorized: false,
            forbiddenField: fk,
            error: 'Screener role cannot modify staff-only Watchlist field: ' + fk
          });
        }
        continue;
      }
      var incomingVal = normalizeNonNullWatchlistStringServer_(dObj[fk]);
      var exactPrevEmptyOrNull =
        Object.prototype.hasOwnProperty.call(prevDoc, fk) &&
        normalizeNonNullWatchlistStringServer_(prevDoc[fk]) === '';
      if (incomingVal === '' && exactPrevEmptyOrNull) {
        continue;
      }
      var prevBaseline = resolveStaffOnlyWatchlistBaseline_(spec, fk, prevDoc, exWlRow);
      if (incomingVal !== prevBaseline) {
        return createJsonResponse_(env, {
          ok: false,
          authorized: false,
          forbiddenField: fk,
          error: 'Screener role cannot modify staff-only Watchlist field: ' + fk
        });
      }
    }
  }
  var rawScreenerHcad = String(dObj.hcadAccount || dObj.hcad_num || '').trim().toUpperCase();
  if (rawScreenerHcad.indexOf('CAMPUS:') !== -1) {
    return createJsonResponse_(env, {
      ok: false,
      authorized: false,
      forbiddenField: 'campusGroupId',
      error: 'Screener role cannot inject CAMPUS parcel keys via hcadAccount.'
    });
  }
  var rawTopCampus = String(payload.campus_group_id || '').trim();
  if (rawTopCampus) {
    return createJsonResponse_(env, {
      ok: false,
      authorized: false,
      forbiddenField: 'campusGroupId',
      error: 'Screener role cannot set campus_group_id on Watchlist dossiers.'
    });
  }
  var rawTopPid = String(payload.parcel_id || '').trim();
  var exStoredPid = String(exWlRow.parcel_id || '').trim();
  if (rawTopPid) {
    var normTopPid = normalizeParcelIdServer_(rawTopPid, '');
    var normExStoredPid = exStoredPid ? normalizeParcelIdServer_(exStoredPid, '') : '';
    var introducesCampus = !normExStoredPid && rawTopPid.toUpperCase().indexOf('CAMPUS:') !== -1;
    if (introducesCampus || normTopPid !== normExStoredPid) {
      return createJsonResponse_(env, {
        ok: false,
        authorized: false,
        forbiddenField: 'parcelId',
        error: 'Screener role cannot modify Watchlist parcel_id.'
      });
    }
  }
  return null;
}

function preserveStaffOnlyWatchlistFieldsServer_(dObj, prevDoc) {
  for (var si = 0; si < STAFF_ONLY_WATCHLIST_FIELD_SPECS_.length; si++) {
    var keys = STAFF_ONLY_WATCHLIST_FIELD_SPECS_[si].keys;
    for (var ki = 0; ki < keys.length; ki++) {
      var fk = keys[ki];
      if (prevDoc[fk] !== undefined) dObj[fk] = prevDoc[fk];
      else delete dObj[fk];
    }
  }
}

function handleUpsertWatchlistDossierAction_(ctx) {
  var env = ctx.env;
  var ss = ctx.ss;
  var payload = ctx.payload;
  var wlAuth = ctx.auth;
  var rawDossier = payload.dossier || {};
  var dObj = {};
  for (var dk in rawDossier) {
    if (Object.prototype.hasOwnProperty.call(rawDossier, dk)) dObj[dk] = rawDossier[dk];
  }
  var wid = String(dObj.id || payload.watch_property_id || payload.watch_id || '').trim();
  if (!wid) {
    return createJsonResponse_(env, { ok: false, error: 'Missing watchlist dossier id.' });
  }
  var exDossiers = readTableObjects_(ss, TABLE_REGISTRY_.Watchlist_Dossiers);
  var exWlRow = null;
  for (var wi = 0; wi < exDossiers.length; wi++) {
    if (exDossiers[wi].watch_property_id === wid) { exWlRow = exDossiers[wi]; break; }
  }
  var expWlUpd = String(payload.expected_updated_at || '').trim();
  if (expWlUpd && exWlRow && exWlRow.updated_at && expWlUpd !== String(exWlRow.updated_at).trim()) {
    return createJsonResponse_(env, {
      ok: false,
      conflict: true,
      error: 'Watchlist dossier was updated in another session; reload before saving.',
      currentUpdatedAt: exWlRow.updated_at
    });
  }
  if (wlAuth.actorType === 'screener') {
    var prevDoc = {};
    if (exWlRow) {
      try { prevDoc = JSON.parse(exWlRow.dossier_json || '{}'); } catch (_pe) { prevDoc = {}; }
    }
    var wlRbacErr = validateScreenerWatchlistDossierRbac_(env, payload, dObj, exWlRow, prevDoc);
    if (wlRbacErr) return wlRbacErr;
    preserveStaffOnlyWatchlistFieldsServer_(dObj, prevDoc);
  }
  var nowWlIso = nextMonotonicIsoServer_(env, exWlRow && exWlRow.updated_at);
  dObj.updatedAt = nowWlIso;
  var dJson = compactWatchlistDossierServer_(dObj, SAFE_SHEET_CELL_CHAR_LIMIT_);
  if (dJson.length > SAFE_SHEET_CELL_CHAR_LIMIT_) {
    return createJsonResponse_(env, { ok: false, error: 'Watchlist dossier exceeds 48,000-character cell safety limit.' });
  }
  var wlRow = {
    watch_property_id: wid,
    parcel_id: wlAuth.actorType === 'screener'
      ? String((exWlRow && exWlRow.parcel_id) || '').trim()
      : normalizeParcelIdServer_(
          String(dObj.parcelId || dObj.parcel_id || payload.parcel_id || dObj.hcadAccount || wid).split(/[;|,]/)[0],
          dObj.campusGroupId || dObj.campus_group_id || ''
        ),
    hcad_num: normalizeHcadKeyServer_(String(dObj.hcadAccount || dObj.hcad_num || '').split(/[;|,]/)[0]),
    primary_address: String(dObj.address || ''),
    property_name: String(dObj.propertyName || dObj.address || wid),
    attention_level: wlAuth.actorType === 'screener' && exWlRow ? String(exWlRow.attention_level || dObj.attentionLevel || 'watch') : String(dObj.attentionLevel || 'watch'),
    advocacy_status: wlAuth.actorType === 'screener' && exWlRow ? String(exWlRow.advocacy_status || 'monitoring') : String(dObj.advocacyStatus || 'monitoring'),
    outcome: wlAuth.actorType === 'screener' && exWlRow ? String(exWlRow.outcome || '') : String(dObj.outcome || ''),
    dossier_json: dJson,
    updated_by: wlAuth.displayLabel || (wlAuth.actorType === 'screener' ? 'Screener' : 'Preservation Staff'),
    updated_at: nowWlIso
  };
  upsertTableObjectsBatch_(ss, TABLE_REGISTRY_.Watchlist_Dossiers, [wlRow]);
  return createJsonResponse_(env, { ok: true, authorized: true, watch_property_id: wid, updated_at: wlRow.updated_at });
}

function handleRollbackWatchlistDossierAction_(ctx) {
  var env = ctx.env;
  var ss = ctx.ss;
  var payload = ctx.payload;
  var wid = String(payload.watch_property_id || payload.watch_id || '').trim();
  if (!wid) {
    return createJsonResponse_(env, { ok: false, error: 'Missing watch_property_id for Watchlist rollback.' });
  }
  var exDossiers = readTableObjects_(ss, TABLE_REGISTRY_.Watchlist_Dossiers);
  var exWlRow = null;
  for (var wi = 0; wi < exDossiers.length; wi++) {
    if (exDossiers[wi].watch_property_id === wid) { exWlRow = exDossiers[wi]; break; }
  }
  var expWlUpd = String(payload.expected_updated_at || '').trim();
  if (expWlUpd && exWlRow && exWlRow.updated_at && expWlUpd !== String(exWlRow.updated_at).trim()) {
    return createJsonResponse_(env, {
      ok: false,
      conflict: true,
      error: 'Watchlist dossier changed after creation; reload before rolling back.',
      currentUpdatedAt: exWlRow.updated_at
    });
  }
  var delRes = deleteTableRowByPrimaryKey_(ss, TABLE_REGISTRY_.Watchlist_Dossiers, wid);
  return createJsonResponse_(env, {
    ok: true,
    authorized: true,
    watch_property_id: wid,
    deleted: Boolean(delRes.deleted)
  });
}

function handleUpsertStaffOnlyAction_(ctx) {
  var env = ctx.env;
  var payload = ctx.payload;
  var staffVault = openStaffOnlyWorkbookSafe_(env);
  if (!staffVault) {
    return createJsonResponse_(env, { ok: false, error: 'Staff-Only workbook is not configured in ScriptProperties (STAFF_ONLY_SHEET_ID).' });
  }
  var nowStIso = new Date().toISOString();
  var stratList = Array.isArray(payload.parcelStrategy)
    ? payload.parcelStrategy
    : (payload.strategy ? [payload.strategy] : (payload.target === 'parcel_strategy' && payload.record ? [payload.record] : []));
  var entList = Array.isArray(payload.watchedEntities)
    ? payload.watchedEntities
    : (payload.watchedEntity ? [payload.watchedEntity] : (payload.target === 'watched_entity' && payload.record ? [payload.record] : []));
  for (var si = 0; si < stratList.length; si++) {
    stratList[si].updated_by = 'Preservation Staff';
    stratList[si].updated_at = nowStIso;
  }
  for (var ei = 0; ei < entList.length; ei++) {
    entList[ei].updated_by = 'Preservation Staff';
    entList[ei].updated_at = nowStIso;
  }
  var sRes = stratList.length ? upsertTableObjectsBatch_(staffVault, TABLE_REGISTRY_.Staff_Parcel_Strategy, stratList) : { inserted: 0, updated: 0 };
  var eRes = entList.length ? upsertTableObjectsBatch_(staffVault, TABLE_REGISTRY_.Watched_People_And_Firms, entList) : { inserted: 0, updated: 0 };
  return createJsonResponse_(env, { ok: true, authorized: true, strategyResult: sRes, entityResult: eRes });
}

function handlePipelinePushSweepResultsAction_(ctx) {
  var env = ctx.env;
  var ss = ctx.ss;
  var payload = ctx.payload;
  var pushAuth = ctx.auth;
  var isFullSeed = (pushAuth.actorType === 'staff' && payload.allowFullMigrationSeed === true);
  if (Array.isArray(payload.areas) && payload.areas.length) {
    upsertTableObjectsBatch_(ss, TABLE_REGISTRY_.Areas, payload.areas);
  }
  var areasNow = readTableObjects_(ss, TABLE_REGISTRY_.Areas);
  var aMap = Object.create(null);
  for (var am = 0; am < areasNow.length; am++) aMap[areasNow[am].area_id] = areasNow[am];
  var sweepAsOfYmd = toChicagoYmdServer_(env.nowMs ? env.nowMs() : null);

  if (Array.isArray(payload.parcels) && payload.parcels.length) {
    var curParcels = readTableObjects_(ss, TABLE_REGISTRY_.Parcels);
    var curById = {};
    for (var cp = 0; cp < curParcels.length; cp++) {
      var normExPid = normalizeParcelIdServer_(curParcels[cp].parcel_id, curParcels[cp].campus_group_id);
      if (normExPid) curById[normExPid] = curParcels[cp];
    }
    var safeParcels = [];
    var sweepParcelReplaceMap = {};
    var sweepTs = nextMonotonicIsoServer_(env, '');
    for (var ip = 0; ip < payload.parcels.length; ip++) {
      var incP = payload.parcels[ip];
      var normIncPid = incP ? normalizeParcelIdServer_(incP.parcel_id, incP.campus_group_id) : '';
      if (!normIncPid) continue;
      var exP = curById[normIncPid];
      if (!exP || isFullSeed) {
        var seeded = {};
        for (var sk in incP) { if (Object.prototype.hasOwnProperty.call(incP, sk)) seeded[sk] = incP[sk]; }
        seeded.parcel_id = normIncPid;
        if (normIncPid.indexOf('CAMPUS:') === 0) {
          seeded.campus_group_id = normIncPid;
        }
        if (exP && exP.parcel_id && exP.parcel_id !== normIncPid) {
          sweepParcelReplaceMap[normIncPid] = exP.parcel_id;
        }
        seeded.threat_stage = normalizeParcelThreatStageServer_(seeded);
        seeded.area_ids = resolveMergedAreaIdsServer_({
          existingAreaIds: '',
          patchAreaIds: incP.area_ids,
          superNeighborhood: incP.super_neighborhood || incP.neighborhood || '',
          existingSubdivisionName: '',
          patchSubdivisionName: seeded.subdivision_name || '',
          areasById: aMap,
          preserveExistingOverPatch: false,
          replaceAreaIds: false
        });
        seeded.added_at = seeded.added_at || sweepTs;
        seeded.updated_at = seeded.updated_at || sweepTs;
        seeded.contributing_status = computeContributingServer_(seeded, aMap);
        seeded.attention_level = computeAttentionServer_(seeded, aMap, sweepAsOfYmd, String(incP.next_hearing_date_cst || ''));
        safeParcels.push(seeded);
      } else {
        // Preserve all human decision columns saved concurrently at T1 (T0 < T1 < T2)!
        var mergedP = {};
        for (var ek in exP) { if (Object.prototype.hasOwnProperty.call(exP, ek)) mergedP[ek] = exP[ek]; }
        mergedP.parcel_id = normIncPid;
        if (normIncPid.indexOf('CAMPUS:') === 0) {
          mergedP.campus_group_id = normIncPid;
        }
        if (exP.parcel_id && exP.parcel_id !== normIncPid) {
          sweepParcelReplaceMap[normIncPid] = exP.parcel_id;
        }
        for (var mk in PIPELINE_MACHINE_PARCEL_COLS_) {
          if (Object.prototype.hasOwnProperty.call(PIPELINE_MACHINE_PARCEL_COLS_, mk) && incP[mk] !== undefined) {
            if ((mk === 'owner_of_record' || mk === 'land_use_class' || mk === 'designation_summary') &&
                String(incP[mk] || '').trim() === '' && String(exP[mk] || '').trim() !== '') {
              continue;
            }
            if (mk === 'protection_level') {
              var incProt = String(incP[mk] || '').trim().toLowerCase();
              var exProtVal = String(exP[mk] || '').trim().toLowerCase();
              if (incProt === 'none' && (exProtVal === 'binding' || exProtVal === 'limited')) {
                continue;
              }
            }
            mergedP[mk] = incP[mk];
          }
        }
        mergedP.area_ids = resolveMergedAreaIdsServer_({
          existingAreaIds: exP.area_ids,
          patchAreaIds: incP.area_ids,
          superNeighborhood: incP.super_neighborhood || incP.neighborhood || '',
          existingSubdivisionName: exP.subdivision_name || '',
          patchSubdivisionName: incP.subdivision_name || '',
          areasById: aMap,
          preserveExistingOverPatch: true,
          replaceAreaIds: false
        });
        mergedP.threat_stage = normalizeParcelThreatStageServer_(mergedP);
        mergedP.contributing_status = computeContributingServer_(mergedP, aMap);
        mergedP.attention_level = computeAttentionServer_(mergedP, aMap, sweepAsOfYmd, String(incP.next_hearing_date_cst || ''));
        mergedP.updated_at = sweepTs;
        safeParcels.push(mergedP);
      }
    }
    upsertTableObjectsBatch_(ss, TABLE_REGISTRY_.Parcels, safeParcels, { replacePkByPk: sweepParcelReplaceMap });
  }

  if (isFullSeed && Array.isArray(payload.decisions) && payload.decisions.length) {
    upsertTableObjectsBatch_(ss, TABLE_REGISTRY_.Decisions, payload.decisions);
  }

  if (Array.isArray(payload.events) && payload.events.length) {
    upsertTableObjectsBatch_(ss, TABLE_REGISTRY_.Events, payload.events);
  }

  if (Array.isArray(payload.watchlistDossiers) && payload.watchlistDossiers.length) {
    var curWlRows = readTableObjects_(ss, TABLE_REGISTRY_.Watchlist_Dossiers);
    var curWlById = {};
    for (var cw = 0; cw < curWlRows.length; cw++) curWlById[curWlRows[cw].watch_property_id] = curWlRows[cw];
    var outWlRows = [];
    for (var iw = 0; iw < payload.watchlistDossiers.length; iw++) {
      var incW = payload.watchlistDossiers[iw];
      var wid2 = String(incW.watch_property_id || incW.id || '').trim();
      if (!wid2) continue;
      var exWRow = curWlById[wid2];
      if (!exWRow || isFullSeed) {
        var fullDoc = incW.dossier_json ? incW : {
          watch_property_id: wid2,
          parcel_id: normalizeParcelIdServer_(String(incW.parcelId || incW.hcadAccount || wid2).split(/[;|,]/)[0], incW.campusGroupId || ''),
          hcad_num: normalizeHcadKeyServer_(String(incW.hcadAccount || '').split(/[;|,]/)[0]),
          primary_address: String(incW.address || ''),
          property_name: String(incW.propertyName || incW.address || wid2),
          attention_level: String(incW.attentionLevel || 'watch'),
          advocacy_status: String(incW.advocacyStatus || 'monitoring'),
          outcome: String(incW.outcome || ''),
          dossier_json: compactWatchlistDossierServer_(incW, 48000),
          updated_by: 'Automated Pipeline',
          updated_at: incW.updatedAt || new Date().toISOString()
        };
        outWlRows.push(fullDoc);
      } else {
        // Merge ONLY automated sweep telemetry & [AUTO-SWEEP] checklist entries onto human dossier!
        var existingDocObj = null;
        try { existingDocObj = JSON.parse(exWRow.dossier_json || '{}'); } catch (_we) { existingDocObj = null; }
        var incomingDocObj = incW.dossier_json ? JSON.parse(incW.dossier_json) : incW;
        if (existingDocObj && incomingDocObj && Array.isArray(incomingDocObj.checklist)) {
          existingDocObj.lastAutoSweepAt = incomingDocObj.lastAutoSweepAt || existingDocObj.lastAutoSweepAt || '';
          existingDocObj.autoSweepSummary = incomingDocObj.autoSweepSummary || existingDocObj.autoSweepSummary || null;
          var incByChk = {};
          for (var ic = 0; ic < incomingDocObj.checklist.length; ic++) {
            var ir = incomingDocObj.checklist[ic];
            if (ir && ir.id) incByChk[ir.id] = ir;
          }
          var exList = Array.isArray(existingDocObj.checklist) ? existingDocObj.checklist : [];
          for (var ec = 0; ec < exList.length; ec++) {
            var er = exList[ec];
            var matchInc = er && er.id ? incByChk[er.id] : null;
            if (!matchInc) continue;
            er.lastAutoSweepAt = matchInc.lastAutoSweepAt || er.lastAutoSweepAt || '';
            if (!er.humanStatusEdited && matchInc.status) er.status = matchInc.status;
            var humanChecks = (Array.isArray(er.checks) ? er.checks : []).filter(function(c) {
              return String((c && c.source) || '').indexOf('[AUTO-SWEEP]') === -1 && String((c && c.result) || '').indexOf('[AUTO-SWEEP]') === -1;
            });
            var autoChecks = (Array.isArray(matchInc.checks) ? matchInc.checks : []).filter(function(c) {
              return String((c && c.source) || '').indexOf('[AUTO-SWEEP]') !== -1 || String((c && c.result) || '').indexOf('[AUTO-SWEEP]') !== -1;
            });
            er.checks = autoChecks.concat(humanChecks);
          }
          var mergedJsonStr = compactWatchlistDossierServer_(existingDocObj, 48000);
          if (mergedJsonStr.length <= 48000) {
            exWRow.dossier_json = mergedJsonStr;
            outWlRows.push(exWRow);
          }
        }
      }
    }
    if (outWlRows.length) upsertTableObjectsBatch_(ss, TABLE_REGISTRY_.Watchlist_Dossiers, outWlRows);
  }

  if (isFullSeed && Array.isArray(payload.roles) && payload.roles.length) {
    upsertTableObjectsBatch_(ss, TABLE_REGISTRY_._Monitoring_Roles, payload.roles);
  }

  return createJsonResponse_(env, { ok: true, authorized: true, actorType: pushAuth.actorType });
}

function handleListPendingModerationAction_(ctx) {
  var queueItems = listPendingModerationItems_(ctx.ss, Number(ctx.payload.limit) || 200);
  return createJsonResponse_(ctx.env, { ok: true, authorized: true, count: queueItems.length, items: queueItems });
}

function handleModerateSubmissionAction_(ctx) {
  var env = ctx.env;
  var ss = ctx.ss;
  var payload = ctx.payload;
  var modAuth = ctx.auth;
  var sourceTab = String(payload.sourceTab || 'Pending_Submissions').trim();
  var rowNum = Math.floor(Number(payload.rowNumber) || 0);
  var decision = String(payload.decision || '').trim();
  var allowedDecisions = { 'Approved': true, 'Needs Info': true, 'On Hold': true, 'Duplicate': true, 'Rejected': true, 'Resolved': true, 'Dismissed': true };
  if (!allowedDecisions[decision] || rowNum < 2) {
    return createJsonResponse_(env, { ok: false, error: 'Invalid moderation decision or rowNumber.' });
  }
  var staffLabel = modAuth.displayLabel || 'Preservation Staff';

  if (sourceTab === 'Field_Surveys') {
    var fsSheet = ss.getSheetByName('Field_Surveys');
    if (!fsSheet) return createJsonResponse_(env, { ok: false, error: 'Field_Surveys tab not found.' });
    var fsRow = fsSheet.getRange(rowNum, 1, 1, FIELD_SURVEY_COL_.WIDTH).getValues()[0];
    var fsSurveyId = stripLeadingSheetTick_(fsRow[FIELD_SURVEY_COL_.SURVEY_ID]).trim();
    if (payload.survey_id && fsSurveyId !== String(payload.survey_id).trim()) {
      return createJsonResponse_(env, { ok: false, conflict: true, error: 'Field_Surveys row shifted; refresh queue and retry.' });
    }
    if (decision === 'Approved') {
      var promoted = upsertApprovedPendingRow_(ss, env, {
        hcad_num: payload.hcad_num || stripLeadingSheetTick_(fsRow[FIELD_SURVEY_COL_.HCAD]),
        address: payload.address || stripLeadingSheetTick_(fsRow[FIELD_SURVEY_COL_.ADDRESS]),
        historic_district: payload.historic_district || stripLeadingSheetTick_(fsRow[FIELD_SURVEY_COL_.DISTRICT]),
        contributing: payload.contributing || stripLeadingSheetTick_(fsRow[FIELD_SURVEY_COL_.CONTRIBUTING]),
        original_hcad_year: payload.original_hcad_year || stripLeadingSheetTick_(fsRow[FIELD_SURVEY_COL_.ORIG_HCAD_YEAR]),
        suggested_year_built: payload.suggested_year_built !== undefined ? payload.suggested_year_built : stripLeadingSheetTick_(fsRow[FIELD_SURVEY_COL_.OBSERVED_YEAR]),
        suppress_only: payload.suppress_only,
        source_type: 'Preservation Houston Field Survey',
        source_citation: payload.source_citation || ('[Promoted Survey ' + fsSurveyId + '] ' + stripLeadingSheetTick_(fsRow[FIELD_SURVEY_COL_.FIELD_NOTES])),
        source_url: payload.source_url || stripLeadingSheetTick_(fsRow[FIELD_SURVEY_COL_.PHOTO_URL]),
        submitter_name: stripLeadingSheetTick_(fsRow[FIELD_SURVEY_COL_.SURVEYOR_NAME]) || staffLabel,
        building_name: payload.building_name || '',
        alt_names: payload.alt_names || '',
        bld_style: payload.bld_style || '',
        architect: payload.architect || '',
        geometry_geojson: payload.geometry_geojson,
        moderation_note: payload.moderation_note || ('Promoted from Field_Surveys ' + fsSurveyId)
      }, staffLabel);
      if (!promoted.ok) return createJsonResponse_(env, promoted);
      fsSheet.getRange(rowNum, FIELD_SURVEY_COL_.REVIEW_STATUS + 1, 1, 1).setValues([['Promoted to Override']]);
      return createJsonResponse_(env, { ok: true, sourceTab: 'Field_Surveys', status: 'Promoted to Override', promotedOverride: promoted });
    }
    var mappedSurveySt = decision === 'Rejected' ? 'Dismissed' : (decision === 'Needs Info' ? 'Needs Follow-Up' : decision);
    fsSheet.getRange(rowNum, FIELD_SURVEY_COL_.REVIEW_STATUS + 1, 1, 1).setValues([[mappedSurveySt]]);
    return createJsonResponse_(env, { ok: true, sourceTab: 'Field_Surveys', status: mappedSurveySt, rowNumber: rowNum });
  }

  var pendSheet = ss.getSheetByName('Pending_Submissions');
  if (!pendSheet) return createJsonResponse_(env, { ok: false, error: 'Pending_Submissions tab not found.' });
  var pRow = pendSheet.getRange(rowNum, 1, 1, PENDING_COL_.WIDTH).getValues()[0];
  var existingHcad = stripLeadingSheetTick_(pRow[PENDING_COL_.HCAD]).trim();
  if (payload.expected_hcad_num) {
    if (normalizeHcadKeyServer_(existingHcad) !== normalizeHcadKeyServer_(payload.expected_hcad_num)) {
      return createJsonResponse_(env, { ok: false, conflict: true, error: 'Pending_Submissions row shifted; refresh queue and retry.' });
    }
  }
  var targetHcad = normalizeHcadKeyServer_(
    (payload.hcad_num !== undefined && String(payload.hcad_num).trim() !== '') ? payload.hcad_num : existingHcad
  );
  var priorApprovedRow = null;
  var priorApprovedIdxs = [];
  if (targetHcad) {
    var allPendVals = pendSheet.getDataRange().getValues();
    for (var prIdx = 1; prIdx < allPendVals.length; prIdx++) {
      if (prIdx + 1 === rowNum) continue;
      var prSt = String(allPendVals[prIdx][PENDING_COL_.STATUS] || '').trim().toLowerCase();
      var prKey = normalizeHcadKeyServer_(allPendVals[prIdx][PENDING_COL_.HCAD]);
      if (prSt === 'approved' && prKey === targetHcad) {
        priorApprovedRow = allPendVals[prIdx];
        priorApprovedIdxs.push(prIdx + 1);
      }
    }
  }

  var mergedMod = mergeStandingPendingColumnsServer_({
    targetHcad: targetHcad,
    requestedDecision: decision,
    payload: payload,
    rowVals: pRow,
    priorApprovedRow: priorApprovedRow,
    authLabel: staffLabel,
    defaultSourceType: '',
    defaultModerationNote: 'Moderated via In-App Queue: ' + decision
  });
  if (!mergedMod.ok) return createJsonResponse_(env, mergedMod);

  if (mergedMod.effectiveStatus === 'Approved') {
    for (var pa = 0; pa < priorApprovedIdxs.length; pa++) {
      pendSheet.getRange(priorApprovedIdxs[pa], PENDING_COL_.STATUS + 1, 1, 1).setValues([['Superseded']]);
    }
  }
  writePendingRowPreservingFormulas_(pendSheet, rowNum, mergedMod.colsAtoR, mergedMod.geomGeoJsonStr);
  invalidateCacheKey_(env, 'APPROVED_EDITS_CSV_V1');
  return createJsonResponse_(env, { ok: true, sourceTab: 'Pending_Submissions', status: mergedMod.effectiveStatus, rowNumber: rowNum });
}

function handleAdminApproveAction_(ctx) {
  var writeRes = upsertApprovedPendingRow_(ctx.ss, ctx.env, ctx.payload, ctx.auth.displayLabel || 'Preservation Staff');
  if (!writeRes.ok) return createJsonResponse_(ctx.env, writeRes);
  return createJsonResponse_(ctx.env, {
    ok: true,
    authorized: true,
    status: writeRes.status,
    upserted: writeRes.upserted,
    rowNumber: writeRes.rowNumber
  });
}

function handleFieldSurveyIntake_(env, ss, payload) {
  var surveySheet = ss.getSheetByName('Field_Surveys') || ss.insertSheet('Field_Surveys');
  var envObj = extractBalancedTagJson_(payload.source_citation || '', '[FIELD_SURVEY_JSON:') || {};
  var surveyId = String(payload.survey_id || envObj.survey_id || '').trim();
  if (!surveyId) {
    surveyId = 'SURV_' + new Date().getTime() + '_' + Math.floor(Math.random() * 100000);
  }
  var rawSurveyHcad = String(payload.hcad_num || envObj.hcad_num || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .replace(/^'+/, '')
    .replace(/^[=+\-@]+/, '');
  var surveyAt = String(payload.surveyed_at || envObj.surveyed_at || payload.submitted_at || new Date().toISOString().slice(0, 19).replace('T', ' ')).trim();
  var atlasYrRaw = payload.atlas_year_built !== undefined ? payload.atlas_year_built : (envObj.atlas_year_built !== undefined ? envObj.atlas_year_built : payload.hcad_year_built);
  var atlasYrVal = (atlasYrRaw !== undefined && atlasYrRaw !== null && String(atlasYrRaw).trim() !== '' && Number(atlasYrRaw) > 0) ? Math.round(Number(atlasYrRaw)) : '';
  var safeSurveyId = sanitizeSheetFormulaPrefix_(surveyId);
  var surveyRow = [
    safeSurveyId,
    sanitizeSheetFormulaPrefix_(surveyAt),
    'Unreviewed',
    rawSurveyHcad ? (SQUOTE_ + rawSurveyHcad) : '',
    sanitizeSheetFormulaPrefix_(payload.address || envObj.address || ''),
    sanitizeSheetFormulaPrefix_(payload.district_or_corridor || envObj.district_or_corridor || payload.historic_district || ''),
    sanitizeSheetFormulaPrefix_(payload.integrity_grade || envObj.integrity_grade || ''),
    sanitizeSheetFormulaPrefix_(payload.condition_rating || envObj.condition_rating || ''),
    sanitizeSheetFormulaPrefix_(payload.suggested_contributing || envObj.suggested_contributing || ''),
    sanitizeSheetFormulaPrefix_(payload.windows_status || envObj.windows_status || ''),
    sanitizeSheetFormulaPrefix_(payload.cladding_material || envObj.cladding_material || ''),
    sanitizeSheetFormulaPrefix_(payload.porch_integrity || envObj.porch_integrity || ''),
    atlasYrVal,
    sanitizeSheetFormulaPrefix_(payload.observed_year_or_demo_note || envObj.observed_year_or_demo_note || ''),
    sanitizeSheetFormulaPrefix_(payload.photo_url || envObj.photo_url || ''),
    sanitizeSheetFormulaPrefix_(payload.field_notes || envObj.field_notes || ''),
    sanitizeSheetFormulaPrefix_(payload.surveyor_name || envObj.surveyor_name || payload.submitter_name || ''),
    sanitizeSheetFormulaPrefix_(payload.gps_lat_lng_acc || envObj.gps_lat_lng_acc || '')
  ];
  var allowedReviewStatuses = {
    'Unreviewed': true, 'Verified': true, 'Promoted to Override': true,
    'Needs Follow-Up': true, 'Duplicate': true, 'Archived': true, 'Dismissed': true
  };
  var colA = surveySheet.getRange('A:A').getValues();
  var targetSurveyRow = 0;
  var lastSurveyRow = 1;
  for (var sr = 1; sr < colA.length; sr++) {
    var existingId = stripLeadingSheetTick_(colA[sr][0]).trim();
    if (existingId !== '') {
      lastSurveyRow = sr + 1;
      if (existingId === safeSurveyId || existingId === surveyId) {
        targetSurveyRow = sr + 1;
        break;
      }
    }
  }
  var writeSurveyRow = targetSurveyRow > 0 ? targetSurveyRow : (lastSurveyRow + 1);
  if (targetSurveyRow > 0) {
    var revCell = surveySheet.getRange(targetSurveyRow, FIELD_SURVEY_COL_.REVIEW_STATUS + 1);
    var existingReview = (typeof revCell.getFormula === 'function' && revCell.getFormula()) ? '' : String((typeof revCell.getDisplayValue === 'function' ? revCell.getDisplayValue() : revCell.getValue()) || '').trim();
    if (existingReview && existingReview !== 'Unreviewed' && allowedReviewStatuses[existingReview] === true) {
      surveyRow[FIELD_SURVEY_COL_.REVIEW_STATUS] = existingReview;
    }
  }
  surveySheet.getRange(writeSurveyRow, 1, 1, surveyRow.length).setValues([surveyRow]);
  return createJsonResponse_(env, {
    ok: true,
    status: surveyRow[FIELD_SURVEY_COL_.REVIEW_STATUS],
    routed_to: 'Field_Surveys',
    survey_id: safeSurveyId,
    upserted: targetSurveyRow > 0
  });
}

function handlePublicCommunitySubmission_(env, ss, payload, rawSourceType) {
  var pubPayload = {};
  for (var pk in payload) {
    if (Object.prototype.hasOwnProperty.call(payload, pk)) pubPayload[pk] = payload[pk];
  }
  pubPayload.source_type = rawSourceType;
  delete pubPayload.moderation_note;
  var rawPubHcad = stripLeadingSheetTick_(payload.hcad_num || '').trim();
  var mergedPub = mergeStandingPendingColumnsServer_({
    targetHcad: rawPubHcad,
    requestedDecision: 'Pending',
    payload: pubPayload,
    rowVals: null,
    priorApprovedRow: null,
    authLabel: '',
    defaultSubmitter: 'Community Member',
    defaultSourceType: rawSourceType,
    defaultModerationNote: 'Community submission via Houston Building Atlas'
  });
  if (!mergedPub.ok) return createJsonResponse_(env, mergedPub);
  var pubSheet = ss.getSheetByName('Pending_Submissions') || ss.insertSheet('Pending_Submissions');
  var colBPub = pubSheet.getRange('B:B').getValues();
  var lastPubRow = 1;
  for (var pr = colBPub.length - 1; pr >= 0; pr--) {
    if (stripLeadingSheetTick_(colBPub[pr][0]).trim() !== '') {
      lastPubRow = pr + 1;
      break;
    }
  }
  writePendingRowPreservingFormulas_(pubSheet, lastPubRow + 1, mergedPub.colsAtoR, mergedPub.geomGeoJsonStr);
  return createJsonResponse_(env, { ok: true, status: 'Pending', authorized: false });
}

var POST_ACTION_HANDLERS_ = {
  verify_admin: { cap: 'verify_admin', omitOkOnDeny: true, run: handleVerifyAdminAction_ },
  get_user_state: { cap: 'get_user_state', run: handleGetUserStateAction_ },
  put_user_state: { cap: 'put_user_state', run: handlePutUserStateAction_ },
  pull_monitoring_state: { cap: 'pull_monitoring_state', run: handlePullMonitoringStateAction_ },
  pipeline_pull_monitoring: { cap: 'pipeline_pull_monitoring', run: handlePullMonitoringStateAction_ },
  upsert_parcel_decision: { cap: 'upsert_parcel_decision', run: handleUpsertParcelDecisionAction_ },
  dismiss_screener_suggestion: {
    cap: 'dismiss_screener_suggestion',
    staffOnly: true,
    denyMsg: 'Dismissing a Screener suggestion requires verified Staff authorization.',
    run: handleDismissScreenerSuggestionAction_
  },
  format_human_sheets: {
    cap: 'format_human_sheets',
    staffOnly: true,
    denyMsg: 'Formatting Admin Hub sheets requires verified Staff authorization.',
    run: handleFormatHumanSheetsAction_
  },
  bootstrap_phase1_vaults: {
    cap: 'bootstrap_phase1_vaults',
    staffOnly: true,
    denyMsg: 'Phase 1 vault provisioning requires verified Staff authorization.',
    run: handleBootstrapPhase1VaultsAction_
  },
  upsert_watchlist_dossier: { cap: 'upsert_watchlist_dossier', run: handleUpsertWatchlistDossierAction_ },
  rollback_watchlist_dossier: {
    cap: 'rollback_watchlist_dossier',
    staffOnly: true,
    denyMsg: 'Rolling back a Watchlist dossier requires verified Staff authorization.',
    run: handleRollbackWatchlistDossierAction_
  },
  upsert_staff_only: {
    cap: 'upsert_staff_only',
    staffOnly: true,
    denyMsg: 'Staff-Only vault access requires verified Staff authorization.',
    run: handleUpsertStaffOnlyAction_
  },
  pipeline_push_sweep_results: {
    cap: 'pipeline_push_sweep_results',
    denyMsg: 'Unauthorized sweep push.',
    run: handlePipelinePushSweepResultsAction_
  },
  list_pending_submissions: {
    cap: 'list_pending_submissions',
    staffOnly: true,
    denyMsg: 'Moderation queue requires Staff authorization.',
    run: handleListPendingModerationAction_
  },
  list_pending_moderation: {
    cap: 'list_pending_moderation',
    staffOnly: true,
    denyMsg: 'Moderation queue requires Staff authorization.',
    run: handleListPendingModerationAction_
  },
  moderate_submission: {
    cap: 'moderate_submission',
    staffOnly: true,
    denyMsg: 'Moderation actions require Staff authorization.',
    run: handleModerateSubmissionAction_
  },
  admin_approve: {
    cap: 'admin_approve',
    staffOnly: true,
    denyMsg: 'Staff authorization required to publish Approved_Edits overrides.',
    run: handleAdminApproveAction_
  }
};

/* ---------- Main Controller Factory ---------- */

function createAppsScriptController_(customEnv) {
  var env = customEnv || defaultHostEnv_();

  function handleDoGet(e) {
    return handleDoGetRequest_(env, e);
  }

  function handleDoPost(e) {
    var payload = {};
    try {
      payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    } catch (_parseErr) {
      return createJsonResponse_(env, { ok: false, error: 'Malformed JSON request body.' });
    }
    var action = String(payload.action || '').trim();

    // Decoupled Drive backup runs outside the 25s sheet mutation lock so slow Drive I/O never blocks human saves
    if (action === 'pipeline_create_drive_backup') {
      return handlePipelineDriveBackupAction_(env, payload);
    }

    var lock = (env.lockService && typeof env.lockService.getScriptLock === 'function') ? env.lockService.getScriptLock() : null;
    if (lock && typeof lock.waitLock === 'function') {
      lock.waitLock(25000);
    }
    try {
      var ss = env.spreadsheetApp.getActiveSpreadsheet();
      var spec = Object.prototype.hasOwnProperty.call(POST_ACTION_HANDLERS_, action) ? POST_ACTION_HANDLERS_[action] : null;
      if (spec) {
        var auth = resolveMonitoringAuth_(env, ss, payload);
        var capOk = Boolean(auth.authorized && auth.allowedActions && auth.allowedActions[spec.cap]);
        if (!capOk || (spec.staffOnly && auth.actorType !== 'staff')) {
          var errText = spec.staffOnly && (!auth.authorized || auth.actorType !== 'staff')
            ? (spec.denyMsg || auth.error || 'Access denied.')
            : (auth.error || spec.denyMsg || 'Access denied.');
          return createJsonResponse_(
            env,
            spec.omitOkOnDeny
              ? { authorized: false, error: errText }
              : { ok: false, authorized: false, error: errText }
          );
        }
        return spec.run({ env: env, ss: ss, payload: payload, auth: auth, action: action });
      }

      var rawSourceType = String(payload.source_type || 'Houston City Directory').trim();
      if (action === 'field_survey' || rawSourceType.toUpperCase() === 'FIELD_SURVEY_OBSERVATION') {
        return handleFieldSurveyIntake_(env, ss, payload);
      }
      return handlePublicCommunitySubmission_(env, ss, payload, rawSourceType);
    } finally {
      if (lock && typeof lock.releaseLock === 'function') {
        lock.releaseLock();
      }
    }
  }

  return {
    doGet: handleDoGet,
    doPost: handleDoPost,
    mergeUserRoamingStateServer_: mergeUserRoamingStateServer_,
    resolveMonitoringAuth_: resolveMonitoringAuth_,
    readTableObjects_: readTableObjects_,
    upsertTableObjectsBatch_: upsertTableObjectsBatch_
  };
}

function doGet(e) {
  return createAppsScriptController_(defaultHostEnv_()).doGet(e);
}

function doPost(e) {
  return createAppsScriptController_(defaultHostEnv_()).doPost(e);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    APPS_SCRIPT_VERSION: APPS_SCRIPT_VERSION_,
    TABLE_REGISTRY: TABLE_REGISTRY_,
    PIPELINE_MACHINE_PARCEL_COLS: PIPELINE_MACHINE_PARCEL_COLS_,
    SCREENER_WRITABLE_DECISION_COLS: SCREENER_WRITABLE_DECISION_COLS_,
    STAFF_ONLY_DECISION_COLS: STAFF_ONLY_DECISION_COLS_,
    SCREENER_WRITABLE_PARCEL_META_COLS: SCREENER_WRITABLE_PARCEL_META_COLS_,
    STAFF_ONLY_PARCEL_META_COLS: STAFF_ONLY_PARCEL_META_COLS_,
    SCREENER_ALLOWED_ROUTING_PATCH_KEYS: SCREENER_ALLOWED_ROUTING_PATCH_KEYS_,
    BUILDING_SUMMARY_MAX_CHARS: BUILDING_SUMMARY_MAX_CHARS_,
    DESIGNATION_NOTE_MAX_CHARS: DESIGNATION_NOTE_MAX_CHARS_,
    RECOMMENDED_OUTCOMES: RECOMMENDED_OUTCOMES_,
    VALID_THREAT_CATEGORY_KEYS: VALID_THREAT_CATEGORY_KEYS_,
    THREAT_CATEGORY_LEGACY_ALIASES: THREAT_CATEGORY_LEGACY_ALIASES_,
    ALLOWED_PREF_KEYS: ALLOWED_PREF_KEYS_,
    STAFF_ONLY_WATCHLIST_FIELD_SPECS: STAFF_ONLY_WATCHLIST_FIELD_SPECS_,
    STAFF_ONLY_WATCHLIST_DOSSIER_KEYS: STAFF_ONLY_WATCHLIST_FIELD_SPECS_.reduce(function(acc, s) {
      return acc.concat(s.keys);
    }, []),
    TERMINAL_OUTCOMES: TERMINAL_OUTCOMES_,
    PRIORITY_AREA_SEEDS: PRIORITY_AREA_SEEDS_,
    CLEARED_AREA_IDS_SENTINEL: CLEARED_AREA_IDS_SENTINEL_,
    POST_ACTION_HANDLERS: POST_ACTION_HANDLERS_,
    ADMIN_HUB_HUMAN_SHEET_SPECS: ADMIN_HUB_HUMAN_SHEET_SPECS_,
    ADMIN_HUB_MACHINE_TABS: ADMIN_HUB_MACHINE_TABS_,
    CHECKBOX_BOOLEAN_HEADERS: CHECKBOX_BOOLEAN_HEADERS_,
    resolveActorDisplayLabel_: resolveActorDisplayLabel_,
    buildAreaLookupIndex_: buildAreaLookupIndex_,
    resolveAssignedAreaTokens_: resolveAssignedAreaTokens_,
    isRoleRowExplicitlyActive_: isRoleRowExplicitlyActive_,
    applyHumanSheetUxFormatting_: applyHumanSheetUxFormatting_,
    buildAssignedAreasSidebarHtml_: buildAssignedAreasSidebarHtml_,
    formatCellForHeader_: formatCellForHeader_,
    classifyProtectionServer_: classifyProtectionServer_,
    computeAttentionServer_: computeAttentionServer_,
    inferTrackedAreaIdsServer_: inferTrackedAreaIdsServer_,
    isExplicitClearedAreaIdsServer_: isExplicitClearedAreaIdsServer_,
    parseDelimitedListServer_: parseDelimitedListServer_,
    resolveMergedAreaIdsServer_: resolveMergedAreaIdsServer_,
    normalizeHcadKeyServer_: normalizeHcadKeyServer_,
    createAppsScriptController: createAppsScriptController_,
    mergeUserRoamingStateServer_: mergeUserRoamingStateServer_,
    doGet: doGet,
    doPost: doPost
  };
}
