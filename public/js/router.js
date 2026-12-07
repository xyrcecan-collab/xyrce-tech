import { WIRE_NETS } from './catalog.js';

export const PX_PER_MM = 2;
export const MODULE_MM = 17.5;
export const MODULE_PX = MODULE_MM * PX_PER_MM; // 35 px per 1M
export const DEVICE_H_MM = 85;
export const DEVICE_H_PX = DEVICE_H_MM * PX_PER_MM; // 170 px
export const DIN_WINDOW_H_PX = 45 * PX_PER_MM; // 90 px plastron window
export const CAB_BUS_H_PX = 36; // 18 mm cabinet-mounted N/PE busbar

export function getNetInfo(netId) {
  return WIRE_NETS.find(n => n.id === netId) || WIRE_NETS[0];
}

export const BREAKER_VISUAL_TYPES = new Set(['mcb', 'rcbo', 'rcd', 'mccb']);

export function isBreakerDevice(device) {
  return Boolean(device && BREAKER_VISUAL_TYPES.has(device.visualType));
}

export function getTerminalMaxWires(device, terminal = null) {
  if (Number(terminal?.maxWires) > 0) return Number(terminal.maxWires);
  if (isBreakerDevice(device)) return 2;
  return null;
}

export function getTerminalWireCount(project, deviceId, terminalId) {
  let count = 0;
  for (const w of (project.wires || [])) {
    if (w.fromDeviceId === deviceId && w.fromTerminalId === terminalId) count++;
    else if (w.toDeviceId === deviceId && w.toTerminalId === terminalId) count++;
  }
  return count;
}

export function inferNetFromPole(poleType, fallbackNet = 'L') {
  switch (poleType) {
    case 'N': return 'N';
    case 'PE': return 'PE';
    case 'L1': return 'L1';
    case 'L2': return 'L2';
    case 'L3': return 'L3';
    case 'L': return 'L';
    case 'DC+': return 'DC24';
    case 'DC-': return 'DC0';
    case 'RS485': return 'RS485';
    case 'SIG': return 'SIG';
    default: return fallbackNet || 'L';
  }
}

export function getEnclosureLayout(enc) {
  const isShmp = enc.enclosureType === 'shmp';
  const rows = Math.max(isShmp ? 0 : 1, Number(enc.rows ?? 2));
  const modulesPerRow = Math.max(6, Number(enc.modulesPerRow) || 12);
  const railPitchMm = Math.max(120, Number(enc.railPitchMm) || 155);
  const sideChannelMm = Math.max(25, Number(enc.sideChannelMm) || 55);
  const topMarginMm = Math.max(30, Number(enc.topMarginMm) || 52);
  const bottomMarginMm = Math.max(30, Number(enc.bottomMarginMm) || 52);

  const sideChannelPx = sideChannelMm * PX_PER_MM;
  const topMarginPx = Math.max(134, topMarginMm * PX_PER_MM);
  const bottomMarginPx = Math.max(134, bottomMarginMm * PX_PER_MM);
  const railPitchPx = railPitchMm * PX_PER_MM;
  const railWidthPx = modulesPerRow * MODULE_PX;

  const wallPad = 24;
  const railOffsetsMm = Array.isArray(enc.railOffsetsMm)
    ? enc.railOffsetsMm.map(v => Number(v) || 0)
    : [];
  const railY = (r) => topMarginPx + r * railPitchPx + (railOffsetsMm[r] || 0) * PX_PER_MM;

  let maxRailBottom = 0;
  for (let r = 0; r < rows; r++) {
    maxRailBottom = Math.max(maxRailBottom, railY(r) + DEVICE_H_PX);
  }

  const calcWidth = (wallPad + sideChannelPx) * 2 + railWidthPx;
  const calcHeight = rows > 0
    ? Math.max(topMarginPx + DEVICE_H_PX, maxRailBottom) + bottomMarginPx
    : topMarginPx + bottomMarginPx + 180;

  const width = isShmp ? Math.max(calcWidth, (Number(enc.widthMm) || 500) * PX_PER_MM) : calcWidth;
  const height = isShmp ? Math.max(calcHeight, (Number(enc.heightMm) || 650) * PX_PER_MM) : calcHeight;
  const railX = Math.max(wallPad + sideChannelPx, Math.round((width - railWidthPx) / 2));

  const topBarY = 34;
  const botBarY = height - 24 - CAB_BUS_H_PX;
  const plateX = 20;
  const plateY = 20;
  const plateW = width - 40;
  const plateH = height - 40;
  const ductWidthMm = Math.max(20, Number(enc.ductWidthMm) || 40);

  return {
    isShmp,
    rows,
    modulesPerRow,
    railPitchMm,
    sideChannelMm,
    sideChannelPx,
    topMarginPx,
    effectiveTopMarginMm: Math.round(topMarginPx / PX_PER_MM),
    bottomMarginPx,
    railPitchPx,
    railWidthPx,
    railOffsetsMm,
    wallPad,
    railX,
    width,
    height,
    widthMm: Math.round(width / PX_PER_MM),
    heightMm: Math.round(height / PX_PER_MM),
    depthMm: Number(enc.depthMm) || 220,
    plateX,
    plateY,
    plateW,
    plateH,
    ductWidthMm,
    ductWidthPx: ductWidthMm * PX_PER_MM,
    topBarY,
    botBarY,
    leftDuctBaseX: railX - 18,
    rightDuctBaseX: railX + railWidthPx + 18,
    railY
  };
}

