import {
  CAB_BUS_H_PX,
  DEVICE_H_PX,
  DIN_WINDOW_H_PX,
  MODULE_PX,
  PX_PER_MM,
  getAllRails,
  getDeviceBounds,
  getDuctBounds,
  getEnclosureLayout,
  getRailGeom,
  getTerminalMaxWires,
  isBreakerDevice
} from './router.js';

export function escXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getTerminalLabelColor(t) {
  const lbl = String(t.label || '').trim().toUpperCase();
  const id = String(t.id || '').toLowerCase();
  if (id === 'a1' || id === 'a2' || lbl === 'A1' || lbl === 'A2') return '#c2410c';
  switch (t.poleType) {
    case 'N': return '#1d4ed8';
    case 'PE': return '#15803d';
    case 'L':
    case 'L1':
    case 'DC+': return '#991b1b';
    case 'RS485': return '#6d28d9';
    case 'SIG': return '#b45309';
    default: return '#0f172a';
  }
}

function getShortTerminalText(t, spacingPx) {
  const raw = String(t.label || t.id || '').trim();
  if (raw.length <= 4) return raw;
  if (spacingPx < 30) {
    // Strip parenthetical suffix like "1 (L1)" -> "1", or abbreviate "IN L" -> "Lвх"
    const noParen = raw.replace(/\s*\([^)]*\)/g, '').trim();
    if (noParen.length <= 4) return noParen;
    return noParen.slice(0, 4);
  }
  return raw;
}

function getTerminalRowSpacing(device, w, side, yOff = 7) {
  const xs = (device.terminals || [])
    .filter(t => t.side === side && Math.abs((Number(t.yOffsetPx) || 7) - yOff) < 6)
    .map(t => w * t.offsetRatio)
    .sort((a, b) => a - b);
  let minSp = w;
  for (let i = 1; i < xs.length; i++) {
    minSp = Math.min(minSp, xs[i] - xs[i - 1]);
  }
  return minSp;
}

export function renderSvgDefs(theme = 'dark') {
  const haloColor = theme === 'dark' ? '#0f141b' : '#f1f5f9';
  return `
    <defs>
      <pattern id="pe-stripe" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="12" fill="#2EA043"/>
        <rect x="6" width="6" height="12" fill="#F2C94C"/>
      </pattern>
      <linearGradient id="din-rail-grad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#94a3b8"/>
        <stop offset="22%" stop-color="#e2e8f0"/>
        <stop offset="50%" stop-color="#cbd5e1"/>
        <stop offset="82%" stop-color="#94a3b8"/>
        <stop offset="100%" stop-color="#64748b"/>
      </linearGradient>
      <linearGradient id="module-body-grad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f8fafc"/>
        <stop offset="50%" stop-color="#eef2f6"/>
        <stop offset="100%" stop-color="#dce3ec"/>
      </linearGradient>
      <linearGradient id="cabinet-grad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${theme === 'dark' ? '#1c2430' : '#e2e8f0'}"/>
        <stop offset="100%" stop-color="${theme === 'dark' ? '#131922' : '#cbd5e1'}"/>
      </linearGradient>
      <linearGradient id="galv-plate-grad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${theme === 'dark' ? '#2c3543' : '#d8e0ea'}"/>
        <stop offset="50%" stop-color="${theme === 'dark' ? '#252d39' : '#e4eaf2'}"/>
        <stop offset="100%" stop-color="${theme === 'dark' ? '#1e2631' : '#cbd5e1'}"/>
      </linearGradient>
      <pattern id="perf-duct-v" width="16" height="14" patternUnits="userSpaceOnUse">
        <rect width="16" height="14" fill="${theme === 'dark' ? '#1b2838' : '#cbd5e1'}"/>
        <rect x="0" y="2" width="4" height="7" rx="1" fill="${theme === 'dark' ? '#0f172a' : '#64748b'}"/>
        <rect x="12" y="2" width="4" height="7" rx="1" fill="${theme === 'dark' ? '#0f172a' : '#64748b'}"/>
        <line x1="6" y1="0" x2="6" y2="14" stroke="${theme === 'dark' ? '#334155' : '#94a3b8'}" stroke-width="0.6"/>
      </pattern>
      <pattern id="perf-duct-h" width="14" height="16" patternUnits="userSpaceOnUse">
        <rect width="14" height="16" fill="${theme === 'dark' ? '#1b2838' : '#cbd5e1'}"/>
        <rect x="2" y="0" width="7" height="4" rx="1" fill="${theme === 'dark' ? '#0f172a' : '#64748b'}"/>
        <rect x="2" y="12" width="7" height="4" rx="1" fill="${theme === 'dark' ? '#0f172a' : '#64748b'}"/>
        <line x1="0" y1="6" x2="14" y2="6" stroke="${theme === 'dark' ? '#334155' : '#94a3b8'}" stroke-width="0.6"/>
      </pattern>
      <filter id="dev-shadow" x="-8%" y="-6%" width="116%" height="116%">
        <feDropShadow dx="0" dy="2" stdDeviation="2.2" flood-color="#000000" flood-opacity="0.32"/>
      </filter>
      <filter id="wire-glow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="0" stdDeviation="3" flood-color="#60a5fa" flood-opacity="0.9"/>
      </filter>
      <style>
        .wire-halo { stroke: ${haloColor}; stroke-linecap: round; stroke-linejoin: round; fill: none; opacity: 0.88; }
      </style>
    </defs>
  `;
}

