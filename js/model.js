// Turns HTC.db rows into journeys, nodes and points.
// `query(sql)` must return an array of row arrays (sql.js or node:sqlite).

const stripZeros = s => String(s ?? '').trim().replace(/^0+/, '');
export { stripZeros };

export function buildModel(query) {
  const attrs = new Map();
  for (const [id, sym, val] of query('SELECT ID, SYMBOL, VALUE FROM attributes')) {
    let o = attrs.get(id);
    if (!o) attrs.set(id, (o = {}));
    o[sym] = val ?? '';
  }
  const nodeCues = new Map();
  for (const [id, cues] of query('SELECT LINKNODE_ID, CUES FROM link_nodes')) {
    nodeCues.set(id, (cues || '').split(',').filter(Boolean));
  }

  const point = id => {
    const a = attrs.get(id) || {};
    return { id, ...a, lat: Number(a.Latitude ?? a.lat), lon: Number(a.Longitude ?? a.long) };
  };

  const journeys = [];
  for (const [id, cues, selectable] of query('SELECT JOURNEY_ID, CUES, SELECTABLE FROM journeys')) {
    const a = attrs.get(id) || {};
    const nodes = (a.Nodes || '').split(',').filter(Boolean).map(nid => {
      const n = attrs.get(nid) || {};
      return {
        id: nid,
        stopType: n.StopType,
        radius: Number(n.TRANSITION_RADIUS) || 100,
        seq: Number(n.StopSeq),
        cues: nodeCues.get(nid) || [],
        point: point(n.POINTID),
      };
    });
    journeys.push({
      id, attrs: a, nodes,
      line: a.Line || '', name: a.Name || '', label: a.Id || id,
      codes: (a.DestinationCode || '').split(',').map(stripZeros).filter(Boolean),
      cues: (cues || '').split(',').filter(Boolean),
      selectable: selectable !== 0 && selectable !== '0',
    });
  }
  journeys.sort((x, y) => x.line.localeCompare(y.line, undefined, { numeric: true }) || x.name.localeCompare(y.name));

  const byCode = new Map();
  for (const j of journeys) for (const c of j.codes) if (!byCode.has(c)) byCode.set(c, j);

  return { attrs, journeys, byCode, journeyForCode: code => byCode.get(stripZeros(code)) || null };
}