export function getAllRails(project) {
  const layout = getEnclosureLayout(project.enclosure);
  const rails = [];
  for (let r = 0; r < layout.rows; r++) {
    rails.push({
      id: null,
      isCustom: false,
      row: r,
      railKey: `std:${r}`,
      label: `R${r + 1}`,
      x: layout.railX,
      y: layout.railY(r),
      modules: layout.modulesPerRow,
      widthPx: layout.railWidthPx,
      layout
    });
  }
  for (const cr of (project.dinRails || [])) {
    const mods = Math.max(2, Number(cr.modules) || 12);
    const xMm = Number(cr.xMm) ?? 20;
    const yMm = Number(cr.yMm) ?? 20;
    rails.push({
      id: cr.id,
      isCustom: true,
      row: -1,
      railKey: `cr:${cr.id}`,
      label: cr.label || 'D',
      x: layout.plateX + xMm * PX_PER_MM,
      y: layout.plateY + yMm * PX_PER_MM,
      xMm,
      yMm,
      modules: mods,
      widthPx: mods * MODULE_PX,
      layout
    });
  }
  return rails;
}

export function getRailGeom(project, row, railId = null) {
  const rails = getAllRails(project);
  if (railId) {
    return rails.find(r => r.isCustom && r.id === railId) || null;
  }
  return rails.find(r => !r.isCustom && r.row === row) || null;
}

export function getDuctBounds(project, duct) {
  const layout = getEnclosureLayout(project.enclosure);
  const isVert = duct.orientation === 'v';
  const wMm = isVert ? (Number(duct.widthMm) || 40) : (Number(duct.lengthMm) || 300);
  const hMm = isVert ? (Number(duct.lengthMm) || 300) : (Number(duct.widthMm) || 40);
  return {
    x: layout.plateX + (Number(duct.xMm) || 15) * PX_PER_MM,
    y: layout.plateY + (Number(duct.yMm) || 15) * PX_PER_MM,
    w: wMm * PX_PER_MM,
    h: hMm * PX_PER_MM,
    wMm,
    hMm,
    layout
  };
}

export function getDeviceBounds(project, device) {
  const layout = getEnclosureLayout(project.enclosure);
  if (device.mountZone === 'plate') {
    return {
      x: layout.plateX + (Number(device.xMm) || 20) * PX_PER_MM,
      y: layout.plateY + (Number(device.yMm) || 20) * PX_PER_MM,
      w: (Number(device.widthMm) || 80) * PX_PER_MM,
      h: (Number(device.heightMm) || 120) * PX_PER_MM,
      layout
    };
  }
  const w = device.widthMm ? Number(device.widthMm) * PX_PER_MM : device.modules * MODULE_PX;
  if (device.mountZone === 'top') {
    return { x: layout.railX + device.slot * MODULE_PX, y: layout.topBarY, w, h: CAB_BUS_H_PX, layout };
  }
  if (device.mountZone === 'bottom') {
    return { x: layout.railX + device.slot * MODULE_PX, y: layout.botBarY, w, h: CAB_BUS_H_PX, layout };
  }
  const rail = device.railId
    ? getRailGeom(project, device.row, device.railId)
    : getRailGeom(project, device.row, null);
  const rx = rail ? rail.x : layout.railX;
  const ry = rail ? rail.y : layout.railY(device.row);
  const h = device.heightMm ? Number(device.heightMm) * PX_PER_MM : DEVICE_H_PX;
  const x = rx + device.slot * MODULE_PX;
  const y = ry + (DEVICE_H_PX - h) / 2;
  return { x, y, w, h, layout };
}

export function getTerminalPos(project, device, terminalId) {
  const term = (device.terminals || []).find(t => t.id === terminalId);
  if (!term) return null;
  const bounds = getDeviceBounds(project, device);
  const x = bounds.x + bounds.w * term.offsetRatio;
  if (device.mountZone === 'plate') {
    const yOff = Number(term.yOffsetPx) || 7;
    return {
      x,
      y: term.side === 'top' ? bounds.y + yOff : bounds.y + bounds.h - yOff,
      edgeY: term.side === 'top' ? bounds.y : bounds.y + bounds.h,
      yOffsetPx: yOff,
      side: term.side,
      dir: term.side === 'top' ? -1 : 1,
      row: -99,
      railKey: 'plate',
      isPlate: true,
      isCustomRail: false,
      terminal: term
    };
  }
  if (device.mountZone === 'top') {
    return {
      x,
      y: bounds.y + bounds.h - 7,
      side: 'bottom',
      dir: 1,
      row: -1,
      railKey: 'top',
      isPlate: false,
      isCustomRail: false,
      terminal: term
    };
  }
  if (device.mountZone === 'bottom') {
    return {
      x,
      y: bounds.y + 7,
      side: 'top',
      dir: -1,
      row: bounds.layout.rows,
      railKey: 'bottom',
      isPlate: false,
      isCustomRail: false,
      terminal: term
    };
  }
  const isCustomRail = Boolean(device.railId);
  const yOff = Number(term.yOffsetPx) || 7;
  const y = term.side === 'top' ? bounds.y + yOff : bounds.y + bounds.h - yOff;
  return {
    x,
    y,
    side: term.side,
    dir: term.side === 'top' ? -1 : 1,
    row: isCustomRail ? -1 : device.row,
    railKey: isCustomRail ? `cr:${device.railId}` : `std:${device.row}`,
    isPlate: false,
    isCustomRail,
    terminal: term
  };
}

function simplifyPoints(pts) {
  if (pts.length <= 2) return pts;
  const dedup = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = dedup[dedup.length - 1];
    if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) > 0.5) {
      dedup.push(pts[i]);
    }
  }
  if (dedup.length <= 2) return dedup;
  const res = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = res[res.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5;
    const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5;
    if (!sameX && !sameY) {
      res.push(b);
    }
  }
  res.push(dedup[dedup.length - 1]);
  return res;
}