export function renderEnclosureSVG(project, ui) {
  const enc = project.enclosure;
  const layout = getEnclosureLayout(enc);
  const isDark = ui.theme === 'dark';

  const parts = [];

  // Outer door frame (or steel ЩМП body with hinges, locks, and PG glands)
  if (layout.isShmp) {
    parts.push(`
      <rect x="-18" y="-18" width="${layout.width + 36}" height="${layout.height + 36}" rx="10"
        fill="${isDark ? '#1c2430' : '#94a3b8'}" stroke="${isDark ? '#475569' : '#64748b'}" stroke-width="3"/>
      <!-- Left door hinges -->
      <rect x="-24" y="55" width="9" height="36" rx="2" fill="#475569" stroke="#1e293b"/>
      <rect x="-24" y="${layout.height - 91}" width="9" height="36" rx="2" fill="#475569" stroke="#1e293b"/>
      <!-- Right quarter-turn lock(s) -->
      <rect x="${layout.width + 13}" y="${layout.height / 2 - 22}" width="10" height="44" rx="3" fill="#334155" stroke="#0f172a"/>
      <circle cx="${layout.width + 18}" cy="${layout.height / 2}" r="4.5" fill="#94a3b8"/>
      <!-- Bottom cable gland flange & PG glands -->
      <rect x="${layout.width * 0.25}" y="${layout.height + 6}" width="${layout.width * 0.5}" height="12" rx="2" fill="#334155" stroke="#1e293b"/>
      <circle cx="${layout.width * 0.35}" cy="${layout.height + 12}" r="4" fill="#64748b"/>
      <circle cx="${layout.width * 0.50}" cy="${layout.height + 12}" r="5" fill="#64748b"/>
      <circle cx="${layout.width * 0.65}" cy="${layout.height + 12}" r="4" fill="#64748b"/>
      <!-- Outer dimension callouts (mm) -->
      <text x="${layout.width / 2}" y="-25" text-anchor="middle" font-size="11" font-weight="800" fill="${isDark ? '#94a3b8' : '#334155'}">ЩМП • ${layout.heightMm}×${layout.widthMm}×${layout.depthMm} мм (${escXml(enc.ip || 'IP54')})</text>
      <text x="-30" y="${layout.height / 2}" text-anchor="middle" font-size="11" font-weight="700" fill="${isDark ? '#64748b' : '#475569'}" transform="rotate(-90 -30 ${layout.height / 2})">Высота ${layout.heightMm} мм</text>
    `);
  } else if (enc.showDoorFrame !== false) {
    parts.push(`
      <rect x="-14" y="-14" width="${layout.width + 28}" height="${layout.height + 28}" rx="12"
        fill="${isDark ? '#141a23' : '#cbd5e1'}" stroke="${isDark ? '#334155' : '#94a3b8'}" stroke-width="2.5"/>
    `);
  }

  // Cabinet inner shell & mounting plate
  if (layout.isShmp) {
    parts.push(`
      <rect x="0" y="0" width="${layout.width}" height="${layout.height}" rx="6"
        fill="url(#cabinet-grad)" stroke="${isDark ? '#475569' : '#64748b'}" stroke-width="2"/>
      <!-- Galvanized Mounting Plate -->
      <rect x="${layout.plateX}" y="${layout.plateY}" width="${layout.plateW}" height="${layout.plateH}" rx="4"
        fill="url(#galv-plate-grad)" stroke="${isDark ? '#64748b' : '#94a3b8'}" stroke-width="1.5"/>
      <!-- Mounting plate corner studs + PE grounding bolt -->
      <circle cx="${layout.plateX + 12}" cy="${layout.plateY + 12}" r="4.5" fill="#94a3b8" stroke="#334155"/>
      <circle cx="${layout.plateX + layout.plateW - 12}" cy="${layout.plateY + 12}" r="4.5" fill="#94a3b8" stroke="#334155"/>
      <circle cx="${layout.plateX + 12}" cy="${layout.plateY + layout.plateH - 12}" r="4.5" fill="#94a3b8" stroke="#334155"/>
      <circle cx="${layout.plateX + layout.plateW - 12}" cy="${layout.plateY + layout.plateH - 12}" r="5.5" fill="#eab308" stroke="#16a34a" stroke-width="2"/>
      <text x="${layout.plateX + layout.plateW - 22}" y="${layout.plateY + layout.plateH - 8}" text-anchor="end" font-size="8.5" font-weight="800" fill="#22c55e">⏚ PE</text>
    `);

    if (ui.layers.grid) {
      for (let gx = layout.plateX + 50; gx < layout.plateX + layout.plateW; gx += 50) {
        parts.push(`<line x1="${gx}" y1="${layout.plateY}" x2="${gx}" y2="${layout.plateY + layout.plateH}" stroke="${isDark ? 'rgba(148,163,184,0.1)' : 'rgba(71,85,105,0.12)'}" stroke-width="0.8"/>`);
      }
      for (let gy = layout.plateY + 50; gy < layout.plateY + layout.plateH; gy += 50) {
        parts.push(`<line x1="${layout.plateX}" y1="${gy}" x2="${layout.plateX + layout.plateW}" y2="${gy}" stroke="${isDark ? 'rgba(148,163,184,0.1)' : 'rgba(71,85,105,0.12)'}" stroke-width="0.8"/>`);
      }
    }

    // Perforated cable ducts (перфокороба)
    if (project.cableDucts === undefined && enc.showPerforatedDucts !== false) {
      const dw = Math.min(48, Math.max(24, layout.ductWidthPx * 0.55));
      const leftDuctX = layout.plateX + 16;
      const rightDuctX = layout.plateX + layout.plateW - 16 - dw;
      parts.push(`
        <rect x="${leftDuctX}" y="${layout.plateY + 34}" width="${dw}" height="${layout.plateH - 68}" rx="2"
          fill="url(#perf-duct-v)" stroke="${isDark ? '#475569' : '#64748b'}" stroke-width="1" opacity="0.9"/>
        <rect x="${rightDuctX}" y="${layout.plateY + 34}" width="${dw}" height="${layout.plateH - 68}" rx="2"
          fill="url(#perf-duct-v)" stroke="${isDark ? '#475569' : '#64748b'}" stroke-width="1" opacity="0.9"/>
      `);
      // Horizontal perforated duct below last DIN rail (separating control & power zones)
      if (layout.rows > 0) {
        const sepY = layout.railY(layout.rows - 1) + DEVICE_H_PX + 24;
        if (sepY + 26 < layout.botBarY - 10) {
          parts.push(`
            <rect x="${leftDuctX + dw + 4}" y="${sepY}" width="${rightDuctX - leftDuctX - dw - 8}" height="24" rx="2"
              fill="url(#perf-duct-h)" stroke="${isDark ? '#475569' : '#64748b'}" stroke-width="1" opacity="0.85"/>
          `);
        }
      }
    } else if (enc.showPerforatedDucts !== false) {
      parts.push(renderCableDuctsSVG(project, ui));
    }
  } else {
    parts.push(`
      <rect x="0" y="0" width="${layout.width}" height="${layout.height}" rx="8"
        fill="url(#cabinet-grad)" stroke="${isDark ? '#475569' : '#64748b'}" stroke-width="2"/>
      <rect x="12" y="12" width="${layout.width - 24}" height="${layout.height - 24}" rx="4"
        fill="${isDark ? '#11161e' : '#f8fafc'}" stroke="${isDark ? '#263140' : '#cbd5e1'}" stroke-width="1"/>
    `);

    // Left & right cable duct zones
    const ductW = Math.max(18, layout.sideChannelPx - 14);
    parts.push(`
      <rect x="18" y="28" width="${ductW}" height="${layout.height - 56}" rx="3"
        fill="${isDark ? 'rgba(30,41,59,0.45)' : 'rgba(203,213,225,0.35)'}"
        stroke="${isDark ? '#2a3647' : '#cbd5e1'}" stroke-dasharray="5 4" stroke-width="1"/>
      <rect x="${layout.width - 18 - ductW}" y="28" width="${ductW}" height="${layout.height - 56}" rx="3"
        fill="${isDark ? 'rgba(30,41,59,0.45)' : 'rgba(203,213,225,0.35)'}"
        stroke="${isDark ? '#2a3647' : '#cbd5e1'}" stroke-dasharray="5 4" stroke-width="1"/>
    `);
  }

  // Top & bottom cabinet N/PE busbar mounting strips
  if (ui.layers.grid) {
    parts.push(`
      <rect x="${layout.railX}" y="${layout.topBarY}" width="${layout.railWidthPx}" height="${CAB_BUS_H_PX}" rx="4"
        fill="${isDark ? 'rgba(30,41,59,0.35)' : 'rgba(203,213,225,0.3)'}"
        stroke="${isDark ? '#2a3647' : '#cbd5e1'}" stroke-dasharray="5 4" stroke-width="1"/>
      <text x="${layout.railX + 8}" y="${layout.topBarY + 21}" font-size="9.5" font-weight="600"
        fill="${isDark ? '#475569' : '#64748b'}" pointer-events="none">Верхняя зона шин N / PE</text>
      <rect x="${layout.railX}" y="${layout.botBarY}" width="${layout.railWidthPx}" height="${CAB_BUS_H_PX}" rx="4"
        fill="${isDark ? 'rgba(30,41,59,0.35)' : 'rgba(203,213,225,0.3)'}"
        stroke="${isDark ? '#2a3647' : '#cbd5e1'}" stroke-dasharray="5 4" stroke-width="1"/>
      <text x="${layout.railX + 8}" y="${layout.botBarY + 21}" font-size="9.5" font-weight="600"
        fill="${isDark ? '#475569' : '#64748b'}" pointer-events="none">Нижняя зона шин N / PE</text>
    `);
  }

  // DIN Rails & slot rulers
  for (let r = 0; r < layout.rows; r++) {
    const ry = layout.railY(r);
    const dinCenterY = ry + DEVICE_H_PX / 2;
    const dinTopY = dinCenterY - 35; // 35mm DIN rail = 70px
    const isSel = ui.selectedStdRow === r;

    parts.push(`<g class="std-rail-group ${isSel ? 'is-selected' : ''}" data-std-row="${r}">`);

    // Invisible hit area for grabbing bare DIN rail
    parts.push(`
      <rect x="${layout.railX - 14}" y="${dinTopY - 4}" width="${layout.railWidthPx + 28}" height="78" rx="3" fill="transparent"/>
    `);

    // Interactive row badge on the left edge (always clickable even when rail is 100% full)
    parts.push(`
      <rect x="${layout.railX - 36}" y="${dinCenterY - 10}" width="30" height="20" rx="4"
        fill="${isSel ? '#3b82f6' : (isDark ? '#0f172a' : '#1e293b')}"
        stroke="${isSel ? '#93c5fd' : '#64748b'}" stroke-width="1"/>
      <text x="${layout.railX - 21}" y="${dinCenterY + 3.5}" text-anchor="middle"
        font-size="9" font-weight="800" fill="#f8fafc" pointer-events="none">R${r + 1}↕</text>
    `);

    // Metallic DIN-35 rail extending 12px past both ends
    parts.push(`
      <rect x="${layout.railX - 12}" y="${dinTopY}" width="${layout.railWidthPx + 24}" height="70" rx="2"
        fill="url(#din-rail-grad)" stroke="${isSel ? '#3b82f6' : '#64748b'}" stroke-width="${isSel ? 1.8 : 1}"/>
      <rect x="${layout.railX - 12}" y="${dinTopY + 12}" width="${layout.railWidthPx + 24}" height="46"
        fill="#cbd5e1" stroke="#94a3b8" stroke-width="0.7"/>
    `);

    // DIN mounting perforation slots
    for (let sx = layout.railX + 10; sx < layout.railX + layout.railWidthPx - 10; sx += 35) {
      parts.push(`<rect x="${sx}" y="${dinCenterY - 4}" width="16" height="8" rx="4" fill="#64748b" opacity="0.55" pointer-events="none"/>`);
    }

    // Module grid & slot numbers
    if (ui.layers.grid) {
      for (let m = 0; m <= layout.modulesPerRow; m++) {
        const gx = layout.railX + m * MODULE_PX;
        parts.push(`
          <line x1="${gx}" y1="${ry - 6}" x2="${gx}" y2="${ry + DEVICE_H_PX + 6}"
            stroke="${isDark ? '#263244' : '#cbd5e1'}" stroke-width="0.8" stroke-dasharray="3 3" pointer-events="none"/>
        `);
        if (m < layout.modulesPerRow) {
          parts.push(`
            <text x="${gx + MODULE_PX / 2}" y="${ry - 10}" text-anchor="middle"
              font-size="9" fill="${isDark ? '#475569' : '#64748b'}" pointer-events="none">${m + 1}</text>
          `);
        }
      }
      // Subtle rail footprint outline
      parts.push(`
        <rect x="${layout.railX}" y="${ry}" width="${layout.railWidthPx}" height="${DEVICE_H_PX}"
          fill="none" stroke="${isDark ? '#233042' : '#cbd5e1'}" stroke-width="0.8" pointer-events="none"/>
      `);
    }

    if (isSel) {
      parts.push(`
        <rect x="${layout.railX - 3}" y="${ry - 3}" width="${layout.railWidthPx + 6}" height="${DEVICE_H_PX + 6}" rx="4"
          fill="none" stroke="#3b82f6" stroke-width="2" stroke-dasharray="5 3" pointer-events="none"/>
      `);
    }

    parts.push('</g>');
  }

  parts.push(renderCustomRailsSVG(project, ui));

  return parts.join('\n');
}

export function renderCableDuctsSVG(project, ui) {
  const ducts = project.cableDucts || [];
  if (ducts.length === 0) return '';
  const isDark = ui.theme === 'dark';
  const parts = [];

  for (const d of ducts) {
    const b = getDuctBounds(project, d);
    const isVert = d.orientation === 'v';
    const isSel = ui.selectedDuctId === d.id;
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const spanPx = isVert ? b.h : b.w;
    const lblText = `${d.mark || 'КК'} • ${d.widthMm}×${d.depthMm} (${d.lengthMm}мм)`;

    parts.push(`<g class="cable-duct-group ${isSel ? 'is-selected' : ''}" data-duct-id="${escXml(d.id)}">`);
    parts.push(`
      <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="2.5"
        fill="url(#${isVert ? 'perf-duct-v' : 'perf-duct-h'})"
        stroke="${isSel ? '#3b82f6' : (isDark ? '#64748b' : '#475569')}"
        stroke-width="${isSel ? 2 : 1.2}" opacity="0.93"/>
      <rect x="${b.x + 2}" y="${b.y + 2}" width="${Math.max(4, b.w - 4)}" height="${Math.max(4, b.h - 4)}" rx="1.5"
        fill="${isDark ? 'rgba(51,65,85,0.22)' : 'rgba(148,163,184,0.18)'}" pointer-events="none"/>
    `);

    if (spanPx >= 90) {
      const bgW = Math.min(spanPx - 14, lblText.length * 5.6 + 10);
      if (isVert) {
        parts.push(`
          <g transform="rotate(-90 ${cx} ${cy})" pointer-events="none">
            <rect x="${cx - bgW / 2}" y="${cy - 8}" width="${bgW}" height="16" rx="2" fill="${isDark ? '#0f172a' : '#f8fafc'}" opacity="0.86"/>
            <text x="${cx}" y="${cy + 3.2}" text-anchor="middle" font-size="8.5" font-weight="700" fill="${isDark ? '#cbd5e1' : '#334155'}">${escXml(lblText)}</text>
          </g>
        `);
      } else {
        parts.push(`
          <g pointer-events="none">
            <rect x="${cx - bgW / 2}" y="${cy - 8}" width="${bgW}" height="16" rx="2" fill="${isDark ? '#0f172a' : '#f8fafc'}" opacity="0.86"/>
            <text x="${cx}" y="${cy + 3.2}" text-anchor="middle" font-size="8.5" font-weight="700" fill="${isDark ? '#cbd5e1' : '#334155'}">${escXml(lblText)}</text>
          </g>
        `);
      }
    }

    if (isSel) {
      parts.push(`
        <rect x="${b.x - 2}" y="${b.y - 2}" width="${b.w + 4}" height="${b.h + 4}" rx="3"
          fill="none" stroke="#3b82f6" stroke-width="2" stroke-dasharray="5 3" pointer-events="none"/>
      `);
      const h1x = isVert ? cx - 5 : b.x - 5;
      const h1y = isVert ? b.y - 5 : cy - 5;
      const h2x = isVert ? cx - 5 : b.x + b.w - 5;
      const h2y = isVert ? b.y + b.h - 5 : cy - 5;
      const hCls = `duct-resize-handle ${isVert ? 'is-v' : 'is-h'}`;
      parts.push(`
        <rect class="${hCls}" data-duct-id="${escXml(d.id)}" data-handle="start" x="${h1x}" y="${h1y}" width="10" height="10" rx="2" fill="#3b82f6" stroke="#ffffff" stroke-width="1.5"/>
        <rect class="${hCls}" data-duct-id="${escXml(d.id)}" data-handle="end" x="${h2x}" y="${h2y}" width="10" height="10" rx="2" fill="#3b82f6" stroke="#ffffff" stroke-width="1.5"/>
      `);
    }

    parts.push('</g>');
  }

  return parts.join('\n');
}

