// Parses HTC trip-log CSVs (card 1 datalog). Header line starts with '#'.
// Columns used: Timestamp, LATITUDE, LONGITUDE, ERICCODE, DOORSTATE, CURRENT_NODE.

function splitCsv(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// "01/12/26 07:08:27" (dd/mm/yy) -> ms since epoch, read as local time.
function parseTime(s) {
  const m = s.match(/(\d\d)\/(\d\d)\/(\d\d)\s+(\d\d):(\d\d):(\d\d)/);
  return m ? new Date(2000 + +m[3], m[2] - 1, +m[1], +m[4], +m[5], +m[6]).getTime() : NaN;
}

export function parseTripLog(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return [];
  const header = splitCsv(lines[0].replace(/^#/, '')).map(h => h.trim().toUpperCase());
  const col = name => header.indexOf(name);
  const iT = col('TIMESTAMP'), iLat = col('LATITUDE'), iLon = col('LONGITUDE');
  const iCode = col('ERICCODE'), iDoor = col('DOORSTATE'), iNode = col('CURRENT_NODE');
  const rows = [];
  for (const line of lines.slice(1)) {
    if (line.startsWith('#')) continue;
    const f = splitCsv(line);
    const t = parseTime(f[iT] || '');
    if (!Number.isFinite(t)) continue;
    const code = (f[iCode] || '').trim();
    rows.push({
      t,
      lat: parseFloat(f[iLat]),
      lon: parseFloat(f[iLon]),
      code: /^\d+$/.test(code) ? code : '',
      door: f[iDoor] === '' ? null : f[iDoor] === '1',
      loggedNode: f[iNode] || '',
    });
  }
  return rows;
}

// Merge several logs into one time-ordered list.
export function mergeLogs(lists) {
  return lists.flat().sort((a, b) => a.t - b.t);
}