function buildRoundedOrthogonalPath(rawPts, radius = 5) {
  const pts = simplifyPoints(rawPts);
  if (pts.length === 0) return { pathD: '', points: pts, lengthPx: 0, labelPos: { x: 0, y: 0 } };
  if (pts.length === 1) return { pathD: `M ${pts[0].x} ${pts[0].y}`, points: pts, lengthPx: 0, labelPos: pts[0] };

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  let totalLen = 0;
  let bestSegLen = -1;
  let labelPos = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };

  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const segLen = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    totalLen += segLen;
    if (segLen > bestSegLen) {
      bestSegLen = segLen;
      labelPos = { x: (prev.x + curr.x) / 2, y: (prev.y + curr.y) / 2 };
    }
  }

  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];

    const v1x = p1.x - p0.x;
    const v1y = p1.y - p0.y;
    const len1 = Math.hypot(v1x, v1y);

    const v2x = p2.x - p1.x;
    const v2y = p2.y - p1.y;
    const len2 = Math.hypot(v2x, v2y);

    const r = Math.min(radius, len1 / 2.2, len2 / 2.2);
    if (r < 1) {
      d += ` L ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
      continue;
    }

    const enterX = p1.x - (v1x / len1) * r;
    const enterY = p1.y - (v1y / len1) * r;
    const exitX = p1.x + (v2x / len2) * r;
    const exitY = p1.y + (v2y / len2) * r;

    d += ` L ${enterX.toFixed(1)} ${enterY.toFixed(1)} Q ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} ${exitX.toFixed(1)} ${exitY.toFixed(1)}`;
  }

  const last = pts[pts.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;

  return { pathD: d, points: pts, lengthPx: totalLen, labelPos };
}

export function routeAllWires(project) {
  const layout = getEnclosureLayout(project.enclosure);
  const devMap = new Map((project.devices || []).map(d => [d.id, d]));

  const rowLaneCounts = new Map();
  const ductLaneCounts = { left: 0, right: 0 };
  const interRowLaneCounts = new Map();

  function allocRowLane(row, side) {
    const key = `${row}:${side}`;
    const idx = rowLaneCounts.get(key) || 0;
    rowLaneCounts.set(key, idx + 1);
    return idx;
  }

  function allocInterRowLane(topRow) {
    const key = `inter:${topRow}`;
    const idx = interRowLaneCounts.get(key) || 0;
    interRowLaneCounts.set(key, idx + 1);
    return idx;
  }

  function allocDuctLane(side) {
    const idx = ductLaneCounts[side] || 0;
    ductLaneCounts[side] = idx + 1;
    return idx;
  }

  const busbarSides = new Set(
    (project.busbars || []).map(b => `${b.railId ? `cr:${b.railId}` : `std:${b.row}`}:${b.side || 'top'}`)
  );

  const activeDucts = (project.enclosure.showPerforatedDucts !== false && Array.isArray(project.cableDucts))
    ? project.cableDucts
    : [];

  const horizDucts = activeDucts
    .filter(d => d.orientation !== 'v')
    .map(d => {
      const b = getDuctBounds(project, d);
      return { id: d.id, x1: b.x, x2: b.x + b.w, y1: b.y, y2: b.y + b.h, cy: b.y + b.h / 2, hPx: b.h };
    });

  const vertDuctsAll = activeDucts
    .filter(d => d.orientation === 'v')
    .map(d => {
      const b = getDuctBounds(project, d);
      return { id: d.id, x1: b.x, x2: b.x + b.w, y1: b.y, y2: b.y + b.h, cx: b.x + b.w / 2, wPx: b.w };
    })
    .sort((a, b) => a.cx - b.cx);

  const vertDucts = layout.isShmp ? vertDuctsAll : [];
  const useDuctRouting = Boolean(project.enclosure.routeWiresInDucts) && (horizDucts.length > 0 || vertDuctsAll.length > 0);

  const centeredLaneCounts = new Map();
  function allocCenteredOffset(key, spanPx, step = 5) {
    const idx = centeredLaneCounts.get(key) || 0;
    centeredLaneCounts.set(key, idx + 1);
    const usable = Math.max(6, spanPx - 14);
    const maxSlots = Math.max(1, Math.floor(usable / step) + 1);
    const k = idx % maxSlots;
    const signed = k === 0 ? 0 : (k % 2 === 1 ? Math.ceil(k / 2) : -Math.ceil(k / 2));
    return Math.max(-usable / 2, Math.min(usable / 2, signed * step));
  }

  function clampVal(v, lo, hi) {
    return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
  }

  function findHorizDuctForTerminal(term, hDucts) {
    let best = null;
    let bestScore = Infinity;
    for (const hd of hDucts) {
      if (term.dir < 0 ? hd.cy >= term.y - 4 : hd.cy <= term.y + 4) continue;
      const vertDist = Math.abs(hd.cy - term.y);
      if (vertDist > 220) continue;
      const horizGap = term.x < hd.x1 ? (hd.x1 - term.x) : (term.x > hd.x2 ? (term.x - hd.x2) : 0);
      const coversX = horizGap <= 30;
      if (!coversX && (horizGap > 120 || vertDist > 140)) continue;
      const score = vertDist + (coversX ? 0 : 80 + horizGap * 0.5);
      if (score < bestScore) {
        bestScore = score;
        best = hd;
      }
    }
    return best;
  }

  function pickVertDuct(from, to, y1, y2, vDucts, ductSide) {
    if (vDucts.length === 0) return null;
    if (ductSide === 'left') return vDucts[0];
    if (ductSide === 'right') return vDucts[vDucts.length - 1];
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    let chosen = vDucts[0];
    let bestScore = Infinity;
    for (const vd of vDucts) {
      let coverPenalty = 0;
      if (minY < vd.y1 - 20) coverPenalty += (vd.y1 - minY) * 2;
      if (maxY > vd.y2 + 20) coverPenalty += (maxY - vd.y2) * 2;
      const score = Math.abs(from.x - vd.cx) + Math.abs(to.x - vd.cx) + coverPenalty;
      if (score < bestScore) {
        bestScore = score;
        chosen = vd;
      }
    }
    return chosen;
  }

  const rawList = [];
  const termEndGroups = new Map();
  const wiresList = project.wires || [];
  for (let idx = 0; idx < wiresList.length; idx++) {
    const w = wiresList[idx];
    const fromDev = devMap.get(w.fromDeviceId);
    const toDev = devMap.get(w.toDeviceId);
    if (!fromDev || !toDev) continue;

    const baseFrom = getTerminalPos(project, fromDev, w.fromTerminalId);
    const baseTo = getTerminalPos(project, toDev, w.toTerminalId);
    if (!baseFrom || !baseTo) continue;

    rawList.push({ idx, w, fromDev, toDev, baseFrom, baseTo });

    const fKey = `${w.fromDeviceId}:${w.fromTerminalId}`;
    if (!termEndGroups.has(fKey)) termEndGroups.set(fKey, []);
    termEndGroups.get(fKey).push({
      wireId: w.id,
      endKind: 'from',
      wireIndex: idx,
      dev: fromDev,
      term: baseFrom.terminal,
      selfX: baseFrom.x,
      otherX: baseTo.x
    });

    const tKey = `${w.toDeviceId}:${w.toTerminalId}`;
    if (!termEndGroups.has(tKey)) termEndGroups.set(tKey, []);
    termEndGroups.get(tKey).push({
      wireId: w.id,
      endKind: 'to',
      wireIndex: idx,
      dev: toDev,
      term: baseTo.terminal,
      selfX: baseTo.x,
      otherX: baseFrom.x
    });
  }

  const offsetByWireEnd = new Map();
  for (const entries of termEndGroups.values()) {
    if (entries.length < 2) continue;
    const dev = entries[0].dev;
    const term = entries[0].term;
    const bounds = getDeviceBounds(project, dev);
    const yOff = Number(term?.yOffsetPx) || 7;
    const xs = (dev.terminals || [])
      .filter(t => t.side === term?.side && Math.abs((Number(t.yOffsetPx) || 7) - yOff) < 6)
      .map(t => bounds.w * t.offsetRatio)
      .sort((a, b) => a - b);
    let minSp = bounds.w;
    for (let i = 1; i < xs.length; i++) {
      minSp = Math.min(minSp, xs[i] - xs[i - 1]);
    }
    const spread = minSp >= 24 ? 4.5 : Math.min(4.5, Math.max(2, (minSp - 4) * 0.22));

    entries.sort((a, b) => {
      if (Math.abs(a.otherX - b.otherX) >= 1) return a.otherX - b.otherX;
      if (a.selfX < a.otherX) return b.wireIndex - a.wireIndex;
      return a.wireIndex - b.wireIndex;
    });

    const n = entries.length;
    for (let i = 0; i < n; i++) {
      const dx = n === 2 ? (i === 0 ? -spread : spread) : (-spread + (2 * spread * i) / (n - 1));
      offsetByWireEnd.set(`${entries[i].wireId}:${entries[i].endKind}`, {
        dx,
        slotIdx: i,
        slotCount: n
      });
    }
  }

  const routed = [];

  for (const { w, fromDev, toDev, baseFrom, baseTo } of rawList) {
    const fromAdj = offsetByWireEnd.get(`${w.id}:from`) || { dx: 0, slotIdx: 0, slotCount: 1 };
    const toAdj = offsetByWireEnd.get(`${w.id}:to`) || { dx: 0, slotIdx: 0, slotCount: 1 };
    const from = { ...baseFrom, x: baseFrom.x + fromAdj.dx, slotIdx: fromAdj.slotIdx, slotCount: fromAdj.slotCount };
    const to = { ...baseTo, x: baseTo.x + toAdj.dx, slotIdx: toAdj.slotIdx, slotCount: toAdj.slotCount };

    const manualOffset = Number(w.offset) || 0;
    const laneStep = 7;
    const extraY = (term) => Math.max(0, (Number(term.yOffsetPx) || 7) - 7);
    const exitFor = (railKey, row, side, isPlate = false) => {
      if (isPlate) return 18;
      if (railKey === 'top' || railKey === 'bottom') return 14;
      return busbarSides.has(`${railKey}:${side}`) ? 38 : 18;
    };
    const baseExit = exitFor(from.railKey, from.row, from.side, from.isPlate);
    let rawPoints = [];

    const facingAdjacent =
      !from.isPlate && !to.isPlate &&
      !from.isCustomRail && !to.isCustomRail &&
      Math.abs(from.row - to.row) === 1 &&
      ((from.row < to.row && from.side === 'bottom' && to.side === 'top') ||
       (from.row > to.row && from.side === 'top' && to.side === 'bottom'));

    const samePlateCorridor =
      from.isPlate && to.isPlate && from.side === to.side && Math.abs((from.edgeY ?? from.y) - (to.edgeY ?? to.y)) < 40;

    if (useDuctRouting) {
      const hdFrom = findHorizDuctForTerminal(from, horizDucts);
      const hdTo = findHorizDuctForTerminal(to, horizDucts);
      const autoSide = !w.ductSide || w.ductSide === 'auto';

      if (hdFrom && hdTo && hdFrom.id === hdTo.id && autoSide) {
        const yLane = clampVal(
          hdFrom.cy + allocCenteredOffset(`hd:${hdFrom.id}`, hdFrom.hPx, 5) + manualOffset,
          hdFrom.y1 + 6,
          hdFrom.y2 - 6
        );
        rawPoints = [
          { x: from.x, y: from.y },
          { x: from.x, y: yLane },
          { x: to.x,   y: yLane },
          { x: to.x,   y: to.y }
        ];
      } else if (samePlateCorridor && !hdFrom && !hdTo && autoSide) {
        const laneIdx = allocRowLane(Math.round((from.edgeY ?? from.y) / 30), from.side);
        const baseAnchor = from.side === 'top'
          ? Math.min(from.edgeY !== undefined ? from.edgeY + 7 : from.y, to.edgeY !== undefined ? to.edgeY + 7 : to.y)
          : Math.max(from.edgeY !== undefined ? from.edgeY - 7 : from.y, to.edgeY !== undefined ? to.edgeY - 7 : to.y);
        const corridorY = baseAnchor + from.dir * (18 + (laneIdx % 10) * laneStep + manualOffset);
        rawPoints = [
          { x: from.x, y: from.y },
          { x: from.x, y: corridorY },
          { x: to.x,   y: corridorY },
          { x: to.x,   y: to.y }
        ];
      } else if (!from.isPlate && !to.isPlate && from.railKey === to.railKey && from.side === to.side && !hdFrom && autoSide) {
        const laneIdx = allocRowLane(from.railKey, from.side);
        const anchorY = from.side === 'top'
          ? Math.min(from.y - extraY(from), to.y - extraY(to))
          : Math.max(from.y + extraY(from), to.y + extraY(to));
        const corridorY = anchorY + from.dir * (baseExit + (laneIdx % 10) * laneStep + manualOffset);
        rawPoints = [
          { x: from.x, y: from.y },
          { x: from.x, y: corridorY },
          { x: to.x,   y: corridorY },
          { x: to.x,   y: to.y }
        ];
      } else if (facingAdjacent && !hdFrom && !hdTo && autoSide) {
        const topRow = Math.min(from.row, to.row);
        const laneIdx = allocInterRowLane(topRow);
        let topRailBottomY;
        let botRailTopY;
        if (topRow === -1) {
          topRailBottomY = layout.topBarY + CAB_BUS_H_PX;
          botRailTopY = busbarSides.has('0:top') ? layout.railY(0) - 24 : layout.railY(0);
        } else if (topRow === layout.rows - 1) {
          topRailBottomY = busbarSides.has(`${topRow}:bottom`)
            ? layout.railY(topRow) + DEVICE_H_PX + 24
            : layout.railY(topRow) + DEVICE_H_PX;
          botRailTopY = layout.botBarY;
        } else {
          topRailBottomY = layout.railY(topRow) + DEVICE_H_PX;
          botRailTopY = layout.railY(topRow + 1);
        }
        const gap = Math.max(28, botRailTopY - topRailBottomY);
        const centerGapY = topRailBottomY + gap * 0.5;
        const signedSlot = (laneIdx % 2 === 0 ? 1 : -1) * Math.ceil(laneIdx / 2);
        const midY = Math.max(
          topRailBottomY + 10,
          Math.min(botRailTopY - 10, centerGapY + signedSlot * laneStep + manualOffset)
        );
        rawPoints = [
          { x: from.x, y: from.y },
          { x: from.x, y: midY },
          { x: to.x,   y: midY },
          { x: to.x,   y: to.y }
        ];
      } else {
        const y1 = hdFrom
          ? clampVal(
              hdFrom.cy + allocCenteredOffset(`hd:${hdFrom.id}`, hdFrom.hPx, 5) + manualOffset,
              hdFrom.y1 + 6,
              hdFrom.y2 - 6
            )
          : from.y + from.dir * (
              exitFor(from.railKey, from.row, from.side, from.isPlate) +
              extraY(from) +
              (allocRowLane(from.isPlate ? `p_${Math.round((from.edgeY ?? from.y) / 25)}` : from.railKey, from.side) % 10) * laneStep +
              manualOffset
            );
        const y2 = hdTo
          ? clampVal(
              hdTo.cy + allocCenteredOffset(`hd:${hdTo.id}`, hdTo.hPx, 5) + manualOffset,
              hdTo.y1 + 6,
              hdTo.y2 - 6
            )
          : to.y + to.dir * (
              exitFor(to.railKey, to.row, to.side, to.isPlate) +
              extraY(to) +
              (allocRowLane(to.isPlate ? `p_${Math.round((to.edgeY ?? to.y) / 25)}` : to.railKey, to.side) % 10) * laneStep +
              manualOffset
            );

        let ductX;
        const vd = pickVertDuct(from, to, y1, y2, vertDuctsAll, w.ductSide);
        if (vd) {
          ductX = clampVal(
            vd.cx + allocCenteredOffset(`vd:${vd.id}`, vd.wPx, 5),
            vd.x1 + 6,
            vd.x2 - 6
          );
        } else {
          let ductSide = w.ductSide;
          if (!ductSide || ductSide === 'auto') {
            const distLeft = Math.abs(from.x - layout.leftDuctBaseX) + Math.abs(to.x - layout.leftDuctBaseX);
            const distRight = Math.abs(from.x - layout.rightDuctBaseX) + Math.abs(to.x - layout.rightDuctBaseX);
            ductSide = distLeft <= distRight ? 'left' : 'right';
          }
          const ductLane = allocDuctLane(ductSide);
          const maxDuctSpread = Math.max(12, layout.sideChannelPx - 28);
          const ductShift = (ductLane * laneStep) % maxDuctSpread;
          ductX = ductSide === 'left'
            ? layout.leftDuctBaseX - ductShift
            : layout.rightDuctBaseX + ductShift;
        }

        rawPoints = [
          { x: from.x, y: from.y },
          { x: from.x, y: y1 },
          { x: ductX,  y: y1 },
          { x: ductX,  y: y2 },
          { x: to.x,   y: y2 },
          { x: to.x,   y: to.y }
        ];
      }
    } else if (samePlateCorridor) {
      const laneIdx = allocRowLane(Math.round((from.edgeY ?? from.y) / 30), from.side);
      const baseAnchor = from.side === 'top'
        ? Math.min(from.edgeY !== undefined ? from.edgeY + 7 : from.y, to.edgeY !== undefined ? to.edgeY + 7 : to.y)
        : Math.max(from.edgeY !== undefined ? from.edgeY - 7 : from.y, to.edgeY !== undefined ? to.edgeY - 7 : to.y);
      const corridorY = baseAnchor + from.dir * (18 + (laneIdx % 10) * laneStep + manualOffset);
      rawPoints = [
        { x: from.x, y: from.y },
        { x: from.x, y: corridorY },
        { x: to.x,   y: corridorY },
        { x: to.x,   y: to.y }
      ];
    } else if (!from.isPlate && !to.isPlate && from.railKey === to.railKey && from.side === to.side) {
      // Same rail, same side (e.g. jumper chain along top or bottom)
      const laneIdx = allocRowLane(from.railKey, from.side);
      const anchorY = from.side === 'top'
        ? Math.min(from.y - extraY(from), to.y - extraY(to))
        : Math.max(from.y + extraY(from), to.y + extraY(to));
      const corridorY = anchorY + from.dir * (baseExit + (laneIdx % 10) * laneStep + manualOffset);
      rawPoints = [
        { x: from.x, y: from.y },
        { x: from.x, y: corridorY },
        { x: to.x,   y: corridorY },
        { x: to.x,   y: to.y }
      ];
    } else if (facingAdjacent && (!w.ductSide || w.ductSide === 'auto')) {
      // Directly across adjacent inter-rail space (including top/bottom cabinet busbar channels)
      const topRow = Math.min(from.row, to.row);
      const laneIdx = allocInterRowLane(topRow);
      let topRailBottomY;
      let botRailTopY;
      if (topRow === -1) {
        topRailBottomY = layout.topBarY + CAB_BUS_H_PX;
        botRailTopY = busbarSides.has('0:top') ? layout.railY(0) - 24 : layout.railY(0);
      } else if (topRow === layout.rows - 1) {
        topRailBottomY = busbarSides.has(`${topRow}:bottom`)
          ? layout.railY(topRow) + DEVICE_H_PX + 24
          : layout.railY(topRow) + DEVICE_H_PX;
        botRailTopY = layout.botBarY;
      } else {
        topRailBottomY = layout.railY(topRow) + DEVICE_H_PX;
        botRailTopY = layout.railY(topRow + 1);
      }
      const gap = Math.max(28, botRailTopY - topRailBottomY);
      const centerGapY = topRailBottomY + gap * 0.5;
      // Spread symmetrically around gap center
      const signedSlot = (laneIdx % 2 === 0 ? 1 : -1) * Math.ceil(laneIdx / 2);
      const midY = Math.max(
        topRailBottomY + 10,
        Math.min(botRailTopY - 10, centerGapY + signedSlot * laneStep + manualOffset)
      );

      rawPoints = [
        { x: from.x, y: from.y },
        { x: from.x, y: midY },
        { x: to.x,   y: midY },
        { x: to.x,   y: to.y }
      ];
    } else {
      // Route via vertical cable duct (left, right, or actual SHMP vertical cable duct)
      let ductX;
      if (vertDucts.length > 0) {
        let chosen = vertDucts[0];
        if (w.ductSide === 'left') {
          chosen = vertDucts[0];
        } else if (w.ductSide === 'right') {
          chosen = vertDucts[vertDucts.length - 1];
        } else {
          let bestDist = Infinity;
          for (const vd of vertDucts) {
            const dist = Math.abs(from.x - vd.cx) + Math.abs(to.x - vd.cx);
            if (dist < bestDist) {
              bestDist = dist;
              chosen = vd;
            }
          }
        }
        const lane = allocDuctLane(`vd:${chosen.id}`);
        const spread = Math.max(8, chosen.wPx - 14);
        const half = spread / 2;
        const offsetInDuct = ((lane * 5) % spread) - half;
        ductX = chosen.cx + offsetInDuct;
      } else {
        let ductSide = w.ductSide;
        if (!ductSide || ductSide === 'auto') {
          const distLeft = Math.abs(from.x - layout.leftDuctBaseX) + Math.abs(to.x - layout.leftDuctBaseX);
          const distRight = Math.abs(from.x - layout.rightDuctBaseX) + Math.abs(to.x - layout.rightDuctBaseX);
          ductSide = distLeft <= distRight ? 'left' : 'right';
        }
        const ductLane = allocDuctLane(ductSide);
        const maxDuctSpread = Math.max(12, layout.sideChannelPx - 28);
        const ductShift = (ductLane * laneStep) % maxDuctSpread;
        ductX = ductSide === 'left'
          ? layout.leftDuctBaseX - ductShift
          : layout.rightDuctBaseX + ductShift;
      }

      const laneFrom = allocRowLane(from.isPlate ? `p_${Math.round((from.edgeY ?? from.y) / 25)}` : from.railKey, from.side);
      const laneTo = allocRowLane(to.isPlate ? `p_${Math.round((to.edgeY ?? to.y) / 25)}` : to.railKey, to.side);

      const y1 = from.y + from.dir * (exitFor(from.railKey, from.row, from.side, from.isPlate) + extraY(from) + (laneFrom % 10) * laneStep + manualOffset);
      const y2 = to.y + to.dir * (exitFor(to.railKey, to.row, to.side, to.isPlate) + extraY(to) + (laneTo % 10) * laneStep + manualOffset);

      rawPoints = [
        { x: from.x, y: from.y },
        { x: from.x, y: y1 },
        { x: ductX,  y: y1 },
        { x: ductX,  y: y2 },
        { x: to.x,   y: y2 },
        { x: to.x,   y: to.y }
      ];
    }

    const built = buildRoundedOrthogonalPath(rawPoints, 5);
    const lengthMm = Math.round(built.lengthPx / PX_PER_MM + 60);

    routed.push({
      wire: w,
      from,
      to,
      fromDev,
      toDev,
      netInfo: getNetInfo(w.net),
      pathD: built.pathD,
      points: built.points,
      labelPos: built.labelPos,
      lengthMm
    });
  }

  return routed;
}

export function computeConsumables(project, routedWires, settings = null) {
  const wireGroups = new Map();
  const terminalConnections = new Map();
  const wireReservePct = Math.max(0, Number(settings?.wireReservePct ?? 15));

  function addTermConn(devId, termId, wire) {
    const key = `${devId}:${termId}`;
    if (!terminalConnections.has(key)) terminalConnections.set(key, []);
    terminalConnections.get(key).push(wire);
  }

  for (const rw of routedWires) {
    const w = rw.wire;
    const netInfo = rw.netInfo;
    const grade = w.grade || 'ПуГВ (ПВ-3)';
    const section = Number(w.section) || 2.5;
    const gKey = `${grade}|${w.net}|${section}`;

    if (!wireGroups.has(gKey)) {
      wireGroups.set(gKey, {
        grade,
        net: w.net,
        netLabel: netInfo.label,
        color: netInfo.color,
        section,
        rawMm: 0,
        count: 0
      });
    }
    const grp = wireGroups.get(gKey);
    grp.rawMm += rw.lengthMm;
    grp.count += 1;

    addTermConn(w.fromDeviceId, w.fromTerminalId, w);
    addTermConn(w.toDeviceId, w.toTerminalId, w);
  }

  const wiresSummary = Array.from(wireGroups.values()).map(g => {
    const rawM = g.rawMm / 1000;
    const withReserveM = Math.ceil(rawM * (1 + wireReservePct / 100) * 10) / 10;
    const pricePerM = Math.round(14 + g.section * 11);
    return {
      ...g,
      rawM: Math.round(rawM * 100) / 100,
      withReserveM,
      pricePerM,
      totalPrice: Math.round(withReserveM * pricePerM)
    };
  }).sort((a, b) => b.section - a.section || a.net.localeCompare(b.net));

  // Ferrules НШВИ / НШВИ(2)
  const ferrulesMap = new Map();
  function addFerrule(type, section, qty = 1) {
    const key = `${type}|${section}`;
    if (!ferrulesMap.has(key)) {
      ferrulesMap.set(key, { type, section, qty: 0, unitPrice: type === 'НШВИ(2)' ? 5 : 3 });
    }
    ferrulesMap.get(key).qty += qty;
  }

  for (const wires of terminalConnections.values()) {
    if (wires.length === 1) {
      addFerrule('НШВИ', Number(wires[0].section) || 2.5, 1);
    } else if (wires.length === 2) {
      const maxSec = Math.max(Number(wires[0].section) || 2.5, Number(wires[1].section) || 2.5);
      addFerrule('НШВИ(2)', maxSec, 1);
    } else if (wires.length > 2) {
      const maxSec = Math.max(...wires.map(x => Number(x.section) || 2.5));
      addFerrule('НШВИ(2)', maxSec, 1);
      for (let i = 2; i < wires.length; i++) {
        addFerrule('НШВИ', Number(wires[i].section) || 2.5, 1);
      }
    }
  }

  const ferrules = Array.from(ferrulesMap.values())
    .map(f => ({ ...f, totalPrice: f.qty * f.unitPrice }))
    .sort((a, b) => a.type.localeCompare(b.type) || a.section - b.section);

  const enc = project.enclosure;
  const layout = getEnclosureLayout(enc);
  const customRails = project.dinRails || [];
  const stdDinM = layout.rows * (enc.modulesPerRow * MODULE_MM + 35) / 1000;
  const customDinM = customRails.reduce((s, r) => s + (Math.max(2, Number(r.modules) || 12) * MODULE_MM + 35) / 1000, 0);
  const dinRailM = Math.ceil((stdDinM + customDinM) * 10) / 10;
  const dinRailPrice = Math.round(dinRailM * 260);
  const dinRailCount = layout.rows + customRails.length;
  const stopClampsQty = dinRailCount * 2;
  const stopClampsPrice = stopClampsQty * 45;

  let perfDuctM = 0;
  let perfDuctPrice = 0;
  const ductWidthMm = layout.ductWidthMm;
  const perfDuctGroups = [];

  if (Array.isArray(project.cableDucts)) {
    const grpMap = new Map();
    for (const d of project.cableDucts) {
      const brand = d.brand || 'IEK';
      const model = d.model || `КМП ${d.widthMm || 40}×${d.depthMm || 40}`;
      const wMm = Number(d.widthMm) || 40;
      const depthMm = Number(d.depthMm) || 40;
      const pricePerM = Number(d.pricePerM) || 380;
      const k = `${brand}|${model}|${wMm}x${depthMm}|${pricePerM}`;
      if (!grpMap.has(k)) {
        grpMap.set(k, {
          brand,
          model,
          article: d.article || '',
          widthMm: wMm,
          depthMm,
          pricePerM,
          segments: 0,
          rawMm: 0
        });
      }
      const g = grpMap.get(k);
      g.segments += 1;
      g.rawMm += Number(d.lengthMm) || 300;
    }
    for (const g of grpMap.values()) {
      const lengthM = Math.ceil((g.rawMm / 1000) * 10) / 10;
      const totalPrice = Math.round(lengthM * g.pricePerM);
      perfDuctGroups.push({ ...g, lengthM, totalPrice });
      perfDuctM = Math.round((perfDuctM + lengthM) * 10) / 10;
      perfDuctPrice += totalPrice;
    }
  } else if (enc.enclosureType === 'shmp' && enc.showPerforatedDucts !== false) {
    const vertM = (2 * Math.max(0.2, (layout.plateH - 40) / (PX_PER_MM * 1000)));
    const horizCount = Math.max(2, layout.rows + 1);
    const horizM = horizCount * Math.max(0.2, layout.railWidthPx / (PX_PER_MM * 1000));
    perfDuctM = Math.ceil((vertM + horizM) * 10) / 10;
    perfDuctPrice = Math.round(perfDuctM * 380);
    perfDuctGroups.push({
      brand: 'IEK',
      model: `КМП ${ductWidthMm}×40`,
      article: '',
      widthMm: ductWidthMm,
      depthMm: 40,
      pricePerM: 380,
      segments: horizCount + 2,
      rawMm: Math.round(perfDuctM * 1000),
      lengthM: perfDuctM,
      totalPrice: perfDuctPrice
    });
  }

  return {
    wiresSummary,
    ferrules,
    dinRailM,
    dinRailPrice,
    dinRailCount,
    stopClampsQty,
    stopClampsPrice,
    perfDuctGroups,
    perfDuctM,
    perfDuctPrice,
    ductWidthMm,
    wireReservePct,
    terminalConnections
  };
}

function normalizeNetFamily(netId) {
  if (['L', 'L1', 'L2', 'L3'].includes(netId)) return netId;
  if (netId === 'N') return 'N';
  if (netId === 'PE') return 'PE';
  if (netId === 'DC24') return 'DC24';
  if (netId === 'DC0') return 'DC0';
  return netId;
}

export function runElectricalDRC(project, routedWires, settings = null) {
  const issues = [];
  const devMap = new Map((project.devices || []).map(d => [d.id, d]));
  const termMap = new Map();

  for (const rw of routedWires) {
    const w = rw.wire;
    for (const [dId, tId] of [[w.fromDeviceId, w.fromTerminalId], [w.toDeviceId, w.toTerminalId]]) {
      const key = `${dId}:${tId}`;
      if (!termMap.has(key)) termMap.set(key, []);
      termMap.get(key).push(w);
    }

    // Undersized wire check against connected breaker rating
    const maxAllowedBySection = (sec) => {
      if (sec <= 0.75) return 6;
      if (sec <= 1.0) return 10;
      if (sec <= 1.5) return 16;
      if (sec <= 2.5) return 25;
      if (sec <= 4.0) return 32;
      if (sec <= 6.0) return 50;
      if (sec <= 10.0) return 63;
      if (sec <= 16.0) return 80;
      if (sec <= 25.0) return 115;
      if (sec <= 35.0) return 140;
      return 200;
    };

    const isPowerNet = ['L', 'L1', 'L2', 'L3', 'N'].includes(w.net);
    if (isPowerNet) {
      const skipTypes = new Set(['cross', 'bus_n', 'bus_pe', 'cab_bus_n', 'cab_bus_pe', 'dist_block', 'ct']);
      const fromAmps = rw.fromDev.ratedAmps;
      const toAmps = rw.toDev.ratedAmps;
      const relevantAmps = Math.min(
        fromAmps && !skipTypes.has(rw.fromDev.visualType) ? fromAmps : 999,
        toAmps && !skipTypes.has(rw.toDev.visualType) ? toAmps : 999
      );
      if (relevantAmps < 999) {
        const limit = maxAllowedBySection(Number(w.section) || 0);
        if (relevantAmps > limit) {
          issues.push({
            severity: 'warn',
            title: `Малое сечение провода ${w.mark} (${w.section} мм²)`,
            detail: `Аппарат с номиналом ${relevantAmps}А требует сечение выше ${w.section} мм² (лимит ${limit}А).`,
            wireId: w.id
          });
        }
      }
    }
  }

  // Terminal checks: >2 wires or incompatible nets (short circuit)
  for (const [key, wires] of termMap.entries()) {
    const [dId, tId] = key.split(':');
    const dev = devMap.get(dId);
    const term = dev?.terminals?.find(t => t.id === tId);
    const label = `${dev?.designation || dId}:${term?.label || tId}`;

    if (wires.length > 2) {
      issues.push({
        severity: 'error',
        title: `Перегружена клемма ${label} (${wires.length} провода)`,
        detail: `В один зажим разрешается заводить не более 2 проводов (через двойной наконечник НШВИ(2)).`,
        deviceId: dId
      });
    }

    const families = new Set(wires.map(w => normalizeNetFamily(w.net)));
    if (families.size > 1) {
      issues.push({
        severity: 'error',
        title: `Конфликт цепей на клемме ${label}`,
        detail: `Объединены разные цепи (${Array.from(families).join(' + ')}). Возможно короткое замыкание!`,
        deviceId: dId
      });
    }
  }

  // Rail capacity check (DIN-rail devices only, including custom ЩМП DIN rails)
  const minReservePct = Math.max(0, Number(settings?.minReservePct ?? 15));
  const customSlots = (project.dinRails || []).reduce((acc, r) => acc + Math.max(2, Number(r.modules) || 12), 0);
  const totalSlots = project.enclosure.rows * project.enclosure.modulesPerRow + customSlots;
  const usedSlots = (project.devices || [])
    .filter(d => !d.mountZone || d.mountZone === 'rail')
    .reduce((acc, d) => acc + (Number(d.modules) || 0), 0);
  const freePct = totalSlots > 0 ? ((totalSlots - usedSlots) / totalSlots) * 100 : 100;
  if (totalSlots > 0 && freePct < minReservePct) {
    const usedSlotsDisp = Number(usedSlots.toFixed(1));
    issues.push({
      severity: freePct <= 0 ? 'warn' : 'info',
      title: `Малый запас места в щите (${freePct.toFixed(0)}% свободно)`,
      detail: `Занято ${usedSlotsDisp} из ${totalSlots} модулей. Рекомендуется оставлять ${minReservePct}% резерва под теплоотвод и расширение.`
    });
  }

  // 3-phase balance check
  const maxImbalancePct = Math.max(5, Number(settings?.maxPhaseImbalancePct ?? 35));
  const phaseKw = { L1: 0, L2: 0, L3: 0 };
  for (const d of (project.devices || [])) {
    const kw = Number(d.loadKw) || 0;
    if (kw > 0 && (d.phase === 'L1' || d.phase === 'L2' || d.phase === 'L3')) {
      phaseKw[d.phase] += kw;
    }
  }
  const activePhases = Object.values(phaseKw).filter(v => v > 0);
  if (activePhases.length >= 2) {
    const avg = (phaseKw.L1 + phaseKw.L2 + phaseKw.L3) / 3;
    const maxP = Math.max(phaseKw.L1, phaseKw.L2, phaseKw.L3);
    const minP = Math.min(phaseKw.L1, phaseKw.L2, phaseKw.L3);
    if (avg > 0 && (maxP - minP) / avg > maxImbalancePct / 100) {
      issues.push({
        severity: 'warn',
        title: `Перекос нагрузки по фазам > ${maxImbalancePct}%`,
        detail: `L1: ${phaseKw.L1.toFixed(1)} кВт, L2: ${phaseKw.L2.toFixed(1)} кВт, L3: ${phaseKw.L3.toFixed(1)} кВт. Перераспределите линии.`
      });
    }
  }

  return issues;
}