export function renderCustomRailsSVG(project, ui) {
  const customRails = getAllRails(project).filter(r => r.isCustom);
  if (customRails.length === 0) return '';
  const isDark = ui.theme === 'dark';
  const parts = [];

  for (const cr of customRails) {
    const isSel = ui.selectedRailId === cr.id;
    const dinCenterY = cr.y + DEVICE_H_PX / 2;
    const dinTopY = dinCenterY - 35;

    parts.push(`<g class="custom-rail-group ${isSel ? 'is-selected' : ''}" data-rail-id="${escXml(cr.id)}">`);

    // Mounting flange & hit area
    parts.push(`
      <rect x="${cr.x - 16}" y="${dinTopY - 4}" width="${cr.widthPx + 32}" height="78" rx="3" fill="transparent"/>
      <rect x="${cr.x - 14}" y="${dinTopY}" width="${cr.widthPx + 28}" height="70" rx="2"
        fill="url(#din-rail-grad)" stroke="${isSel ? '#3b82f6' : '#64748b'}" stroke-width="${isSel ? 1.8 : 1}"/>
      <rect x="${cr.x - 14}" y="${dinTopY + 12}" width="${cr.widthPx + 28}" height="46"
        fill="#cbd5e1" stroke="#94a3b8" stroke-width="0.7"/>
      <circle cx="${cr.x - 7}" cy="${dinCenterY}" r="3.5" fill="#475569" stroke="#1e293b" stroke-width="0.8"/>
      <circle cx="${cr.x + cr.widthPx + 7}" cy="${dinCenterY}" r="3.5" fill="#475569" stroke="#1e293b" stroke-width="0.8"/>
    `);

    for (let sx = cr.x + 10; sx < cr.x + cr.widthPx - 10; sx += 35) {
      parts.push(`<rect x="${sx}" y="${dinCenterY - 4}" width="16" height="8" rx="4" fill="#64748b" opacity="0.55" pointer-events="none"/>`);
    }

    // Clickable badge on the left edge so rail stays selectable even when 100% full
    parts.push(`
      <rect x="${cr.x - 14}" y="${cr.y + 4}" width="54" height="16" rx="3"
        fill="${isSel ? '#3b82f6' : (isDark ? '#0f172a' : '#1e293b')}" stroke="${isSel ? '#93c5fd' : '#475569'}" stroke-width="0.9"/>
      <text x="${cr.x + 13}" y="${cr.y + 15}" text-anchor="middle" font-size="8.5" font-weight="800" fill="#f8fafc">${escXml(cr.label)} • ${cr.modules}M</text>
    `);

    if (ui.layers.grid) {
      for (let m = 0; m <= cr.modules; m++) {
        const gx = cr.x + m * MODULE_PX;
        parts.push(`
          <line x1="${gx}" y1="${cr.y - 4}" x2="${gx}" y2="${cr.y + DEVICE_H_PX + 4}"
            stroke="${isDark ? '#2b3a4f' : '#cbd5e1'}" stroke-width="0.8" stroke-dasharray="3 3" pointer-events="none"/>
        `);
        if (m < cr.modules) {
          parts.push(`
            <text x="${gx + MODULE_PX / 2}" y="${cr.y - 8}" text-anchor="middle"
              font-size="8.5" fill="${isDark ? '#64748b' : '#475569'}" pointer-events="none">${m + 1}</text>
          `);
        }
      }
      parts.push(`
        <rect x="${cr.x}" y="${cr.y}" width="${cr.widthPx}" height="${DEVICE_H_PX}"
          fill="none" stroke="${isDark ? '#334155' : '#94a3b8'}" stroke-width="0.8" pointer-events="none"/>
      `);
    }

    if (isSel) {
      parts.push(`
        <rect x="${cr.x - 3}" y="${cr.y - 3}" width="${cr.widthPx + 6}" height="${DEVICE_H_PX + 6}" rx="4"
          fill="none" stroke="#3b82f6" stroke-width="2" stroke-dasharray="5 3" pointer-events="none"/>
        <rect class="rail-resize-handle" data-rail-id="${escXml(cr.id)}" x="${cr.x + cr.widthPx + 9}" y="${dinCenterY - 6}" width="12" height="12" rx="2"
          fill="#3b82f6" stroke="#ffffff" stroke-width="1.5"/>
      `);
    }

    parts.push('</g>');
  }

  return parts.join('\n');
}

function renderPoleFace(x, y, w, h, device) {
  const vt = device.visualType;
  const poles = Math.max(1, Number(device.poles) || Math.round(device.modules));
  const out = [];

  if (vt === 'mcb' || vt === 'rcd' || vt === 'rcbo') {
    // Upper and lower terminal housing shadow
    out.push(`<rect x="${x + 1}" y="${y + 24}" width="${w - 2}" height="${h - 48}" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="0.8"/>`);
    // Central DIN-window raised boss (45mm = 90px)
    const winY = y + (h - DIN_WINDOW_H_PX) / 2;
    out.push(`<rect x="${x + 1.5}" y="${winY}" width="${w - 3}" height="${DIN_WINDOW_H_PX}" rx="2" fill="#ffffff" stroke="#94a3b8" stroke-width="1"/>`);

    // Pole vertical dividers
    const divCount = vt === 'rcd' || vt === 'rcbo' ? Math.max(1, Math.min(poles, Math.floor(device.modules))) : Math.floor(device.modules);
    for (let i = 1; i < divCount; i++) {
      const dx = x + i * MODULE_PX;
      out.push(`<line x1="${dx}" y1="${y + 2}" x2="${dx}" y2="${y + h - 2}" stroke="#cbd5e1" stroke-width="0.9"/>`);
    }

    // Brand & model header
    out.push(`
      <text x="${x + 4}" y="${winY + 12}" font-size="8.5" font-weight="800" fill="#1e293b">${escXml(device.brand)}</text>
      <text x="${x + 4}" y="${winY + 23}" font-size="8" font-weight="700" fill="#0f172a">${escXml(device.rating || '')}</text>
    `);

    // Toggle lever
    const leverW = Math.min(w - 10, vt === 'rcd' || vt === 'rcbo' ? Math.max(18, w * 0.45) : w - 10);
    const leverX = x + (vt === 'rcd' || vt === 'rcbo' ? 6 : (w - leverW) / 2);
    const leverY = winY + 46;
    const leverColor = vt === 'rcd' ? '#2563eb' : (vt === 'rcbo' ? '#0284c7' : '#0f172a');
    out.push(`
      <rect x="${leverX}" y="${leverY - 12}" width="${leverW}" height="10" rx="1.5" fill="#dc2626"/>
      <rect x="${leverX}" y="${leverY}" width="${leverW}" height="14" rx="2.5" fill="${leverColor}" stroke="#334155" stroke-width="0.8"/>
      <line x1="${leverX + 3}" y1="${leverY + 7}" x2="${leverX + leverW - 3}" y2="${leverY + 7}" stroke="#64748b" stroke-width="1.2"/>
    `);

    // TEST button for RCD / RCBO
    if (vt === 'rcd' || vt === 'rcbo') {
      const tx = x + w - 22;
      const ty = winY + 34;
      out.push(`
        <rect x="${tx}" y="${ty}" width="16" height="14" rx="2" fill="#eab308" stroke="#854d0e" stroke-width="0.8"/>
        <text x="${tx + 8}" y="${ty + 10}" text-anchor="middle" font-size="8" font-weight="800" fill="#422006">T</text>
        <rect x="${tx + 2}" y="${ty + 18}" width="12" height="7" rx="1" fill="#e2e8f0" stroke="#94a3b8" stroke-width="0.6"/>
      `);
    }

    // Bottom standard mark
    out.push(`<text x="${x + w / 2}" y="${winY + DIN_WINDOW_H_PX - 6}" text-anchor="middle" font-size="7" fill="#64748b">230/400V~</text>`);
  } else if (vt === 'rkn') {
    const winY = y + (h - DIN_WINDOW_H_PX) / 2;
    out.push(`<rect x="${x + 2}" y="${winY}" width="${w - 4}" height="${DIN_WINDOW_H_PX}" rx="3" fill="#ffffff" stroke="#94a3b8" stroke-width="1"/>`);
    // Digital LED window
    out.push(`
      <rect x="${x + 8}" y="${winY + 14}" width="${w - 16}" height="34" rx="3" fill="#0f172a" stroke="#334155" stroke-width="1"/>
      <text x="${x + w / 2}" y="${winY + 36}" text-anchor="middle" font-family="monospace" font-size="14" font-weight="800" fill="#ef4444">230V</text>
      <circle cx="${x + 13}" cy="${winY + 56}" r="3" fill="#22c55e"/>
      <text x="${x + 20}" y="${winY + 59}" font-size="7" fill="#475569">OUT</text>
      <rect x="${x + 8}" y="${winY + 65}" width="16" height="12" rx="2" fill="#e2e8f0" stroke="#94a3b8"/>
      <rect x="${x + w - 24}" y="${winY + 65}" width="16" height="12" rx="2" fill="#e2e8f0" stroke="#94a3b8"/>
      <text x="${x + 16}" y="${winY + 74}" text-anchor="middle" font-size="8" font-weight="700" fill="#334155">+</text>
      <text x="${x + w - 16}" y="${winY + 74}" text-anchor="middle" font-size="8" font-weight="700" fill="#334155">−</text>
      <text x="${x + w / 2}" y="${winY + 10}" text-anchor="middle" font-size="7.5" font-weight="800" fill="#1e293b">${escXml(device.brand)}</text>
    `);
  } else if (vt === 'contactor') {
    const winY = y + (h - DIN_WINDOW_H_PX) / 2;
    out.push(`
      <rect x="${x + 2}" y="${winY}" width="${w - 4}" height="${DIN_WINDOW_H_PX}" rx="2" fill="#ffffff" stroke="#94a3b8" stroke-width="1"/>
      <text x="${x + 5}" y="${winY + 13}" font-size="8" font-weight="800" fill="#1e293b">${escXml(device.brand)}</text>
      <text x="${x + 5}" y="${winY + 24}" font-size="7.5" fill="#475569">${escXml(device.rating || 'KM')}</text>
      <rect x="${x + w / 2 - 12}" y="${winY + 34}" width="24" height="26" rx="2" fill="#334155"/>
      <rect x="${x + w / 2 - 8}" y="${winY + 42}" width="16" height="10" rx="1" fill="#f97316"/>
      <text x="${x + w / 2}" y="${winY + 76}" text-anchor="middle" font-size="7" font-weight="700" fill="#334155">A1 / A2 230V</text>
    `);
  } else if (vt === 'cross') {
    const winY = y + (h - DIN_WINDOW_H_PX) / 2;
    const is4 = (device.poles || 2) >= 4;
    out.push(`
      <rect x="${x + 3}" y="${winY}" width="${w - 6}" height="${DIN_WINDOW_H_PX}" rx="3" fill="#e0f2fe" fill-opacity="0.75" stroke="#0284c7" stroke-width="1.2"/>
    `);
    const bars = is4 ? 4 : 2;
    const colors = is4 ? ['#9A5B25', '#1F242C', '#7A828E', '#1D6FE2'] : ['#C6463B', '#1D6FE2'];
    for (let b = 0; b < bars; b++) {
      const by = winY + 12 + b * ((DIN_WINDOW_H_PX - 20) / bars);
      out.push(`
        <rect x="${x + 10}" y="${by}" width="${w - 20}" height="10" rx="2" fill="#d97706" stroke="${colors[b]}" stroke-width="1.5"/>
      `);
      for (let s = 0; s < 7; s++) {
        const sx = x + 16 + s * ((w - 32) / 6);
        out.push(`<circle cx="${sx}" cy="${by + 5}" r="2.5" fill="#475569"/>`);
      }
    }
  } else if (vt === 'bus_n' || vt === 'bus_pe') {
    const isPe = vt === 'bus_pe';
    const col = isPe ? '#16a34a' : '#2563eb';
    const winY = y + (h - DIN_WINDOW_H_PX) / 2;
    out.push(`
      <rect x="${x + 2}" y="${winY + 16}" width="${w - 4}" height="56" rx="4" fill="${col}" stroke="#1e293b" stroke-width="1"/>
      <rect x="${x + 10}" y="${winY + 34}" width="${w - 20}" height="18" rx="2" fill="#eab308" stroke="#a16207" stroke-width="0.8"/>
      <text x="${x + w / 2}" y="${winY + 29}" text-anchor="middle" font-size="9" font-weight="800" fill="#ffffff">${isPe ? 'ШИНА PE' : 'ШИНА N'}</text>
    `);
  } else if (['terminal', 'terminal2', 'terminal3', 'terminal_fuse', 'terminal_disc'].includes(vt)) {
    const firstPole = device.terminals?.[0]?.poleType;
    const isPe = firstPole === 'PE';
    const isN = firstPole === 'N';
    const bodyCol = device.bodyColor || (isPe ? '#d9f99d' : (isN ? '#bfdbfe' : '#e2e8f0'));
    const isSpring = device.clampType === 'spring';
    const isDarkBody = bodyCol === '#475569' || bodyCol === '#334155';
    const clampOff = Math.min(30, Math.max(17, Math.round(h * 0.24)));

    out.push(`<rect x="${x + 1}" y="${y + 4}" width="${w - 2}" height="${h - 8}" rx="2" fill="${bodyCol}" stroke="#64748b" stroke-width="0.9"/>`);
    if (isPe) {
      out.push(`<rect x="${x + 2}" y="${y + h * 0.30}" width="${w - 4}" height="${h * 0.40}" rx="1" fill="#16a34a" opacity="0.88"/>`);
    }

    // Clamp indicators (spring Push-in orange actuators vs screw brass/steel pockets)
    if (isSpring) {
      const btnW = Math.max(4, w - 5);
      out.push(`
        <rect x="${x + (w - btnW) / 2}" y="${y + clampOff - 4}" width="${btnW}" height="8" rx="1" fill="#f97316"/>
        <rect x="${x + (w - btnW) / 2}" y="${y + h - clampOff - 4}" width="${btnW}" height="8" rx="1" fill="#f97316"/>
      `);
    } else {
      const cx = x + w / 2;
      const rClamp = Math.min(5.8, Math.max(2.6, w * 0.22));
      out.push(`
        <circle cx="${cx}" cy="${y + clampOff}" r="${rClamp}" fill="#94a3b8" stroke="#334155" stroke-width="0.7"/>
        <line x1="${cx - rClamp + 1}" y1="${y + clampOff}" x2="${cx + rClamp - 1}" y2="${y + clampOff}" stroke="#1e293b" stroke-width="0.9"/>
        <circle cx="${cx}" cy="${y + h - clampOff}" r="${rClamp}" fill="#94a3b8" stroke="#334155" stroke-width="0.7"/>
        <line x1="${cx - rClamp + 1}" y1="${y + h - clampOff}" x2="${cx + rClamp - 1}" y2="${y + h - clampOff}" stroke="#1e293b" stroke-width="0.9"/>
      `);
    }

    if (vt === 'terminal2') {
      const col2 = isSpring ? '#f97316' : '#94a3b8';
      const innerPad = clampOff + 10;
      const innerH = Math.max(24, h - innerPad * 2);
      out.push(`
        <rect x="${x + 2}" y="${y + innerPad}" width="${w - 4}" height="${innerH}" rx="1.5" fill="#94a3b8" opacity="0.35" stroke="#475569" stroke-width="0.7"/>
        <rect x="${x + 2.5}" y="${y + innerPad + 3}" width="${Math.max(4, w - 5)}" height="6.5" rx="1" fill="${col2}"/>
        <rect x="${x + 2.5}" y="${y + innerPad + innerH - 9.5}" width="${Math.max(4, w - 5)}" height="6.5" rx="1" fill="${col2}"/>
      `);
    } else if (vt === 'terminal3') {
      const tierW = Math.max(4, w - 5);
      out.push(`
        <rect x="${x + (w - tierW) / 2}" y="${y + h * 0.34}" width="${tierW}" height="8" rx="1" fill="#22c55e"/>
        <rect x="${x + (w - tierW) / 2}" y="${y + h * 0.64}" width="${tierW}" height="8" rx="1" fill="#3b82f6"/>
      `);
    } else if (vt === 'terminal_fuse') {
      const fuseH = Math.min(40, h * 0.36);
      out.push(`
        <rect x="${x + 2}" y="${y + h / 2 - fuseH / 2}" width="${w - 4}" height="${fuseH}" rx="2" fill="#334155" stroke="#0f172a" stroke-width="0.9"/>
        <rect x="${x + w / 2 - 2.5}" y="${y + h / 2 - fuseH * 0.34}" width="5" height="${fuseH * 0.42}" rx="1.5" fill="#f8fafc" stroke="#94a3b8" stroke-width="0.6"/>
        <text x="${x + w / 2}" y="${y + h / 2 + fuseH * 0.36}" text-anchor="middle" font-size="6" font-weight="800" fill="#facc15">FU</text>
      `);
    } else if (vt === 'terminal_disc') {
      const discH = Math.min(28, h * 0.28);
      out.push(`
        <rect x="${x + 2}" y="${y + h / 2 - discH / 2}" width="${w - 4}" height="${discH}" rx="2" fill="#f97316" stroke="#9a3412" stroke-width="0.8"/>
        <line x1="${x + 3}" y1="${y + h / 2 + 4}" x2="${x + w - 3}" y2="${y + h / 2 - 5}" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"/>
      `);
    } else if (w >= 30 && device.sectionMm2) {
      out.push(`
        <rect x="${x + 4}" y="${y + h / 2 - 11}" width="${w - 8}" height="22" rx="2" fill="${isDarkBody ? '#1e293b' : '#ffffff'}" stroke="#64748b" stroke-width="0.7"/>
        <text x="${x + w / 2}" y="${y + h / 2 + 3.5}" text-anchor="middle" font-size="8.5" font-weight="800" fill="${isDarkBody ? '#f8fafc' : '#0f172a'}">${device.sectionMm2}²</text>
      `);
    }
  } else if (vt === 'terminal_block') {
    const pCount = Math.max(2, Number(device.poles) || 3);
    const poleW = (w - 2) / pCount;
    const clampOff = Math.min(30, Math.max(17, Math.round(h * 0.24)));
    for (let i = 0; i < pCount; i++) {
      const px = x + 1 + i * poleW;
      const termTop = (device.terminals || [])[i];
      const pt = termTop?.poleType || 'L';
      const defaultCol = pt === 'PE' ? '#d9f99d' : pt === 'N' ? '#bfdbfe' : pt === 'L2' ? '#475569' : pt === 'L1' ? '#d6b89c' : '#e2e8f0';
      const pCol = device.poleColors?.[i] || defaultCol;
      out.push(`<rect x="${px}" y="${y + 4}" width="${poleW}" height="${h - 8}" fill="${pCol}" stroke="#64748b" stroke-width="0.7"/>`);
      if (pt === 'PE') {
        out.push(`<rect x="${px + 1.5}" y="${y + h * 0.30}" width="${Math.max(3, poleW - 3)}" height="${h * 0.40}" rx="1" fill="#16a34a" opacity="0.88"/>`);
      }
      const cx = px + poleW / 2;
      const rC = Math.min(4.2, Math.max(2.6, poleW * 0.25));
      out.push(`
        <circle cx="${cx}" cy="${y + clampOff}" r="${rC}" fill="#94a3b8" stroke="#334155" stroke-width="0.7"/>
        <line x1="${cx - rC + 1}" y1="${y + clampOff}" x2="${cx + rC - 1}" y2="${y + clampOff}" stroke="#1e293b" stroke-width="0.9"/>
        <circle cx="${cx}" cy="${y + h - clampOff}" r="${rC}" fill="#94a3b8" stroke="#334155" stroke-width="0.7"/>
        <line x1="${cx - rC + 1}" y1="${y + h - clampOff}" x2="${cx + rC - 1}" y2="${y + h - clampOff}" stroke="#1e293b" stroke-width="0.9"/>
      `);
    }
    const winY = y + h / 2 - 10;
    const fSize = w < 44 ? 6.5 : 7.8;
    out.push(`
      <rect x="${x + 3}" y="${winY}" width="${w - 6}" height="20" rx="2" fill="#ffffff" opacity="0.92" stroke="#64748b" stroke-width="0.8"/>
      <text x="${x + w / 2}" y="${winY + 13}" text-anchor="middle" font-size="${fSize}" font-weight="800" fill="#0f172a">${escXml(device.shortLabel || device.rating || '')}</text>
    `);
  } else if (vt === 'psu') {
    const faceTop = y + 38;
    const faceH = Math.max(66, h - 76);
    out.push(`
      <rect x="${x + 2}" y="${faceTop}" width="${w - 4}" height="${faceH}" rx="2" fill="#f8fafc" stroke="#64748b" stroke-width="1"/>
      <text x="${x + 7}" y="${faceTop + 14}" font-size="8.5" font-weight="800" fill="#0f172a">${escXml(device.brand)}</text>
      <text x="${x + 7}" y="${faceTop + 26}" font-size="8" font-weight="700" fill="#0284c7">${escXml(device.shortLabel)}</text>
      <circle cx="${x + 14}" cy="${faceTop + 44}" r="4" fill="#22c55e"/>
      <text x="${x + 22}" y="${faceTop + 47}" font-size="7.5" fill="#334155">DC OK</text>
      <circle cx="${x + w - 18}" cy="${faceTop + 44}" r="5" fill="#cbd5e1" stroke="#475569"/>
      <line x1="${x + w - 21}" y1="${faceTop + 44}" x2="${x + w - 15}" y2="${faceTop + 44}" stroke="#334155" stroke-width="1.2"/>
      <rect x="${x + 8}" y="${faceTop + faceH - 24}" width="${w - 16}" height="16" rx="2" fill="#e2e8f0"/>
      <text x="${x + w / 2}" y="${faceTop + faceH - 13}" text-anchor="middle" font-size="8" font-weight="700" fill="#1e293b">${escXml(device.rating || '24V DC')}</text>
    `);
  } else if (vt === 'mccb') {
    const faceTop = y + 38;
    const faceH = Math.max(80, h - 76);
    const cy = faceTop + faceH / 2;
    out.push(`
      <rect x="${x + 3}" y="${faceTop}" width="${w - 6}" height="${faceH}" rx="3" fill="#1e293b" stroke="#0f172a" stroke-width="1.2"/>
      <rect x="${x + 8}" y="${faceTop + 6}" width="${w - 16}" height="20" rx="2" fill="#0ea5e9"/>
      <text x="${x + 12}" y="${faceTop + 19}" font-size="8.5" font-weight="800" fill="#ffffff">${escXml(device.brand)} • ${escXml(device.shortLabel)}</text>
      <rect x="${x + w / 2 - 14}" y="${cy - 18}" width="28" height="36" rx="3" fill="#0f172a" stroke="#475569"/>
      <rect x="${x + w / 2 - 10}" y="${cy - 10}" width="20" height="16" rx="2" fill="#334155" stroke="#94a3b8"/>
      <circle cx="${x + w - 18}" cy="${cy + 10}" r="4.5" fill="#dc2626"/>
      <text x="${x + w / 2}" y="${faceTop + faceH - 8}" text-anchor="middle" font-size="8" font-weight="700" fill="#cbd5e1">${escXml(device.rating || '')}</text>
    `);
  } else if (vt === 'power_contactor') {
    const faceTop = y + 38;
    const faceH = Math.max(76, h - 76);
    const cy = faceTop + faceH / 2;
    out.push(`
      <rect x="${x + 3}" y="${faceTop}" width="${w - 6}" height="${faceH}" rx="3" fill="#334155" stroke="#0f172a" stroke-width="1.2"/>
      <text x="${x + 8}" y="${faceTop + 14}" font-size="8.5" font-weight="800" fill="#f8fafc">${escXml(device.brand)} ${escXml(device.shortLabel)}</text>
      <rect x="${x + 10}" y="${faceTop + 20}" width="${w - 20}" height="10" rx="1.5" fill="#1e293b"/>
      <rect x="${x + w / 2 - 16}" y="${cy - 12}" width="32" height="26" rx="2" fill="#0f172a" stroke="#64748b"/>
      <rect x="${x + w / 2 - 10}" y="${cy - 4}" width="20" height="10" rx="1" fill="#f97316"/>
      <text x="${x + w / 2}" y="${faceTop + faceH - 8}" text-anchor="middle" font-size="7.5" font-weight="700" fill="#94a3b8">${escXml(device.rating || '')}</text>
    `);
  } else if (vt === 'vfd') {
    const finStart = x + 6;
    const finEnd = x + w - 6;
    out.push(`<rect x="${x + 3}" y="${y + 3}" width="${w - 6}" height="18" rx="2" fill="#475569" stroke="#1e293b" stroke-width="0.9"/>`);
    for (let fx = finStart + 4; fx < finEnd - 2; fx += 9) {
      out.push(`<line x1="${fx}" y1="${y + 5}" x2="${fx}" y2="${y + 19}" stroke="#94a3b8" stroke-width="1.4"/>`);
    }

    const botTerminals = (device.terminals || []).filter(t => t.side === 'bottom');
    const maxTermYOff = botTerminals.reduce((m, t) => Math.max(m, Number(t.yOffsetPx) || 9), 9);
    const termBayH = maxTermYOff + 20;
    const faceTop = y + 23;
    const faceH = Math.max(85, h - 23 - termBayH - 18);
    const dimText = device.widthMm
      ? `${device.widthMm}×${device.heightMm}${device.depthMm ? `×${device.depthMm}` : ''} мм`
      : '';

    out.push(`
      <rect x="${x + 3}" y="${faceTop}" width="${w - 6}" height="${faceH}" rx="3" fill="#1e293b" stroke="#0284c7" stroke-width="1.3"/>
      <rect x="${x + 8}" y="${faceTop + 18}" width="${w - 16}" height="18" rx="2" fill="#0284c7"/>
      <text x="${x + 12}" y="${faceTop + 30}" font-size="8.2" font-weight="800" fill="#ffffff">${escXml(device.brand)} ${escXml(device.shortLabel)}</text>
      <rect x="${x + 14}" y="${faceTop + 42}" width="${w - 28}" height="32" rx="3" fill="#090d14" stroke="#334155"/>
      <text x="${x + w / 2}" y="${faceTop + 63}" text-anchor="middle" font-family="monospace" font-size="14" font-weight="800" fill="#ef4444">50.0 Hz</text>
      <circle cx="${x + 26}" cy="${faceTop + 92}" r="9" fill="#334155" stroke="#94a3b8"/>
      <line x1="${x + 26}" y1="${faceTop + 92}" x2="${x + 31}" y2="${faceTop + 86}" stroke="#38bdf8" stroke-width="1.8"/>
      <rect x="${x + w - 58}" y="${faceTop + 84}" width="20" height="16" rx="2" fill="#16a34a"/>
      <text x="${x + w - 48}" y="${faceTop + 94.5}" text-anchor="middle" font-size="6.2" font-weight="800" fill="#ffffff">RUN</text>
      <rect x="${x + w - 34}" y="${faceTop + 84}" width="20" height="16" rx="2" fill="#dc2626"/>
      <text x="${x + w - 24}" y="${faceTop + 94.5}" text-anchor="middle" font-size="6" font-weight="800" fill="#ffffff">STOP</text>
    `);

    const louverStart = faceTop + 112;
    const louverEnd = faceTop + faceH - 26;
    for (let ly = louverStart; ly <= louverEnd; ly += 10) {
      out.push(`<line x1="${x + 14}" y1="${ly}" x2="${x + w - 14}" y2="${ly}" stroke="#334155" stroke-width="2" stroke-linecap="round"/>`);
    }

    out.push(`
      <text x="${x + w / 2}" y="${faceTop + faceH - 14}" text-anchor="middle" font-size="7.5" font-weight="700" fill="#cbd5e1">${escXml(device.rating || '')}</text>
      ${dimText ? `<text x="${x + w / 2}" y="${faceTop + faceH - 4}" text-anchor="middle" font-size="6.8" font-weight="600" fill="#94a3b8">${escXml(dimText)}</text>` : ''}
    `);

    // Bottom 1/2/3-row terminal bay (inputs, outputs, and power at the bottom)
    const bayY = y + h - termBayH;
    out.push(`<rect x="${x + 3}" y="${bayY}" width="${w - 6}" height="${termBayH - 2}" rx="2.5" fill="#e2e8f0" stroke="#64748b" stroke-width="1"/>`);
    if (maxTermYOff >= 50) {
      out.push(`
        <rect x="${x + 4}" y="${bayY + 1}" width="${w - 8}" height="${Math.max(8, (y + h - 49) - bayY)}" rx="1.5" fill="#dbeafe" opacity="0.55" pointer-events="none"/>
        <rect x="${x + 4}" y="${y + h - 49}" width="${w - 8}" height="24" fill="#fef3c7" opacity="0.55" pointer-events="none"/>
        <line x1="${x + 5}" y1="${y + h - 49}" x2="${x + w - 5}" y2="${y + h - 49}" stroke="#94a3b8" stroke-width="0.9" stroke-dasharray="3 2"/>
        <line x1="${x + 5}" y1="${y + h - 24}" x2="${x + w - 5}" y2="${y + h - 24}" stroke="#94a3b8" stroke-width="0.9" stroke-dasharray="3 2"/>
        <line x1="${x + w * 0.56}" y1="${y + h - 24}" x2="${x + w * 0.56}" y2="${y + h - 2}" stroke="#cbd5e1" stroke-width="0.8"/>
      `);
    } else if (maxTermYOff >= 30) {
      out.push(`
        <line x1="${x + 5}" y1="${y + h - 25}" x2="${x + w - 5}" y2="${y + h - 25}" stroke="#94a3b8" stroke-width="0.9" stroke-dasharray="3 2"/>
        <line x1="${x + w * 0.56}" y1="${y + h - 25}" x2="${x + w * 0.56}" y2="${y + h - 2}" stroke="#cbd5e1" stroke-width="0.8"/>
      `);
    }
  } else if (vt === 'dist_block') {
    const faceTop = y + 38;
    const faceH = Math.max(50, h - 76);
    out.push(`
      <rect x="${x + 4}" y="${faceTop}" width="${w - 8}" height="${faceH}" rx="3" fill="#e0f2fe" stroke="#0284c7" stroke-width="1.2"/>
      <rect x="${x + 10}" y="${faceTop + faceH / 2 - 10}" width="${w - 20}" height="20" rx="2" fill="#d97706"/>
      <text x="${x + w / 2}" y="${faceTop + faceH / 2 + 3}" text-anchor="middle" font-size="8" font-weight="800" fill="#ffffff">РБД</text>
    `);
  } else if (vt === 'ct') {
    const faceTop = y + 36;
    const faceH = Math.max(46, h - 72);
    const cx = x + w / 2;
    const cy = faceTop + faceH / 2;
    out.push(`
      <rect x="${x + 6}" y="${faceTop}" width="${w - 12}" height="${faceH}" rx="4" fill="#334155" stroke="#0f172a"/>
      <circle cx="${cx}" cy="${cy}" r="${Math.min(20, faceH / 2 - 5)}" fill="#0f172a" stroke="#94a3b8" stroke-width="1.5"/>
      <text x="${x + 10}" y="${faceTop + 12}" font-size="7.5" font-weight="800" fill="#facc15">P1</text>
    `);
  } else if (vt === 'plc' || vt === 'relay_module') {
    const winY = y + (h - DIN_WINDOW_H_PX) / 2;
    const isPlc = vt === 'plc';
    out.push(`
      <rect x="${x + 2}" y="${winY}" width="${w - 4}" height="${DIN_WINDOW_H_PX}" rx="3" fill="${isPlc ? '#1e293b' : '#334155'}" stroke="#0f172a" stroke-width="1.2"/>
      <rect x="${x + 6}" y="${winY + 6}" width="${w - 12}" height="18" rx="2" fill="#0ea5e9"/>
      <text x="${x + 10}" y="${winY + 18}" font-size="8.5" font-weight="800" fill="#ffffff">${escXml(device.brand)} • ${escXml(device.shortLabel)}</text>
    `);
    const ledCount = isPlc ? 8 : 6;
    for (let i = 0; i < ledCount; i++) {
      const lx = x + 12 + i * ((w - 24) / Math.max(1, ledCount - 1));
      out.push(`<circle cx="${lx}" cy="${winY + 40}" r="3" fill="${i < 2 ? '#22c55e' : '#f59e0b'}"/>`);
    }
    if (isPlc) {
      out.push(`
        <rect x="${x + 12}" y="${winY + 54}" width="26" height="22" rx="2" fill="#0f172a" stroke="#64748b"/>
        <text x="${x + 25}" y="${winY + 68}" text-anchor="middle" font-size="7" fill="#94a3b8">LAN</text>
        <rect x="${x + 46}" y="${winY + 54}" width="44" height="22" rx="2" fill="#0f172a" stroke="#64748b"/>
        <text x="${x + 68}" y="${winY + 68}" text-anchor="middle" font-size="7" fill="#38bdf8">RS-485</text>
      `);
    } else {
      out.push(`<text x="${x + w / 2}" y="${winY + 70}" text-anchor="middle" font-size="7.5" fill="#cbd5e1">${escXml(device.rating || '')}</text>`);
    }
  } else if (vt === 'pr_screen') {
    const isColor = /205|225/.test(String(device.model || device.shortLabel || ''));
    const isPanel = device.mountZone === 'plate';
    const topMaxOff = (device.terminals || []).filter(t => t.side === 'top').reduce((m, t) => Math.max(m, Number(t.yOffsetPx) || 7), 7);
    const botMaxOff = (device.terminals || []).filter(t => t.side === 'bottom').reduce((m, t) => Math.max(m, Number(t.yOffsetPx) || 7), 7);
    const topBay = topMaxOff > 14 ? Math.max(45, topMaxOff + 22) : 26;
    const botBay = botMaxOff > 14 ? Math.max(45, botMaxOff + 22) : 28;
    const boxY = isPanel ? (y + topBay) : (y + (h - DIN_WINDOW_H_PX) / 2);
    const boxH = isPanel ? Math.max(94, h - topBay - botBay) : DIN_WINDOW_H_PX;
    const scrBg = isColor ? '#0b2545' : '#84cc16';
    const scrFg = isColor ? '#38bdf8' : '#1a2e05';
    const scrSub = isColor ? '#e2e8f0' : '#365314';
    const scrW = Math.max(76, w - 70);
    const scrH = isPanel ? Math.max(46, boxH - 46) : 44;
    const scrY = boxY + 24;
    const padX = x + w - 56;
    out.push(`
      <rect x="${x + 2}" y="${boxY}" width="${w - 4}" height="${boxH}" rx="3" fill="#1e293b" stroke="#0f172a" stroke-width="1.2"/>
      <rect x="${x + 6}" y="${boxY + 5}" width="${w - 12}" height="15" rx="2" fill="#0ea5e9"/>
      <text x="${x + 10}" y="${boxY + 15.5}" font-size="8" font-weight="800" fill="#ffffff">${escXml(device.brand)} • ${escXml(device.shortLabel)}</text>
      <rect x="${x + 8}" y="${scrY}" width="${scrW}" height="${scrH}" rx="2.5" fill="${scrBg}" stroke="#334155" stroke-width="1.1"/>
      <text x="${x + 12}" y="${scrY + 14}" font-family="monospace" font-size="8.5" font-weight="800" fill="${scrFg}">${isColor ? 'RUN • 24.5°C' : 'OWEN PR200'}</text>
      <text x="${x + 12}" y="${scrY + 27}" font-family="monospace" font-size="7.5" font-weight="700" fill="${scrSub}">${isColor ? 'ETH:OK  U=24V' : 'I1..I8   Q1..Q8'}</text>
      ${isColor && scrH >= 52 ? `<text x="${x + 12}" y="${scrY + 41}" font-family="monospace" font-size="7" font-weight="700" fill="#86efac">P=1.4bar  AUTO</text>` : ''}
      <rect x="${padX}" y="${scrY}" width="21" height="16" rx="2" fill="#334155" stroke="#64748b"/>
      <text x="${padX + 10.5}" y="${scrY + 10.5}" text-anchor="middle" font-size="6" font-weight="800" fill="#e2e8f0">ESC</text>
      <rect x="${padX + 24}" y="${scrY}" width="21" height="16" rx="2" fill="#0284c7" stroke="#38bdf8"/>
      <text x="${padX + 34.5}" y="${scrY + 10.5}" text-anchor="middle" font-size="6.5" font-weight="800" fill="#ffffff">OK</text>
      <rect x="${padX}" y="${scrY + 20}" width="21" height="16" rx="2" fill="#334155" stroke="#64748b"/>
      <text x="${padX + 10.5}" y="${scrY + 30.5}" text-anchor="middle" font-size="8" font-weight="800" fill="#e2e8f0">▲</text>
      <rect x="${padX + 24}" y="${scrY + 20}" width="21" height="16" rx="2" fill="#334155" stroke="#64748b"/>
      <text x="${padX + 34.5}" y="${scrY + 30.5}" text-anchor="middle" font-size="8" font-weight="800" fill="#e2e8f0">▼</text>
      <circle cx="${x + 13}" cy="${boxY + boxH - 10}" r="2.8" fill="#22c55e"/>
      <circle cx="${x + 23}" cy="${boxY + boxH - 10}" r="2.8" fill="#f59e0b"/>
      <text x="${x + 31}" y="${boxY + boxH - 7.5}" font-size="6.8" font-weight="700" fill="#94a3b8">${escXml(device.rating || '')}</text>
    `);
  } else if (vt === 'meter') {
    const winY = y + (h - DIN_WINDOW_H_PX) / 2;
    out.push(`
      <rect x="${x + 3}" y="${winY}" width="${w - 6}" height="${DIN_WINDOW_H_PX}" rx="3" fill="#f8fafc" stroke="#64748b" stroke-width="1"/>
      <text x="${x + 10}" y="${winY + 15}" font-size="9" font-weight="800" fill="#0f172a">${escXml(device.brand)} ${escXml(device.shortLabel)}</text>
      <rect x="${x + 10}" y="${winY + 24}" width="${w - 20}" height="32" rx="3" fill="#a7f3d0" stroke="#065f46" stroke-width="1.2"/>
      <text x="${x + w - 16}" y="${winY + 45}" text-anchor="end" font-family="monospace" font-size="13" font-weight="800" fill="#064e3b">00142.8</text>
      <circle cx="${x + 16}" cy="${winY + 69}" r="3.5" fill="#ef4444"/>
      <text x="${x + 24}" y="${winY + 72}" font-size="7.5" fill="#475569">kWh • 1600 imp</text>
    `);
  } else if (vt === 'din_socket') {
    const winY = y + (h - DIN_WINDOW_H_PX) / 2;
    const cx = x + w / 2;
    const cy = winY + DIN_WINDOW_H_PX / 2 + 3;
    out.push(`
      <rect x="${x + 2}" y="${winY}" width="${w - 4}" height="${DIN_WINDOW_H_PX}" rx="3" fill="#ffffff" stroke="#94a3b8"/>
      <text x="${x + 6}" y="${winY + 11}" font-size="7.5" font-weight="800" fill="#1e293b">${escXml(device.brand)}</text>
      <text x="${x + w - 6}" y="${winY + 11}" text-anchor="end" font-size="7" font-weight="700" fill="#64748b">16A 250V~</text>
      <circle cx="${cx}" cy="${cy}" r="26" fill="#e2e8f0" stroke="#64748b" stroke-width="1.5"/>
      <circle cx="${cx - 10}" cy="${cy}" r="3.5" fill="#1e293b"/>
      <circle cx="${cx + 10}" cy="${cy}" r="3.5" fill="#1e293b"/>
      <rect x="${cx - 2}" y="${cy - 25}" width="4" height="7" fill="#d97706"/>
      <rect x="${cx - 2}" y="${cy + 18}" width="4" height="7" fill="#d97706"/>
    `);
  } else {
    // spd, switch_i0ii, generic
    const winY = y + (h - DIN_WINDOW_H_PX) / 2;
    out.push(`
      <rect x="${x + 2}" y="${winY}" width="${w - 4}" height="${DIN_WINDOW_H_PX}" rx="2" fill="#ffffff" stroke="#94a3b8"/>
      <text x="${x + w / 2}" y="${winY + 18}" text-anchor="middle" font-size="8.5" font-weight="800" fill="#0f172a">${escXml(device.brand)}</text>
      <rect x="${x + w / 2 - 18}" y="${winY + 28}" width="36" height="36" rx="18" fill="${vt === 'switch_i0ii' ? '#dc2626' : '#22c55e'}" stroke="#334155" stroke-width="1.2"/>
      <text x="${x + w / 2}" y="${winY + 50}" text-anchor="middle" font-size="9" font-weight="800" fill="#ffffff">${vt === 'switch_i0ii' ? 'I-0-II' : 'OK'}</text>
      <text x="${x + w / 2}" y="${winY + 80}" text-anchor="middle" font-size="7.5" fill="#475569">${escXml(device.rating || '')}</text>
    `);
  }

  return out.join('\n');
}

export function renderDeviceSVG(project, device, isSelected, ui) {
  const { x, y, w, h } = getDeviceBounds(project, device);
  const isSlim = w < 26;

  if (device.visualType === 'cab_bus_n' || device.visualType === 'cab_bus_pe') {
    const isPe = device.visualType === 'cab_bus_pe';
    const isTop = device.mountZone !== 'bottom';
    const bodyCol = isPe ? '#16a34a' : '#2563eb';
    const parts = [];
    parts.push(`<g class="device-group cabinet-bus-group ${isSelected ? 'is-selected' : ''}" data-device-id="${escXml(device.id)}" filter="url(#dev-shadow)">`);

    // Left & right insulated mounting brackets
    parts.push(`
      <rect x="${x}" y="${y}" width="11" height="${h}" rx="2.5" fill="${bodyCol}" stroke="#1e293b" stroke-width="1"/>
      <rect x="${x + w - 11}" y="${y}" width="11" height="${h}" rx="2.5" fill="${bodyCol}" stroke="#1e293b" stroke-width="1"/>
      <rect x="${x + 8}" y="${y + 2}" width="${Math.max(16, w - 16)}" height="${h - 4}" rx="3"
        fill="${bodyCol}" stroke="${isSelected ? '#3b82f6' : '#1e293b'}" stroke-width="${isSelected ? 2 : 1}"/>
    `);
    if (isPe) {
      parts.push(`
        <rect x="${x + 12}" y="${isTop ? y + 3 : y + h - 7}" width="${Math.max(12, w - 24)}" height="4" rx="1"
          fill="#facc15" pointer-events="none"/>
      `);
    }

    // Brass screw bar
    const brassY = isTop ? (y + h - 17) : (y + 3);
    parts.push(`
      <rect x="${x + 12}" y="${brassY}" width="${Math.max(12, w - 24)}" height="14" rx="2"
        fill="#eab308" stroke="#a16207" stroke-width="0.9"/>
    `);

    // Terminal screws & interactive pins
    for (const t of (device.terminals || [])) {
      const tx = x + w * t.offsetRatio;
      const ty = isTop ? (y + h - 7) : (y + 7);
      const isStart = ui.pendingWireStart &&
        ui.pendingWireStart.deviceId === device.id &&
        ui.pendingWireStart.terminalId === t.id;

      parts.push(`<circle cx="${tx}" cy="${ty}" r="3.8" fill="#475569" stroke="#1e293b" stroke-width="0.7"/>`);
      parts.push(`<line x1="${tx - 2}" y1="${ty}" x2="${tx + 2}" y2="${ty}" stroke="#cbd5e1" stroke-width="0.9"/>`);
    }

    // Outer badge label (on side away from pins)
    if (ui.layers.labels) {
      const lblY = isTop ? (y + 12) : (y + h - 5);
      const txt = `${device.designation} • ${isPe ? 'PE' : 'N'} (${(device.terminals || []).length} отв.)`;
      parts.push(`
        <text x="${x + w / 2}" y="${lblY}" text-anchor="middle" font-size="8.5" font-weight="800" fill="#ffffff" pointer-events="none">${escXml(txt)}</text>
      `);
    }

    if (isSelected) {
      parts.push(`
        <rect x="${x - 2}" y="${y - 2}" width="${w + 4}" height="${h + 4}" rx="4"
          fill="none" stroke="#3b82f6" stroke-width="2" stroke-dasharray="5 3" pointer-events="none"/>
      `);
    }
    parts.push('</g>');
    return parts.join('\n');
  }

  const parts = [];
  parts.push(`<g class="device-group ${isSelected ? 'is-selected' : ''}" data-device-id="${escXml(device.id)}" filter="url(#dev-shadow)">`);

  // Outer module housing
  parts.push(`
    <rect x="${x + 0.5}" y="${y}" width="${w - 1}" height="${h}" rx="3"
      fill="url(#module-body-grad)" stroke="${isSelected ? '#3b82f6' : '#64748b'}" stroke-width="${isSelected ? 2.5 : 1.1}"/>
  `);

  parts.push(renderPoleFace(x, y, w, h, device));

  const topMaxOff = (device.terminals || []).filter(t => t.side === 'top').reduce((m, t) => Math.max(m, Number(t.yOffsetPx) || 7), 7);
  const botMaxOff = (device.terminals || []).filter(t => t.side === 'bottom').reduce((m, t) => Math.max(m, Number(t.yOffsetPx) || 7), 7);
  const hasTwoTierTop = topMaxOff > 14;
  const hasTwoTierBot = botMaxOff > 14;

  // Terminal screw holes and contact markings
  const isNarrow = w < 18;
  const isBreaker = isBreakerDevice(device) && !isSlim;
  for (const t of (device.terminals || [])) {
    const tx = x + w * t.offsetRatio;
    const yOff = Number(t.yOffsetPx) || 7;
    const ty = t.side === 'top' ? y + yOff : y + h - yOff;
    const spacing = getTerminalRowSpacing(device, w, t.side, yOff);
    const tScrewR = isNarrow ? 3.1 : (spacing < 16 ? 2.8 : (spacing < 22 ? 3.3 : 4.5));

    // Dual-conductor cage clamp pocket for circuit breakers
    if (isBreaker) {
      const slotY = t.side === 'top' ? (ty - 4.3) : (ty + 2.1);
      parts.push(`
        <rect x="${tx - 6.8}" y="${ty - 4.3}" width="13.6" height="8.6" rx="1.6" fill="#334155" stroke="#1e293b" stroke-width="0.7"/>
        <rect x="${tx - 5.7}" y="${slotY}" width="2.4" height="2.2" rx="0.5" fill="#0f172a"/>
        <rect x="${tx + 3.3}" y="${slotY}" width="2.4" height="2.2" rx="0.5" fill="#0f172a"/>
      `);
    }

    // Physical screw pocket
    parts.push(`<circle cx="${tx}" cy="${ty}" r="${tScrewR}" fill="#475569" stroke="#1e293b" stroke-width="0.8"/>`);
    parts.push(`<line x1="${tx - tScrewR * 0.55}" y1="${ty}" x2="${tx + tScrewR * 0.55}" y2="${ty}" stroke="#cbd5e1" stroke-width="0.9"/>`);

    // Contact marking right beside screw pocket (e.g. L, N, PE, 1..8, A1, A2)
    if (!isSlim && (ui.layers.labels || ui.layers.terminals || ui.tool === 'wire')) {
      const isTwoTierSide = t.side === 'top' ? hasTwoTierTop : hasTwoTierBot;
      const shortLbl = getShortTerminalText(t, spacing);
      const col = getTerminalLabelColor(t);
      const lblY = t.side === 'top' ? (ty + (isTwoTierSide ? 9.5 : 13.5)) : (ty - (isTwoTierSide ? 6.2 : 8));
      const fSize = spacing < 16 ? 5.2 : (spacing < 20 ? 5.8 : (isTwoTierSide ? 6.2 : 7));
      const lblUpper = shortLbl.toUpperCase();
      const highlightPill = lblUpper === 'A1' || lblUpper === 'A2' || t.poleType === 'PE' || t.poleType === 'N' || device.visualType === 'din_socket';
      if (highlightPill) {
        const pillH = isTwoTierSide ? 7.4 : 9.2;
        const pillY = lblY - (isTwoTierSide ? 5.8 : 7.2);
        const pillW = Math.min(spacing - 2, Math.max(10, shortLbl.length * 4.5 + 3.5));
        parts.push(`
          <rect x="${tx - pillW / 2}" y="${pillY}" width="${pillW}" height="${pillH}" rx="1.6"
            fill="#f1f5f9" stroke="${col}" stroke-width="0.6" opacity="0.95" pointer-events="none"/>
        `);
      }
      parts.push(`
        <text class="terminal-label" x="${tx}" y="${lblY}" text-anchor="middle"
          font-size="${fSize}" font-weight="800" fill="${col}" pointer-events="none">${escXml(shortLbl)}</text>
      `);
    }
  }

  // Designation badge & bottom label (positioned cleanly between contact labels and DIN window)
  if (ui.layers.labels && !isSlim) {
    const desigY = hasTwoTierTop ? (y + topMaxOff + 11.5) : (y + 25);
    const desigH = hasTwoTierTop ? 10.5 : 12;
    parts.push(`
      <rect x="${x + 2}" y="${desigY}" width="${Math.min(w - 4, 34)}" height="${desigH}" rx="2" fill="#0f172a" opacity="0.88"/>
      <text x="${x + 4}" y="${desigY + (hasTwoTierTop ? 8 : 9)}" font-size="${hasTwoTierTop ? 7.8 : 8.5}" font-weight="800" fill="#f8fafc">${escXml(device.designation)}</text>
    `);
    if (device.label) {
      const shortTxt = device.label.length > Math.floor(w / 5.5)
        ? device.label.slice(0, Math.max(4, Math.floor(w / 5.5) - 1)) + '…'
        : device.label;
      const vfdBotMax = device.visualType === 'vfd'
        ? (device.terminals || []).filter(t => t.side === 'bottom').reduce((m, t) => Math.max(m, Number(t.yOffsetPx) || 9), 9)
        : 0;
      const bannerH = (device.visualType !== 'vfd' && hasTwoTierBot) ? 10.5 : 12;
      const bannerY = device.visualType === 'vfd'
        ? (y + h - (vfdBotMax + 20) - 15)
        : (hasTwoTierBot ? (y + h - (botMaxOff + 21.5)) : (y + h - 36));
      parts.push(`
        <rect x="${x + 2}" y="${bannerY}" width="${w - 4}" height="${bannerH}" rx="2" fill="#1e293b" opacity="0.85"/>
        <text x="${x + w / 2}" y="${bannerY + (bannerH === 10.5 ? 8 : 9)}" text-anchor="middle" font-size="${bannerH === 10.5 ? 7 : 7.5}" font-weight="600" fill="#e2e8f0">${escXml(shortTxt)}</text>
      `);
    }
  } else if (ui.layers.labels && isSlim && w >= 9) {
    if (device.visualType !== 'terminal_fuse' && device.visualType !== 'terminal_disc') {
      const isDarkSlim = device.bodyColor === '#475569' || device.bodyColor === '#334155' || device.terminals?.[0]?.poleType === 'PE';
      parts.push(`
        <text x="${x + w / 2}" y="${y + h / 2 + 2.5}" text-anchor="middle" font-size="${w < 14 ? 6.2 : 7}" font-weight="800"
          transform="rotate(-90 ${x + w / 2} ${y + h / 2})" fill="${isDarkSlim ? '#f8fafc' : '#0f172a'}" pointer-events="none">${escXml(device.designation)}</text>
      `);
    }
  }

  // Selection frame highlight
  if (isSelected) {
    parts.push(`
      <rect x="${x - 2}" y="${y - 2}" width="${w + 4}" height="${h + 4}" rx="4"
        fill="none" stroke="#3b82f6" stroke-width="2" stroke-dasharray="5 3" pointer-events="none"/>
    `);
  }

  parts.push('</g>');
  return parts.join('\n');
}

export function renderTerminalPinsOverlaySVG(project, ui) {
  if (!ui.layers.terminals && ui.tool !== 'wire' && !ui.pendingWireStart) return '';

  const termWireCounts = new Map();
  for (const w of (project.wires || [])) {
    const k1 = `${w.fromDeviceId}:${w.fromTerminalId}`;
    const k2 = `${w.toDeviceId}:${w.toTerminalId}`;
    termWireCounts.set(k1, (termWireCounts.get(k1) || 0) + 1);
    termWireCounts.set(k2, (termWireCounts.get(k2) || 0) + 1);
  }

  const selSet = new Set(ui.selectedDeviceIds || []);
  const parts = [];

  for (const device of (project.devices || [])) {
    const { x, y, w, h } = getDeviceBounds(project, device);
    const isCabBus = device.visualType === 'cab_bus_n' || device.visualType === 'cab_bus_pe';
    const isTopCab = device.mountZone !== 'bottom';
    const isNarrow = w < 18;
    const isBreaker = isBreakerDevice(device);
    const isSelected = selSet.has(device.id);

    for (const t of (device.terminals || [])) {
      const tx = x + w * t.offsetRatio;
      const yOff = Number(t.yOffsetPx) || 7;
      const ty = isCabBus
        ? (isTopCab ? (y + h - 7) : (y + 7))
        : (t.side === 'top' ? y + yOff : y + h - yOff);

      const isStart = ui.pendingWireStart &&
        ui.pendingWireStart.deviceId === device.id &&
        ui.pendingWireStart.terminalId === t.id;
      const used = termWireCounts.get(`${device.id}:${t.id}`) || 0;
      const maxWires = getTerminalMaxWires(device, t);
      const isFull = Boolean(maxWires && used >= maxWires);
      const isPartial = Boolean(maxWires && used > 0 && used < maxWires);

      const spacing = isCabBus ? 18 : getTerminalRowSpacing(device, w, t.side, yOff);
      const wireMode = ui.tool === 'wire' || Boolean(ui.pendingWireStart);
      const defaultPinR = wireMode ? (isBreaker ? 6.8 : 6.5) : 5;
      const pinR = isCabBus
        ? (ui.tool === 'wire' ? 5.5 : 4.5)
        : isNarrow
          ? (ui.tool === 'wire' ? 5 : 3.8)
          : (spacing < 16 ? (wireMode ? 4.4 : 3.4) : (spacing < 22 ? (wireMode ? 5.2 : 4.0) : defaultPinR));

      let fill = 'rgba(59,130,246,0.22)';
      let stroke = '#3b82f6';
      let strokeW = isCabBus ? 1.1 : 1.2;
      if (isStart) {
        fill = '#f59e0b';
        stroke = '#ffffff';
        strokeW = 2;
      } else if (isFull) {
        fill = 'rgba(245,158,11,0.32)';
        stroke = '#f59e0b';
        strokeW = 1.6;
      } else if (isPartial) {
        fill = 'rgba(16,185,129,0.28)';
        stroke = '#10b981';
        strokeW = 1.6;
      }

      const poleFallback = isCabBus ? (device.visualType === 'cab_bus_pe' ? 'PE' : 'N') : 'L';
      const titleText = isBreaker
        ? `${device.designation} : ${t.label} (${t.poleType || ''}) — ${used}/${maxWires} пров.${isFull ? ' (макс. 2)' : ' (можно подключить до 2)'}`
        : `${device.designation} : ${t.label} (${t.poleType || ''})${used > 0 ? ` — подключено: ${used}` : ''}`;

      parts.push(`
        <circle class="terminal-pin ${isStart ? 'is-active' : ''} ${isPartial ? 'is-partial' : ''} ${isFull ? 'is-full' : ''}"
          data-device-id="${escXml(device.id)}"
          data-terminal-id="${escXml(t.id)}"
          data-pole-type="${escXml(t.poleType || poleFallback)}"
          data-used="${used}"
          data-max="${maxWires ?? ''}"
          cx="${tx}" cy="${ty}" r="${pinR}"
          fill="${fill}" stroke="${stroke}" stroke-width="${strokeW}"><title>${escXml(titleText)}</title></circle>
      `);

      if (isBreaker && used > 0 && (ui.tool === 'wire' || ui.pendingWireStart || isSelected)) {
        const px = tx + 9;
        const py = t.side === 'top' ? ty - 7 : ty + 7;
        const pillCol = isFull ? '#d97706' : '#059669';
        parts.push(`
          <rect x="${px - 8}" y="${py - 4.5}" width="16" height="9" rx="2.5" fill="${pillCol}" stroke="#0f172a" stroke-width="0.6" pointer-events="none"/>
          <text x="${px}" y="${py + 2.2}" text-anchor="middle" font-size="6.3" font-weight="800" fill="#ffffff" pointer-events="none">${used}/${maxWires}</text>
        `);
      }
    }
  }

  return parts.join('\n');
}

export function renderWiresSVG(project, routedWires, ui) {
  if (!ui.layers.wires) return '';
  const parts = [];

  for (const rw of routedWires) {
    const w = rw.wire;
    const isSel = ui.selectedWireId === w.id;
    const strokePaint = rw.netInfo.pattern || rw.netInfo.color;
    const strokeW = Math.min(7, Math.max(2.4, 2 + Math.sqrt(Number(w.section) || 2.5) * 0.9));

    parts.push(`<g class="wire-group ${isSel ? 'is-selected' : ''}" data-wire-id="${escXml(w.id)}">`);
    // Invisible wide hit area
    parts.push(`<path d="${rw.pathD}" stroke="transparent" stroke-width="14" fill="none" stroke-linecap="round"/>`);
    // Contrast halo
    parts.push(`<path class="wire-halo" d="${rw.pathD}" stroke-width="${strokeW + 3}"/>`);
    // Main conductor
    parts.push(`
      <path d="${rw.pathD}" stroke="${strokePaint}" stroke-width="${isSel ? strokeW + 1.8 : strokeW}"
        fill="none" stroke-linecap="round" stroke-linejoin="round"
        ${isSel ? 'filter="url(#wire-glow)"' : ''}/>
    `);

    if (ui.layers.wireMarks) {
      const lx = rw.labelPos.x;
      const ly = rw.labelPos.y;
      parts.push(`
        <rect x="${lx - 13}" y="${ly - 7}" width="26" height="14" rx="3"
          fill="${isSel ? '#3b82f6' : '#0f172a'}" stroke="${rw.netInfo.color}" stroke-width="1"/>
        <text x="${lx}" y="${ly + 3}" text-anchor="middle" font-size="7.5" font-weight="700" fill="#ffffff">${escXml(w.mark)}</text>
      `);
    }
    parts.push('</g>');
  }

  return parts.join('\n');
}

export function renderPlastronSVG(project, ui) {
  if (!ui.layers.plastron) return '';
  const layout = getEnclosureLayout(project.enclosure);
  const isDark = ui.theme === 'dark';

  if (layout.isShmp) {
    return `
      <g class="plastron-layer" pointer-events="none">
        <rect x="0" y="0" width="${layout.width}" height="${layout.height}" rx="6"
          fill="${isDark ? '#1e293b' : '#cbd5e1'}" fill-opacity="0.88"
          stroke="${isDark ? '#475569' : '#64748b'}" stroke-width="2"/>
        <rect x="24" y="24" width="${layout.width - 48}" height="${layout.height - 48}" rx="4"
          fill="none" stroke="${isDark ? '#334155' : '#94a3b8'}" stroke-width="1.5"/>
        <polygon points="${layout.width / 2},${layout.height / 2 - 42} ${layout.width / 2 + 38},${layout.height / 2 + 24} ${layout.width / 2 - 38},${layout.height / 2 + 24}"
          fill="#facc15" stroke="#0f172a" stroke-width="2"/>
        <text x="${layout.width / 2}" y="${layout.height / 2 + 12}" text-anchor="middle" font-size="24" font-weight="900" fill="#0f172a">⚡</text>
        <text x="${layout.width / 2}" y="${layout.height / 2 + 52}" text-anchor="middle" font-size="14" font-weight="800" fill="${isDark ? '#e2e8f0' : '#0f172a'}">${escXml(project.enclosure.name)}</text>
        <text x="${layout.width / 2}" y="${layout.height / 2 + 72}" text-anchor="middle" font-size="11" fill="${isDark ? '#94a3b8' : '#475569'}">Осторожно! Электрическое напряжение • ${escXml(project.enclosure.ip || 'IP54')}</text>
      </g>
    `;
  }

  // Even-odd mask path covering cabinet interior with rectangular 45mm DIN window cutouts
  let maskD = `M 12 12 H ${layout.width - 12} V ${layout.height - 12} H 12 Z `;
  const labels = [];

  for (let r = 0; r < layout.rows; r++) {
    const ry = layout.railY(r);
    const winY = ry + (DEVICE_H_PX - DIN_WINDOW_H_PX) / 2;
    const winX = layout.railX - 2;
    const winW = layout.railWidthPx + 4;
    // Cutout rectangle (counter-clockwise or evenodd)
    maskD += `M ${winX} ${winY} H ${winX + winW} V ${winY + DIN_WINDOW_H_PX} H ${winX} Z `;

    // Printed circuit strip under the window
    labels.push(`
      <rect x="${winX}" y="${winY + DIN_WINDOW_H_PX + 4}" width="${winW}" height="24" rx="2"
        fill="${isDark ? '#1e293b' : '#ffffff'}" stroke="${isDark ? '#475569' : '#94a3b8'}" stroke-width="0.9"/>
    `);

    const rowDevs = project.devices
      .filter(d => (!d.mountZone || d.mountZone === 'rail') && d.row === r)
      .sort((a, b) => a.slot - b.slot);
    for (const d of rowDevs) {
      const dx = layout.railX + d.slot * MODULE_PX;
      const dw = d.modules * MODULE_PX;
      const lbl = (d.label || d.shortLabel || '').slice(0, Math.max(3, Math.floor(dw / 5.5)));
      labels.push(`
        <line x1="${dx}" y1="${winY + DIN_WINDOW_H_PX + 4}" x2="${dx}" y2="${winY + DIN_WINDOW_H_PX + 28}" stroke="${isDark ? '#334155' : '#cbd5e1'}" stroke-width="0.8"/>
        <text x="${dx + dw / 2}" y="${winY + DIN_WINDOW_H_PX + 14}" text-anchor="middle" font-size="7.5" font-weight="800" fill="${isDark ? '#93c5fd' : '#1d4ed8'}">${escXml(d.designation)}</text>
        <text x="${dx + dw / 2}" y="${winY + DIN_WINDOW_H_PX + 24}" text-anchor="middle" font-size="6.8" fill="${isDark ? '#cbd5e1' : '#334155'}">${escXml(lbl)}</text>
      `);
    }
  }

  return `
    <g class="plastron-layer" pointer-events="none">
      <path d="${maskD}" fill-rule="evenodd"
        fill="${isDark ? '#1f2937' : '#e2e8f0'}" fill-opacity="0.91"
        stroke="${isDark ? '#475569' : '#94a3b8'}" stroke-width="1.5"/>
      ${labels.join('\n')}
    </g>
  `;
}

export function renderBusbarsSVG(project, ui) {
  const busbars = project.busbars || [];
  if (busbars.length === 0) return '';
  const layout = getEnclosureLayout(project.enclosure);

  const phaseMeta = {
    L1: { color: '#9A5B25', label: 'L1' },
    L2: { color: '#1F242C', label: 'L2' },
    L3: { color: '#7A828E', label: 'L3' },
    L:  { color: '#C6463B', label: 'L'  },
    N:  { color: '#1D6FE2', label: 'N'  }
  };

  const parts = [];
  for (const b of busbars) {
    const rail = getRailGeom(project, b.row, b.railId || null);
    if (!rail) continue;
    const x = rail.x + b.startSlot * MODULE_PX;
    const w = b.modules * MODULE_PX;
    const ry = rail.y;
    const isTop = (b.side || 'top') !== 'bottom';
    const isSel = ui.selectedBusbarId === b.id;

    const barH = 17;
    const barY = isTop ? (ry - 22) : (ry + DEVICE_H_PX + 5);
    const pinTipY = isTop ? (ry + 7) : (ry + DEVICE_H_PX - 7);
    const pinStartY = isTop ? (barY + barH) : barY;

    const poles = Number(b.poles) || 3;
    const seq = poles === 3 ? ['L1', 'L2', 'L3']
      : poles === 4 ? ['L1', 'L2', 'L3', 'N']
      : poles === 2 ? ['L', 'N']
      : ['L'];

    parts.push(`<g class="busbar-group ${isSel ? 'is-selected' : ''}" data-busbar-id="${escXml(b.id)}">`);

    // Copper pins / fork teeth entering each 1M slot (pointer-events=none so terminal pins stay clickable)
    const pinSlots = Math.floor(b.modules);
    for (let i = 0; i < pinSlots; i++) {
      const px = x + (i + 0.5) * MODULE_PX;
      const phKey = seq[i % seq.length];
      const ph = phaseMeta[phKey] || phaseMeta.L;

      if (b.pinType === 'FORK') {
        parts.push(`
          <path d="M ${px - 3.5} ${pinStartY} L ${px - 3.5} ${pinTipY} M ${px + 3.5} ${pinStartY} L ${px + 3.5} ${pinTipY}"
            stroke="#d97706" stroke-width="2.3" stroke-linecap="round" pointer-events="none"/>
        `);
      } else {
        parts.push(`
          <rect x="${px - 2.3}" y="${Math.min(pinStartY, pinTipY)}" width="4.6" height="${Math.abs(pinTipY - pinStartY)}"
            rx="1" fill="#d97706" stroke="#92400e" stroke-width="0.6" pointer-events="none"/>
        `);
      }
      // Small phase color collar right at the pin root
      parts.push(`
        <rect x="${px - 6}" y="${isTop ? barY + barH - 4 : barY}" width="12" height="4" rx="1"
          fill="${ph.color}" pointer-events="none"/>
      `);
    }

    // Insulated polycarbonate busbar body
    parts.push(`
      <rect x="${x + 1}" y="${barY}" width="${Math.max(10, w - 2)}" height="${barH}" rx="2.5"
        fill="#e2e8f0" stroke="${isSel ? '#3b82f6' : '#475569'}" stroke-width="${isSel ? 2.2 : 1.1}"/>
    `);

    // End caps
    parts.push(`
      <rect x="${x}" y="${barY - 0.5}" width="5" height="${barH + 1}" rx="1.5" fill="#334155"/>
      <rect x="${x + w - 5}" y="${barY - 0.5}" width="5" height="${barH + 1}" rx="1.5" fill="#334155"/>
    `);

    // Internal copper bus strips indicator (1..4 stripes)
    const stripeCount = Math.min(4, seq.length);
    for (let s = 0; s < stripeCount; s++) {
      const ph = phaseMeta[seq[s]] || phaseMeta.L;
      const sy = barY + 3 + s * (10 / stripeCount);
      parts.push(`
        <line x1="${x + 7}" y1="${sy}" x2="${x + w - 7}" y2="${sy}"
          stroke="${ph.color}" stroke-width="1.6" opacity="0.85" pointer-events="none"/>
      `);
    }

    // Per-pin phase labels (L1, L2, L3...)
    for (let i = 0; i < pinSlots; i++) {
      const px = x + (i + 0.5) * MODULE_PX;
      const phKey = seq[i % seq.length];
      const ph = phaseMeta[phKey] || phaseMeta.L;
      parts.push(`
        <rect x="${px - 7}" y="${barY + 3}" width="14" height="10" rx="2" fill="#0f172a" opacity="0.82" pointer-events="none"/>
        <text x="${px}" y="${barY + 10.5}" text-anchor="middle" font-size="6.8" font-weight="800"
          fill="${phKey === 'N' ? '#60a5fa' : '#f8fafc'}" pointer-events="none">${ph.label}</text>
      `);
    }

    // Compact badge on right/top edge
    parts.push(`
      <rect x="${x + 6}" y="${isTop ? barY - 11 : barY + barH + 1}" width="54" height="10" rx="2"
        fill="${isSel ? '#3b82f6' : '#1e293b'}" opacity="0.92" pointer-events="none"/>
      <text x="${x + 33}" y="${isTop ? barY - 3.5 : barY + barH + 8.5}" text-anchor="middle"
        font-size="6.8" font-weight="800" fill="#ffffff" pointer-events="none">${escXml(b.mark)} • ${poles}P ${b.ratedAmps || 63}A</text>
    `);

    if (isSel) {
      parts.push(`
        <rect x="${x - 2}" y="${barY - 2}" width="${w + 4}" height="${barH + 4}" rx="3"
          fill="none" stroke="#3b82f6" stroke-width="2" stroke-dasharray="4 3" pointer-events="none"/>
      `);
    }

    parts.push('</g>');
  }

  return parts.join('\n');
}

export function renderAnnotationsSVG(project, ui) {
  const parts = [];
  for (const a of (project.annotations || [])) {
    const isSel = ui.selectedAnnotationId === a.id;
    parts.push(`
      <g class="annotation-group ${isSel ? 'is-selected' : ''}" data-annotation-id="${escXml(a.id)}">
        <rect x="${a.x - 6}" y="${a.y - 14}" width="${Math.max(90, a.text.length * 7.5 + 14)}" height="22" rx="4"
          fill="${ui.theme === 'dark' ? 'rgba(15,23,42,0.88)' : 'rgba(255,255,255,0.92)'}"
          stroke="${isSel ? '#3b82f6' : '#475569'}" stroke-width="${isSel ? 1.8 : 1}"/>
        <text x="${a.x}" y="${a.y + 1}" font-size="11.5" font-weight="700"
          fill="${ui.theme === 'dark' ? '#e2e8f0' : '#0f172a'}">${escXml(a.text)}</text>
      </g>
    `);
  }
  return parts.join('\n');
}
