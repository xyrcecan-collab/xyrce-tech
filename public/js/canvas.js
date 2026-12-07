import { DUCT_CATALOG } from './catalog.js';
import {
  CAB_BUS_H_PX,
  DEVICE_H_MM,
  DEVICE_H_PX,
  MODULE_MM,
  MODULE_PX,
  PX_PER_MM,
  getAllRails,
  getDuctBounds,
  getEnclosureLayout,
  getRailGeom,
  getTerminalMaxWires,
  getTerminalPos,
  getTerminalWireCount,
  inferNetFromPole,
  routeAllWires
} from './router.js';
import {
  renderAnnotationsSVG,
  renderBusbarsSVG,
  renderDeviceSVG,
  renderEnclosureSVG,
  renderPlastronSVG,
  renderSvgDefs,
  renderTerminalPinsOverlaySVG,
  renderWiresSVG
} from './deviceRenderer.js';
import { store } from './state.js';

export class CadCanvas {
  constructor(containerEl) {
    this.container = containerEl;
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'cad-svg');
    this.svg.setAttribute('width', '100%');
    this.svg.setAttribute('height', '100%');
    this.container.appendChild(this.svg);

    this.dragState = null; // { type: 'pan'|'device'|'catalog', ... }
    this.spacePressed = false;
    this.lastCursorWorld = { x: 0, y: 0 };

    this._bindEvents();
  }

  screenToWorld(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    const { zoom, panX, panY } = store.state.ui;
    return {
      x: (clientX - rect.left - panX) / zoom,
      y: (clientY - rect.top - panY) / zoom
    };
  }

  worldToRailSlot(wx, wy, widthModules = 1, isFineMm = false, ignoreDeviceId = null) {
    const rails = getAllRails(store.state.project);
    let bestRail = null;
    let bestScore = Infinity;

    for (const rail of rails) {
      const cy = rail.y + DEVICE_H_PX / 2;
      const distY = Math.abs(wy - cy);
      if (distY >= DEVICE_H_PX * 0.68) continue;
      const inBoundsX = wx >= rail.x - 40 && wx <= rail.x + rail.widthPx + 40;
      if (rail.isCustom && !inBoundsX) continue;
      const penaltyX = inBoundsX ? 0 : 120;
      const score = distY + penaltyX;
      if (score < bestScore) {
        bestScore = score;
        bestRail = rail;
      }
    }
    if (!bestRail) return null;

    const rawSlot = (wx - bestRail.x) / MODULE_PX - widthModules / 2;
    const maxSlot = Math.max(0, bestRail.modules - widthModules);
    const fine = isFineMm || Math.abs(widthModules * 2 - Math.round(widthModules * 2)) >= 0.01;
    let snappedSlot;

    if (fine) {
      const targets = [0, maxSlot];
      for (const d of store.state.project.devices) {
        if (d.id === ignoreDeviceId) continue;
        if (d.mountZone && d.mountZone !== 'rail') continue;
        const onSame = bestRail.isCustom ? d.railId === bestRail.id : (!d.railId && d.row === bestRail.row);
        if (!onSame) continue;
        targets.push(Number(d.slot) + Number(d.modules));
        targets.push(Number(d.slot) - widthModules);
      }
      let snapTarget = null;
      let snapDistPx = Infinity;
      for (const t of targets) {
        if (t < -1e-4 || t > maxSlot + 1e-4) continue;
        const dPx = Math.abs(rawSlot - t) * MODULE_PX;
        if (dPx <= 10 && dPx < snapDistPx) {
          snapDistPx = dPx;
          snapTarget = Math.round(t * 10000) / 10000;
        }
      }
      if (snapTarget !== null) {
        snappedSlot = snapTarget;
      } else {
        const mmPos = Math.round(rawSlot * MODULE_MM);
        snappedSlot = Math.max(0, Math.min(maxSlot, Math.round((mmPos / MODULE_MM) * 10000) / 10000));
      }
    } else {
      const step = (widthModules < 1 || store.state.settings?.snapStep === 0.5) ? 0.5 : 1;
      snappedSlot = Math.max(
        0,
        Math.min(maxSlot, Math.round(rawSlot / step) * step)
      );
    }

    return {
      row: bestRail.row,
      railId: bestRail.id,
      slot: snappedSlot,
      rail: bestRail,
      layout: bestRail.layout
    };
  }

  worldToCustomRailCoords(wx, wy, modules = 12) {
    const layout = getEnclosureLayout(store.state.project.enclosure);
    const maxW = layout.plateW / PX_PER_MM;
    const maxH = layout.plateH / PX_PER_MM;
    const railWMm = Math.max(2, modules) * MODULE_MM;
    const rawX = (wx - layout.plateX) / PX_PER_MM - railWMm / 2;
    const rawY = (wy - layout.plateY) / PX_PER_MM - DEVICE_H_MM / 2;
    const xMm = Math.max(0, Math.min(Math.max(0, maxW - railWMm), Math.round(rawX / 5) * 5));
    const yMm = Math.max(0, Math.min(Math.max(0, maxH - DEVICE_H_MM), Math.round(rawY / 5) * 5));
    return { xMm, yMm, railWMm, layout };
  }

  worldToDuctCoords(wx, wy, orientation = 'h', widthMm = 40, lengthMm = 300) {
    const layout = getEnclosureLayout(store.state.project.enclosure);
    const maxW = layout.plateW / PX_PER_MM;
    const maxH = layout.plateH / PX_PER_MM;
    const isVert = orientation === 'v';
    const clampedLen = Math.max(40, Math.min(Math.round((isVert ? maxH : maxW) / 5) * 5, Math.round(lengthMm / 5) * 5));
    const wMm = isVert ? widthMm : clampedLen;
    const hMm = isVert ? clampedLen : widthMm;
    const rawX = (wx - layout.plateX) / PX_PER_MM - wMm / 2;
    const rawY = (wy - layout.plateY) / PX_PER_MM - hMm / 2;
    const xMm = Math.max(0, Math.min(Math.max(0, maxW - wMm), Math.round(rawX / 5) * 5));
    const yMm = Math.max(0, Math.min(Math.max(0, maxH - hMm), Math.round(rawY / 5) * 5));
    return { xMm, yMm, wMm, hMm, lengthMm: clampedLen, layout };
  }

  worldToCabinetZoneSlot(wx, wy, widthModules = 4) {
    const layout = getEnclosureLayout(store.state.project.enclosure);
    const mountZone = wy <= layout.height * 0.5 ? 'top' : 'bottom';
    const rawSlot = (wx - layout.railX) / MODULE_PX - widthModules / 2;
    const snappedSlot = Math.max(
      0,
      Math.min(layout.modulesPerRow - widthModules, Math.round(rawSlot * 2) / 2)
    );
    return { mountZone, slot: snappedSlot, layout };
  }

  worldToPlateCoords(wx, wy, widthMm = 80, heightMm = 120) {
    const layout = getEnclosureLayout(store.state.project.enclosure);
    const maxW = layout.plateW / PX_PER_MM;
    const maxH = layout.plateH / PX_PER_MM;
    const rawX = (wx - layout.plateX) / PX_PER_MM - widthMm / 2;
    const rawY = (wy - layout.plateY) / PX_PER_MM - heightMm / 2;
    const xMm = Math.max(0, Math.min(maxW - widthMm, Math.round(rawX / 5) * 5));
    const yMm = Math.max(0, Math.min(maxH - heightMm, Math.round(rawY / 5) * 5));
    return { xMm, yMm, layout };
  }

  fitToView() {
    const rect = this.container.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const layout = getEnclosureLayout(store.state.project.enclosure);
    const totalW = layout.width + 60;
    const totalH = layout.height + 60;
    const zoom = Math.max(0.25, Math.min(1.6, Math.min(rect.width / totalW, rect.height / totalH) * 0.92));
    const panX = (rect.width - layout.width * zoom) / 2;
    const panY = Math.max(18, (rect.height - layout.height * zoom) / 2);
    store.setUI({ zoom, panX, panY });
  }

  getFullSvgMarkup() {
    const { project, ui } = store.state;
    const layout = getEnclosureLayout(project.enclosure);
    const routed = routeAllWires(project);
    const devicesMarkup = project.devices.map(d =>
      renderDeviceSVG(project, d, false, { ...ui, layers: { ...ui.layers, terminals: false } })
    ).join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="-24 -24 ${layout.width + 48} ${layout.height + 48}" width="${layout.width + 48}" height="${layout.height + 48}" style="font-family: Inter, Segoe UI, Arial, sans-serif; background: ${ui.theme === 'dark' ? '#0f141b' : '#f1f5f9'};">
  ${renderSvgDefs(ui.theme)}
  ${renderEnclosureSVG(project, ui)}
  ${devicesMarkup}
  ${renderBusbarsSVG(project, ui)}
  ${renderWiresSVG(project, routed, ui)}
  ${renderPlastronSVG(project, ui)}
  ${renderAnnotationsSVG(project, ui)}
</svg>`;
  }

  render() {
    const { project, ui } = store.state;
    const routed = routeAllWires(project);
    const selSet = new Set(ui.selectedDeviceIds);

    const devicesMarkup = project.devices.map(d =>
      renderDeviceSVG(project, d, selSet.has(d.id), ui)
    ).join('\n');

    const wiresMarkup = renderWiresSVG(project, routed, ui);
    const terminalsMarkup = renderTerminalPinsOverlaySVG(project, ui);
    const busbarsMarkup = renderBusbarsSVG(project, ui);
    const plastronMarkup = renderPlastronSVG(project, ui);
    const notesMarkup = renderAnnotationsSVG(project, ui);
    const wiresPointerAttr = (ui.tool === 'wire' || ui.pendingWireStart) ? ' pointer-events="none"' : '';

    let previewMarkup = '';
    if (ui.pendingWireStart) {
      const startDev = project.devices.find(d => d.id === ui.pendingWireStart.deviceId);
      const startPos = startDev ? getTerminalPos(project, startDev, ui.pendingWireStart.terminalId) : null;
      if (startPos) {
        const midY = startPos.y + startPos.dir * 22;
        const previewD = `M ${startPos.x} ${startPos.y} L ${startPos.x} ${midY} L ${this.lastCursorWorld.x} ${midY} L ${this.lastCursorWorld.x} ${this.lastCursorWorld.y}`;
        previewMarkup = `<path id="wire-preview" d="${previewD}" stroke="#f59e0b" stroke-width="2.5" stroke-dasharray="6 4" fill="none" pointer-events="none"/>`;
      }
    }

    this.svg.innerHTML = `
      ${renderSvgDefs(ui.theme)}
      <g id="cad-viewport" transform="translate(${ui.panX.toFixed(2)}, ${ui.panY.toFixed(2)}) scale(${ui.zoom.toFixed(4)})">
        ${renderEnclosureSVG(project, ui)}
        <g id="devices-layer">${devicesMarkup}</g>
        <g id="busbars-layer">${busbarsMarkup}</g>
        <g id="wires-layer"${wiresPointerAttr}>${wiresMarkup}</g>
        <g id="terminals-layer">${terminalsMarkup}</g>
        ${plastronMarkup}
        <g id="annotations-layer">${notesMarkup}</g>
        <g id="ghost-layer"></g>
        ${previewMarkup}
      </g>
    `;
  }

  _showGhost(row, slot, widthModules, valid, isBusbar = false, side = 'top', mountZone = 'rail', plateRect = null, railId = null, heightMm = null) {
    const ghostLayer = this.svg.querySelector('#ghost-layer');
    if (!ghostLayer) return;
    if (plateRect) {
      if (plateRect.kind === 'rail') {
        const dinTopY = plateRect.y + DEVICE_H_PX / 2 - 35;
        ghostLayer.innerHTML = `
          <g pointer-events="none">
            <rect x="${plateRect.x}" y="${plateRect.y}" width="${plateRect.w}" height="${plateRect.h}" rx="4"
              fill="${valid ? 'rgba(16,185,129,0.16)' : 'rgba(239,68,68,0.2)'}"
              stroke="${valid ? '#10b981' : '#ef4444'}" stroke-width="2" stroke-dasharray="6 3"/>
            <rect x="${plateRect.x - 14}" y="${dinTopY}" width="${plateRect.w + 28}" height="70" rx="2"
              fill="rgba(59,130,246,0.22)" stroke="#3b82f6" stroke-width="1.5"/>
            <text x="${plateRect.x + plateRect.w / 2}" y="${plateRect.y + 18}" text-anchor="middle"
              font-size="11" font-weight="800" fill="#10b981">DIN-рейка ${plateRect.modules}M (${Math.round(plateRect.modules * MODULE_MM)} мм)</text>
          </g>
        `;
        return;
      }
      if (plateRect.kind === 'std_rail') {
        const items = (plateRect.ghosts || []).map(g => {
          const dinTopY = g.y + DEVICE_H_PX / 2 - 35;
          return `
            <rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="4"
              fill="rgba(16,185,129,0.16)" stroke="#10b981" stroke-width="2" stroke-dasharray="6 3"/>
            <rect x="${g.x - 12}" y="${dinTopY}" width="${g.w + 24}" height="70" rx="2"
              fill="rgba(59,130,246,0.22)" stroke="#3b82f6" stroke-width="1.5"/>
            <text x="${g.x + g.w / 2}" y="${g.y + 18}" text-anchor="middle"
              font-size="11" font-weight="800" fill="#10b981">${g.label || ''}</text>
          `;
        }).join('');
        ghostLayer.innerHTML = `<g pointer-events="none">${items}</g>`;
        return;
      }
      if (plateRect.kind === 'duct') {
        ghostLayer.innerHTML = `
          <g pointer-events="none">
            <rect x="${plateRect.x}" y="${plateRect.y}" width="${plateRect.w}" height="${plateRect.h}" rx="3"
              fill="rgba(59,130,246,0.24)" stroke="#3b82f6" stroke-width="2.2" stroke-dasharray="6 3"/>
            <text x="${plateRect.x + plateRect.w / 2}" y="${plateRect.y - 6}" text-anchor="middle"
              font-size="10.5" font-weight="800" fill="#60a5fa">${plateRect.label || ''}</text>
          </g>
        `;
        return;
      }
      ghostLayer.innerHTML = `
        <rect x="${plateRect.x}" y="${plateRect.y}" width="${plateRect.w}" height="${plateRect.h}" rx="4"
          fill="${valid ? 'rgba(16,185,129,0.22)' : 'rgba(239,68,68,0.25)'}"
          stroke="${valid ? '#10b981' : '#ef4444'}" stroke-width="2.5" stroke-dasharray="6 3"
          pointer-events="none"/>
      `;
      return;
    }
    if ((row === null || row === undefined) && !railId) {
      ghostLayer.innerHTML = '';
      return;
    }
    const layout = getEnclosureLayout(store.state.project.enclosure);
    let x;
    let y;
    let h;
    const w = widthModules * MODULE_PX;
    if (mountZone === 'top' || mountZone === 'bottom') {
      x = layout.railX + slot * MODULE_PX;
      y = mountZone === 'top' ? layout.topBarY : layout.botBarY;
      h = CAB_BUS_H_PX;
    } else {
      const rail = getRailGeom(store.state.project, row, railId);
      if (!rail) {
        ghostLayer.innerHTML = '';
        return;
      }
      x = rail.x + slot * MODULE_PX;
      const ry = rail.y;
      h = isBusbar ? 18 : (heightMm ? Number(heightMm) * PX_PER_MM : DEVICE_H_PX);
      y = isBusbar ? (side === 'bottom' ? ry + DEVICE_H_PX + 4 : ry - 22) : (ry + (DEVICE_H_PX - h) / 2);
    }
    ghostLayer.innerHTML = `
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4"
        fill="${valid ? 'rgba(16,185,129,0.22)' : 'rgba(239,68,68,0.25)'}"
        stroke="${valid ? '#10b981' : '#ef4444'}" stroke-width="2.5" stroke-dasharray="6 3"
        pointer-events="none"/>
    `;
  }

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        this.spacePressed = true;
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.spacePressed = false;
    });

    // Wheel zoom around cursor
    this.svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.svg.getBoundingClientRect();
      const { zoom, panX, panY } = store.state.ui;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = Math.max(0.25, Math.min(3.5, zoom * factor));
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const nextPanX = mx - (mx - panX) * (nextZoom / zoom);
      const nextPanY = my - (my - panY) * (nextZoom / zoom);
      store.setUI({ zoom: nextZoom, panX: nextPanX, panY: nextPanY });
    }, { passive: false });

    // Pointer down
    this.svg.addEventListener('pointerdown', (e) => {
      const ui = store.state.ui;
      const world = this.screenToWorld(e.clientX, e.clientY);
      this.lastCursorWorld = world;

      // Pan via middle mouse or Space
      if (e.button === 1 || (e.button === 0 && this.spacePressed)) {
        this.dragState = {
          type: 'pan',
          startClientX: e.clientX,
          startClientY: e.clientY,
          origPanX: ui.panX,
          origPanY: ui.panY
        };
        return;
      }

      if (e.button !== 0) return;

      // 1. Check terminal click
      const termEl = e.target.closest('.terminal-pin');
      if (termEl) {
        const deviceId = termEl.dataset.deviceId;
        const terminalId = termEl.dataset.terminalId;
        const poleType = termEl.dataset.poleType;
        const dev = store.state.project.devices.find(d => d.id === deviceId);
        const term = dev?.terminals?.find(t => t.id === terminalId);
        const maxWires = getTerminalMaxWires(dev, term);
        const used = getTerminalWireCount(store.state.project, deviceId, terminalId);

        if (!ui.pendingWireStart) {
          if (maxWires && used >= maxWires) {
            store.setStatusNotice(`Клемма ${dev?.designation || ''}:${term?.label || terminalId} уже заполнена (${used}/${maxWires} пров.)`, 'warn');
            return;
          }
          if (store.state.settings?.autoInferNet !== false) {
            const autoNet = inferNetFromPole(poleType, ui.wireDefaults.net);
            store.setWireDefault({ net: autoNet });
          }
          store.setUI({ pendingWireStart: { deviceId, terminalId } });
        } else {
          if (ui.pendingWireStart.deviceId === deviceId && ui.pendingWireStart.terminalId === terminalId) {
            store.setUI({ pendingWireStart: null });
          } else if (maxWires && used >= maxWires) {
            store.setStatusNotice(`Клемма ${dev?.designation || ''}:${term?.label || terminalId} уже заполнена (${used}/${maxWires} пров.)`, 'warn');
          } else {
            const created = store.addWire(ui.pendingWireStart.deviceId, ui.pendingWireStart.terminalId, deviceId, terminalId);
            if (created) {
              store.setUI({ pendingWireStart: null });
            }
          }
        }
        return;
      }

      // 1.5 Resize handles on selected cable duct or custom DIN rail
      if (ui.tool === 'select') {
        const ductHandle = e.target.closest('.duct-resize-handle');
        if (ductHandle) {
          const ductId = ductHandle.dataset.ductId;
          const duct = (store.state.project.cableDucts || []).find(d => d.id === ductId);
          if (duct) {
            this.dragState = {
              type: 'resize_duct',
              ductId,
              handle: ductHandle.dataset.handle,
              duct,
              startWorld: world,
              origXMm: Number(duct.xMm) || 0,
              origYMm: Number(duct.yMm) || 0,
              origLenMm: Number(duct.lengthMm) || 300,
              moved: false
            };
          }
          return;
        }
        const railHandle = e.target.closest('.rail-resize-handle');
        if (railHandle) {
          const railId = railHandle.dataset.railId;
          const rail = (store.state.project.dinRails || []).find(r => r.id === railId);
          if (rail) {
            this.dragState = {
              type: 'resize_rail',
              railId,
              rail,
              startWorld: world,
              origModules: Number(rail.modules) || 12,
              moved: false
            };
          }
          return;
        }
      }

      // 2. Check annotation click
      const noteEl = e.target.closest('.annotation-group');
      if (noteEl && ui.tool === 'select') {
        const id = noteEl.dataset.annotationId;
        store.selectAnnotation(id);
        const note = (store.state.project.annotations || []).find(a => a.id === id);
        if (note) {
          this.dragState = {
            type: 'annotation',
            id,
            startWorld: world,
            origX: note.x,
            origY: note.y,
            moved: false
          };
        }
        return;
      }

      // 3. Tool: Note
      if (ui.tool === 'note') {
        const text = prompt('Текст заметки / маркировки зоны:', 'Вводная группа');
        if (text && text.trim()) {
          store.addAnnotation(world.x, world.y, text.trim());
        }
        store.setUI({ tool: 'select' });
        return;
      }

      // 3.5 Placement tools for ЩМП: DIN rail & perforated cable duct
      if (ui.tool === 'place_rail') {
        const mods = Number(ui.railDefaults?.modules) || 12;
        const pos = this.worldToCustomRailCoords(world.x, world.y, mods);
        store.addCustomRail({ xMm: pos.xMm, yMm: pos.yMm, modules: mods });
        this._showGhost(null);
        store.setUI({ tool: 'select' });
        return;
      }

      if (ui.tool === 'place_duct') {
        const quickLen = Number(document.getElementById('quick-duct-len')?.value);
        const defaultLengthMm = (!Number.isNaN(quickLen) && quickLen >= 40)
          ? Math.min(1200, quickLen)
          : (Number(ui.ductDefaults?.lengthMm) || 350);
        this.dragState = {
          type: 'draw_duct',
          startWorld: world,
          catalogId: ui.ductDefaults?.catalogId || 'duct-40x40',
          orientation: ui.ductDefaults?.orientation || 'h',
          defaultLengthMm,
          dragged: false
        };
        return;
      }

      // 3.6 Check comb busbar click
      const busbarEl = e.target.closest('.busbar-group');
      if (busbarEl && ui.tool === 'select') {
        const busbarId = busbarEl.dataset.busbarId;
        store.selectBusbar(busbarId);
        const busbar = (store.state.project.busbars || []).find(b => b.id === busbarId);
        if (busbar) {
          this.dragState = {
            type: 'busbar',
            busbarId,
            busbar,
            startClientX: e.clientX,
            startClientY: e.clientY,
            moved: false,
            targetRow: busbar.row,
            targetSlot: busbar.startSlot
          };
        }
        return;
      }

      // 4. Check device click
      const devEl = e.target.closest('.device-group');
      if (devEl) {
        const deviceId = devEl.dataset.deviceId;

        if (ui.tool === 'busbar') {
          if (!ui.pendingBusbarStart) {
            store.selectDevice(deviceId);
            store.setUI({ pendingBusbarStart: { deviceId } });
          } else {
            store.addBusbarBridge(ui.pendingBusbarStart.deviceId, deviceId);
            store.setUI({ pendingBusbarStart: null, tool: 'select' });
          }
          return;
        }

        store.selectDevice(deviceId, e.shiftKey);
        if (ui.tool === 'select') {
          const dev = store.state.project.devices.find(d => d.id === deviceId);
          if (dev) {
            this.dragState = {
              type: 'device',
              deviceId,
              device: dev,
              startClientX: e.clientX,
              startClientY: e.clientY,
              moved: false,
              targetRow: dev.row,
              targetSlot: dev.slot,
              valid: true
            };
          }
        }
        return;
      }

      // 5. Check wire click
      const wireEl = e.target.closest('.wire-group');
      if (wireEl) {
        store.selectWire(wireEl.dataset.wireId);
        return;
      }

      // 5.5 Check custom DIN rail click
      const railEl = e.target.closest('.custom-rail-group');
      if (railEl && ui.tool === 'select') {
        const railId = railEl.dataset.railId;
        store.selectRail(railId);
        const rail = (store.state.project.dinRails || []).find(r => r.id === railId);
        if (rail) {
          this.dragState = {
            type: 'custom_rail',
            railId,
            rail,
            startWorld: world,
            origXMm: Number(rail.xMm) || 0,
            origYMm: Number(rail.yMm) || 0,
            moved: false
          };
        }
        return;
      }

      // 5.6 Check cable duct click
      const ductEl = e.target.closest('.cable-duct-group');
      if (ductEl && ui.tool === 'select') {
        const ductId = ductEl.dataset.ductId;
        store.selectDuct(ductId);
        const duct = (store.state.project.cableDucts || []).find(d => d.id === ductId);
        if (duct) {
          this.dragState = {
            type: 'cable_duct',
            ductId,
            duct,
            startWorld: world,
            origXMm: Number(duct.xMm) || 0,
            origYMm: Number(duct.yMm) || 0,
            moved: false
          };
        }
        return;
      }

      // 5.7 Check standard DIN rail click (shift vertically)
      const stdRailEl = e.target.closest('.std-rail-group');
      if (stdRailEl && ui.tool === 'select') {
        const row = Number(stdRailEl.dataset.stdRow);
        store.selectStdRail(row);
        this.dragState = {
          type: 'std_rail',
          row,
          startWorld: world,
          moved: false,
          targetDeltaMm: 0
        };
        return;
      }

      // 6. Background click -> clear selection or cancel wire, and allow background pan
      if (ui.pendingWireStart) {
        store.setUI({ pendingWireStart: null });
        return;
      }
      store.clearSelection();
      this.dragState = {
        type: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origPanX: ui.panX,
        origPanY: ui.panY
      };
    });

    // Pointer move
    window.addEventListener('pointermove', (e) => {
      const world = this.screenToWorld(e.clientX, e.clientY);
      this.lastCursorWorld = world;

      // Update live wire preview without full re-render
      if (store.state.ui.pendingWireStart) {
        const preview = this.svg.querySelector('#wire-preview');
        if (preview) {
          const dev = store.state.project.devices.find(d => d.id === store.state.ui.pendingWireStart.deviceId);
          const startPos = dev ? getTerminalPos(store.state.project, dev, store.state.ui.pendingWireStart.terminalId) : null;
          if (startPos) {
            const midY = startPos.y + startPos.dir * 22;
            preview.setAttribute('d', `M ${startPos.x} ${startPos.y} L ${startPos.x} ${midY} L ${world.x} ${midY} L ${world.x} ${world.y}`);
          }
        }
      }

      if (!this.dragState) {
        const ui = store.state.ui;
        if (ui.tool === 'place_rail') {
          const mods = Number(ui.railDefaults?.modules) || 12;
          const pos = this.worldToCustomRailCoords(world.x, world.y, mods);
          this._showGhost(0, 0, 1, true, false, 'top', 'rail', {
            kind: 'rail',
            x: pos.layout.plateX + pos.xMm * PX_PER_MM,
            y: pos.layout.plateY + pos.yMm * PX_PER_MM,
            w: mods * MODULE_PX,
            h: DEVICE_H_PX,
            modules: mods
          });
        } else if (ui.tool === 'place_duct') {
          const cid = ui.ductDefaults?.catalogId || 'duct-40x40';
          const cat = DUCT_CATALOG.find(c => c.id === cid) || DUCT_CATALOG[2];
          const orient = ui.ductDefaults?.orientation || 'h';
          const len = Number(ui.ductDefaults?.lengthMm) || 350;
          const pos = this.worldToDuctCoords(world.x, world.y, orient, cat.widthMm, len);
          this._showGhost(0, 0, 1, true, false, 'top', 'duct', {
            kind: 'duct',
            x: pos.layout.plateX + pos.xMm * PX_PER_MM,
            y: pos.layout.plateY + pos.yMm * PX_PER_MM,
            w: pos.wMm * PX_PER_MM,
            h: pos.hMm * PX_PER_MM,
            label: `${cat.widthMm}×${cat.depthMm} • ${pos.lengthMm}мм`
          });
        }
        return;
      }

      if (this.dragState.type === 'pan') {
        const dx = e.clientX - this.dragState.startClientX;
        const dy = e.clientY - this.dragState.startClientY;
        const vp = this.svg.querySelector('#cad-viewport');
        const nextPanX = this.dragState.origPanX + dx;
        const nextPanY = this.dragState.origPanY + dy;
        store.state.ui.panX = nextPanX;
        store.state.ui.panY = nextPanY;
        if (vp) {
          vp.setAttribute('transform', `translate(${nextPanX.toFixed(2)}, ${nextPanY.toFixed(2)}) scale(${store.state.ui.zoom.toFixed(4)})`);
        }
      } else if (this.dragState.type === 'device') {
        const dist = Math.hypot(e.clientX - this.dragState.startClientX, e.clientY - this.dragState.startClientY);
        if (dist > 5) this.dragState.moved = true;
        if (this.dragState.moved) {
          const dev = this.dragState.device;
          if (dev.mountZone === 'plate') {
            const wMm = Number(dev.widthMm) || 80;
            const hMm = Number(dev.heightMm) || 120;
            const pHit = this.worldToPlateCoords(world.x, world.y, wMm, hMm);
            const valid = store.canPlacePlateDevice(pHit.xMm, pHit.yMm, wMm, hMm, this.dragState.deviceId);
            this.dragState.targetZone = 'plate';
            this.dragState.targetXMm = pHit.xMm;
            this.dragState.targetYMm = pHit.yMm;
            this.dragState.valid = valid;
            this._showGhost(0, 0, 1, valid, false, 'top', 'plate', {
              x: pHit.layout.plateX + pHit.xMm * PX_PER_MM,
              y: pHit.layout.plateY + pHit.yMm * PX_PER_MM,
              w: wMm * PX_PER_MM,
              h: hMm * PX_PER_MM
            });
          } else if (dev.mountZone === 'top' || dev.mountZone === 'bottom') {
            const zHit = this.worldToCabinetZoneSlot(world.x, world.y, dev.modules);
            const valid = store.canPlaceDevice(0, zHit.slot, dev.modules, this.dragState.deviceId, store.state.project, zHit.mountZone);
            this.dragState.targetZone = zHit.mountZone;
            this.dragState.targetSlot = zHit.slot;
            this.dragState.valid = valid;
            this._showGhost(0, zHit.slot, dev.modules, valid, false, 'top', zHit.mountZone);
          } else {
            const isFine = Boolean(dev.widthMm);
            const hit = this.worldToRailSlot(world.x, world.y, dev.modules, isFine, this.dragState.deviceId);
            if (hit) {
              const valid = store.canPlaceDevice(hit.row, hit.slot, dev.modules, this.dragState.deviceId, store.state.project, 'rail', hit.railId);
              this.dragState.targetRow = hit.row;
              this.dragState.targetRailId = hit.railId;
              this.dragState.targetSlot = hit.slot;
              this.dragState.valid = valid;
              this._showGhost(hit.row, hit.slot, dev.modules, valid, false, 'top', 'rail', null, hit.railId, dev.heightMm || null);
            } else {
              this.dragState.valid = false;
              this._showGhost(null);
            }
          }
        }
      } else if (this.dragState.type === 'busbar') {
        const dist = Math.hypot(e.clientX - this.dragState.startClientX, e.clientY - this.dragState.startClientY);
        if (dist > 5) this.dragState.moved = true;
        if (this.dragState.moved) {
          const hit = this.worldToRailSlot(world.x, world.y, this.dragState.busbar.modules);
          if (hit) {
            this.dragState.targetRow = hit.row;
            this.dragState.targetRailId = hit.railId;
            this.dragState.targetSlot = hit.slot;
            this._showGhost(hit.row, hit.slot, this.dragState.busbar.modules, true, true, this.dragState.busbar.side, 'rail', null, hit.railId);
          } else {
            this._showGhost(null);
          }
        }
      } else if (this.dragState.type === 'custom_rail') {
        const dxMm = (world.x - this.dragState.startWorld.x) / PX_PER_MM;
        const dyMm = (world.y - this.dragState.startWorld.y) / PX_PER_MM;
        if (Math.hypot(dxMm, dyMm) > 2) this.dragState.moved = true;
        if (this.dragState.moved) {
          const mods = Number(this.dragState.rail.modules) || 12;
          const layout = getEnclosureLayout(store.state.project.enclosure);
          const maxW = layout.plateW / PX_PER_MM;
          const maxH = layout.plateH / PX_PER_MM;
          const nx = Math.max(0, Math.min(Math.max(0, maxW - mods * MODULE_MM), Math.round((this.dragState.origXMm + dxMm) / 5) * 5));
          const ny = Math.max(0, Math.min(Math.max(0, maxH - DEVICE_H_MM), Math.round((this.dragState.origYMm + dyMm) / 5) * 5));
          this.dragState.targetXMm = nx;
          this.dragState.targetYMm = ny;
          this._showGhost(0, 0, 1, true, false, 'top', 'rail', {
            kind: 'rail',
            x: layout.plateX + nx * PX_PER_MM,
            y: layout.plateY + ny * PX_PER_MM,
            w: mods * MODULE_PX,
            h: DEVICE_H_PX,
            modules: mods
          });
        }
      } else if (this.dragState.type === 'std_rail') {
        const rawDyMm = (world.y - this.dragState.startWorld.y) / PX_PER_MM;
        if (Math.abs(rawDyMm) > 2) this.dragState.moved = true;
        if (this.dragState.moved) {
          const dyMm = Math.round(rawDyMm / 5) * 5;
          this.dragState.targetDeltaMm = dyMm;
          const enc = store.state.project.enclosure;
          const layout = getEnclosureLayout(enc);
          const row = this.dragState.row;
          const minGapPx = DEVICE_H_PX + 20;
          const minY = row === 0 ? 110 : layout.railY(row - 1) + minGapPx;
          const curY = layout.railY(row);
          const targetY = Math.max(minY, curY + dyMm * PX_PER_MM);
          const newOffMm = Math.round((targetY - (layout.topMarginPx + row * layout.railPitchPx)) / PX_PER_MM / 5) * 5;
          const previewOffsets = Array.from({ length: layout.rows }, (_, i) => Number(enc.railOffsetsMm?.[i]) || 0);
          previewOffsets[row] = newOffMm;
          for (let k = row + 1; k < layout.rows; k++) {
            const prevY = layout.topMarginPx + (k - 1) * layout.railPitchPx + previewOffsets[k - 1] * PX_PER_MM;
            const curKY = layout.topMarginPx + k * layout.railPitchPx + previewOffsets[k] * PX_PER_MM;
            if (curKY < prevY + minGapPx) {
              const reqY = prevY + minGapPx;
              previewOffsets[k] = Math.ceil((reqY - (layout.topMarginPx + k * layout.railPitchPx)) / PX_PER_MM / 5) * 5;
            }
          }
          const ghosts = [];
          for (let k = row; k < layout.rows; k++) {
            const gy = layout.topMarginPx + k * layout.railPitchPx + previewOffsets[k] * PX_PER_MM;
            if (k === row || Math.abs(gy - layout.railY(k)) > 0.5) {
              const shiftTxt = previewOffsets[k] ? ` (${previewOffsets[k] > 0 ? '+' : ''}${previewOffsets[k]} мм)` : '';
              ghosts.push({
                x: layout.railX,
                y: gy,
                w: layout.railWidthPx,
                h: DEVICE_H_PX,
                label: `R${k + 1}${shiftTxt}`
              });
            }
          }
          this._showGhost(0, 0, 1, true, false, 'top', 'rail', {
            kind: 'std_rail',
            ghosts
          });
        }
      } else if (this.dragState.type === 'cable_duct') {
        const dxMm = (world.x - this.dragState.startWorld.x) / PX_PER_MM;
        const dyMm = (world.y - this.dragState.startWorld.y) / PX_PER_MM;
        if (Math.hypot(dxMm, dyMm) > 2) this.dragState.moved = true;
        if (this.dragState.moved) {
          const d = this.dragState.duct;
          const layout = getEnclosureLayout(store.state.project.enclosure);
          const maxW = layout.plateW / PX_PER_MM;
          const maxH = layout.plateH / PX_PER_MM;
          const isVert = d.orientation === 'v';
          const wMm = isVert ? (Number(d.widthMm) || 40) : (Number(d.lengthMm) || 300);
          const hMm = isVert ? (Number(d.lengthMm) || 300) : (Number(d.widthMm) || 40);
          const nx = Math.max(0, Math.min(Math.max(0, maxW - wMm), Math.round((this.dragState.origXMm + dxMm) / 5) * 5));
          const ny = Math.max(0, Math.min(Math.max(0, maxH - hMm), Math.round((this.dragState.origYMm + dyMm) / 5) * 5));
          this.dragState.targetXMm = nx;
          this.dragState.targetYMm = ny;
          this._showGhost(0, 0, 1, true, false, 'top', 'duct', {
            kind: 'duct',
            x: layout.plateX + nx * PX_PER_MM,
            y: layout.plateY + ny * PX_PER_MM,
            w: wMm * PX_PER_MM,
            h: hMm * PX_PER_MM,
            label: `${d.mark || 'КК'} • ${d.lengthMm}мм`
          });
        }
      } else if (this.dragState.type === 'resize_duct') {
        const d = this.dragState.duct;
        const isVert = d.orientation === 'v';
        const deltaMm = Math.round(((isVert ? (world.y - this.dragState.startWorld.y) : (world.x - this.dragState.startWorld.x)) / PX_PER_MM) / 5) * 5;
        if (Math.abs(deltaMm) >= 5) this.dragState.moved = true;
        const layout = getEnclosureLayout(store.state.project.enclosure);
        const maxAxis = Math.round((isVert ? layout.plateH : layout.plateW) / PX_PER_MM);
        let nx = this.dragState.origXMm;
        let ny = this.dragState.origYMm;
        let nLen = this.dragState.origLenMm;
        if (this.dragState.handle === 'end') {
          const originAxis = isVert ? ny : nx;
          nLen = Math.max(40, Math.min(maxAxis - originAxis, this.dragState.origLenMm + deltaMm));
        } else {
          const origEnd = (isVert ? this.dragState.origYMm : this.dragState.origXMm) + this.dragState.origLenMm;
          const nextStart = Math.max(0, Math.min(origEnd - 40, (isVert ? this.dragState.origYMm : this.dragState.origXMm) + deltaMm));
          nLen = origEnd - nextStart;
          if (isVert) ny = nextStart;
          else nx = nextStart;
        }
        this.dragState.targetXMm = nx;
        this.dragState.targetYMm = ny;
        this.dragState.targetLenMm = nLen;
        const wMm = isVert ? (Number(d.widthMm) || 40) : nLen;
        const hMm = isVert ? nLen : (Number(d.widthMm) || 40);
        this._showGhost(0, 0, 1, true, false, 'top', 'duct', {
          kind: 'duct',
          x: layout.plateX + nx * PX_PER_MM,
          y: layout.plateY + ny * PX_PER_MM,
          w: wMm * PX_PER_MM,
          h: hMm * PX_PER_MM,
          label: `${d.mark || 'КК'} • ${nLen}мм`
        });
      } else if (this.dragState.type === 'resize_rail') {
        const dxPx = world.x - this.dragState.startWorld.x;
        const deltaMods = Math.round(dxPx / MODULE_PX);
        if (Math.abs(deltaMods) >= 1) this.dragState.moved = true;
        const devs = store.state.project.devices.filter(d => d.railId === this.dragState.railId);
        const minMods = Math.max(2, Math.ceil(devs.reduce((m, d) => Math.max(m, (Number(d.slot) || 0) + (Number(d.modules) || 0)), 0)));
        const layout = getEnclosureLayout(store.state.project.enclosure);
        const maxMods = Math.max(minMods, Math.floor((layout.plateW / PX_PER_MM - (Number(this.dragState.rail.xMm) || 0)) / MODULE_MM));
        const targetMods = Math.max(minMods, Math.min(36, Math.min(maxMods, this.dragState.origModules + deltaMods)));
        this.dragState.targetModules = targetMods;
        this._showGhost(0, 0, 1, true, false, 'top', 'rail', {
          kind: 'rail',
          x: layout.plateX + (Number(this.dragState.rail.xMm) || 0) * PX_PER_MM,
          y: layout.plateY + (Number(this.dragState.rail.yMm) || 0) * PX_PER_MM,
          w: targetMods * MODULE_PX,
          h: DEVICE_H_PX,
          modules: targetMods
        });
      } else if (this.dragState.type === 'draw_duct') {
        const dx = world.x - this.dragState.startWorld.x;
        const dy = world.y - this.dragState.startWorld.y;
        const cat = DUCT_CATALOG.find(c => c.id === this.dragState.catalogId) || DUCT_CATALOG[2];
        const layout = getEnclosureLayout(store.state.project.enclosure);
        if (Math.hypot(dx, dy) > 20) {
          this.dragState.dragged = true;
          const orient = Math.abs(dy) > Math.abs(dx) ? 'v' : 'h';
          const plateWMm = layout.plateW / PX_PER_MM;
          const plateHMm = layout.plateH / PX_PER_MM;
          let xMm;
          let yMm;
          let lenMm;
          if (orient === 'h') {
            const x1 = (Math.min(this.dragState.startWorld.x, world.x) - layout.plateX) / PX_PER_MM;
            const x2 = (Math.max(this.dragState.startWorld.x, world.x) - layout.plateX) / PX_PER_MM;
            xMm = Math.max(0, Math.round(x1 / 5) * 5);
            lenMm = Math.max(40, Math.min(plateWMm - xMm, Math.round((x2 - x1) / 5) * 5));
            yMm = Math.max(0, Math.min(plateHMm - cat.widthMm, Math.round(((this.dragState.startWorld.y - layout.plateY) / PX_PER_MM - cat.widthMm / 2) / 5) * 5));
          } else {
            const y1 = (Math.min(this.dragState.startWorld.y, world.y) - layout.plateY) / PX_PER_MM;
            const y2 = (Math.max(this.dragState.startWorld.y, world.y) - layout.plateY) / PX_PER_MM;
            yMm = Math.max(0, Math.round(y1 / 5) * 5);
            lenMm = Math.max(40, Math.min(plateHMm - yMm, Math.round((y2 - y1) / 5) * 5));
            xMm = Math.max(0, Math.min(plateWMm - cat.widthMm, Math.round(((this.dragState.startWorld.x - layout.plateX) / PX_PER_MM - cat.widthMm / 2) / 5) * 5));
          }
          this.dragState.targetOrient = orient;
          this.dragState.targetXMm = xMm;
          this.dragState.targetYMm = yMm;
          this.dragState.targetLenMm = lenMm;
          const wMm = orient === 'v' ? cat.widthMm : lenMm;
          const hMm = orient === 'v' ? lenMm : cat.widthMm;
          this._showGhost(0, 0, 1, true, false, 'top', 'duct', {
            kind: 'duct',
            x: layout.plateX + xMm * PX_PER_MM,
            y: layout.plateY + yMm * PX_PER_MM,
            w: wMm * PX_PER_MM,
            h: hMm * PX_PER_MM,
            label: `${cat.widthMm}×${cat.depthMm} • ${lenMm}мм`
          });
        }
      } else if (this.dragState.type === 'annotation') {
        const dx = world.x - this.dragState.startWorld.x;
        const dy = world.y - this.dragState.startWorld.y;
        if (Math.hypot(dx, dy) > 3) {
          this.dragState.moved = true;
          const note = (store.state.project.annotations || []).find(a => a.id === this.dragState.id);
          if (note) {
            note.x = Math.round(this.dragState.origX + dx);
            note.y = Math.round(this.dragState.origY + dy);
            this.render();
          }
        }
      }
    });

    // Pointer up
    window.addEventListener('pointerup', () => {
      if (!this.dragState) return;
      const ds = this.dragState;
      this.dragState = null;

      if (ds.type === 'device') {
        this._showGhost(null);
        if (ds.moved && ds.valid) {
          if (ds.targetZone === 'plate') {
            store.movePlateDevice(ds.deviceId, ds.targetXMm, ds.targetYMm);
          } else if (ds.targetZone === 'top' || ds.targetZone === 'bottom') {
            store.moveCabinetBus(ds.deviceId, ds.targetZone, ds.targetSlot);
          } else {
            store.moveDevice(ds.deviceId, ds.targetRow, ds.targetSlot, ds.targetRailId || null);
          }
        }
      } else if (ds.type === 'busbar') {
        this._showGhost(null);
        if (ds.moved) {
          store.moveBusbar(ds.busbarId, ds.targetRow, ds.targetSlot, ds.targetRailId || null);
        }
      } else if (ds.type === 'custom_rail') {
        this._showGhost(null);
        if (ds.moved && ds.targetXMm !== undefined) {
          store.moveCustomRail(ds.railId, ds.targetXMm, ds.targetYMm);
        }
      } else if (ds.type === 'std_rail') {
        this._showGhost(null);
        if (ds.moved && ds.targetDeltaMm) {
          store.moveStdRail(ds.row, ds.targetDeltaMm, { cascade: true });
        }
      } else if (ds.type === 'cable_duct') {
        this._showGhost(null);
        if (ds.moved && ds.targetXMm !== undefined) {
          store.moveCableDuct(ds.ductId, ds.targetXMm, ds.targetYMm);
        }
      } else if (ds.type === 'resize_duct') {
        this._showGhost(null);
        if (ds.moved && ds.targetLenMm !== undefined) {
          store.updateCableDuct(ds.ductId, {
            xMm: ds.targetXMm,
            yMm: ds.targetYMm,
            lengthMm: ds.targetLenMm
          });
        }
      } else if (ds.type === 'resize_rail') {
        this._showGhost(null);
        if (ds.moved && ds.targetModules !== undefined) {
          store.updateCustomRail(ds.railId, { modules: ds.targetModules });
        }
      } else if (ds.type === 'draw_duct') {
        this._showGhost(null);
        if (ds.dragged && ds.targetLenMm !== undefined) {
          store.addCableDuct({
            catalogId: ds.catalogId,
            orientation: ds.targetOrient,
            xMm: ds.targetXMm,
            yMm: ds.targetYMm,
            lengthMm: ds.targetLenMm
          });
        } else {
          const cat = DUCT_CATALOG.find(c => c.id === ds.catalogId) || DUCT_CATALOG[2];
          const pos = this.worldToDuctCoords(ds.startWorld.x, ds.startWorld.y, ds.orientation, cat.widthMm, ds.defaultLengthMm);
          store.addCableDuct({
            catalogId: ds.catalogId,
            orientation: ds.orientation,
            xMm: pos.xMm,
            yMm: pos.yMm,
            lengthMm: pos.lengthMm
          });
        }
        store.setUI({ tool: 'select' });
      } else if (ds.type === 'pan') {
        store.emit();
      } else if (ds.type === 'annotation' && ds.moved) {
        store.state.dirty = true;
        store.emit();
      }
    });

    this.svg.addEventListener('pointerleave', () => {
      if (!this.dragState && ['place_rail', 'place_duct'].includes(store.state.ui.tool)) {
        this._showGhost(null);
      }
    });

    // Double click annotation to edit
    this.svg.addEventListener('dblclick', (e) => {
      const noteEl = e.target.closest('.annotation-group');
      if (noteEl) {
        const id = noteEl.dataset.annotationId;
        const note = (store.state.project.annotations || []).find(a => a.id === id);
        if (note) {
          const next = prompt('Редактировать заметку:', note.text);
          if (next !== null) {
            if (next.trim() === '') store.deleteAnnotation(id);
            else store.updateAnnotation(id, { text: next.trim() });
          }
        }
      }
    });

    // Drag & drop from catalog
    this.svg.addEventListener('dragover', (e) => {
      e.preventDefault();
      const catalogId = window.__draggingCatalogId;
      if (!catalogId) return;
      const item = store.getAllCatalogItems().find(c => c.id === catalogId);
      if (!item) return;
      const world = this.screenToWorld(e.clientX, e.clientY);
      if (item.isCustomRail) {
        const mods = Number(item.modules) || 12;
        const pos = this.worldToCustomRailCoords(world.x, world.y, mods);
        this._showGhost(0, 0, 1, true, false, 'top', 'rail', {
          kind: 'rail',
          x: pos.layout.plateX + pos.xMm * PX_PER_MM,
          y: pos.layout.plateY + pos.yMm * PX_PER_MM,
          w: mods * MODULE_PX,
          h: DEVICE_H_PX,
          modules: mods
        });
        return;
      }
      if (item.isCableDuct) {
        const orient = store.state.ui.ductDefaults?.orientation || 'h';
        const len = Number(item.defaultLengthMm) || 300;
        const pos = this.worldToDuctCoords(world.x, world.y, orient, item.widthMm || 40, len);
        this._showGhost(0, 0, 1, true, false, 'top', 'duct', {
          kind: 'duct',
          x: pos.layout.plateX + pos.xMm * PX_PER_MM,
          y: pos.layout.plateY + pos.yMm * PX_PER_MM,
          w: pos.wMm * PX_PER_MM,
          h: pos.hMm * PX_PER_MM,
          label: `${item.widthMm}×${item.depthMm} • ${pos.lengthMm}мм`
        });
        return;
      }
      if (item.isPlateDevice) {
        const wMm = Number(item.widthMm) || 80;
        const hMm = Number(item.heightMm) || 120;
        const pHit = this.worldToPlateCoords(world.x, world.y, wMm, hMm);
        const valid = store.canPlacePlateDevice(pHit.xMm, pHit.yMm, wMm, hMm);
        this._showGhost(0, 0, 1, valid, false, 'top', 'plate', {
          x: pHit.layout.plateX + pHit.xMm * PX_PER_MM,
          y: pHit.layout.plateY + pHit.yMm * PX_PER_MM,
          w: wMm * PX_PER_MM,
          h: hMm * PX_PER_MM
        });
        return;
      }
      if (item.isCabinetBus) {
        const zHit = this.worldToCabinetZoneSlot(world.x, world.y, item.modules);
        const valid = store.canPlaceDevice(0, zHit.slot, item.modules, null, store.state.project, zHit.mountZone);
        this._showGhost(0, zHit.slot, item.modules, valid, false, 'top', zHit.mountZone);
        return;
      }
      const isFine = Boolean(item.widthMm && !item.isPlateDevice && !item.isCableDuct);
      const hit = this.worldToRailSlot(world.x, world.y, item.modules, isFine);
      if (hit) {
        if (item.isBusbar) {
          const clampedLen = Math.min(item.modules, hit.rail.modules - hit.slot);
          this._showGhost(hit.row, hit.slot, clampedLen, true, true, store.state.ui.busbarDefaults?.side || 'top', 'rail', null, hit.railId);
        } else {
          const valid = store.canPlaceDevice(hit.row, hit.slot, item.modules, null, store.state.project, 'rail', hit.railId);
          this._showGhost(hit.row, hit.slot, item.modules, valid, false, 'top', 'rail', null, hit.railId, item.heightMm || null);
        }
      } else {
        this._showGhost(null);
      }
    });

    this.svg.addEventListener('dragleave', () => {
      this._showGhost(null);
    });

    this.svg.addEventListener('drop', (e) => {
      e.preventDefault();
      this._showGhost(null);
      const catalogId = e.dataTransfer?.getData('text/plain') || window.__draggingCatalogId;
      window.__draggingCatalogId = null;
      if (!catalogId) return;
      const item = store.getAllCatalogItems().find(c => c.id === catalogId);
      if (!item) return;
      const world = this.screenToWorld(e.clientX, e.clientY);
      if (item.isCustomRail) {
        if (store.state.project.enclosure.enclosureType !== 'shmp') {
          if (!confirm('Свободные DIN-рейки размещаются на монтажной панели ЩМП. Переключить корпус на ЩМП?')) return;
          store.setEnclosureType('shmp');
        }
        const mods = Number(item.modules) || 12;
        const pos = this.worldToCustomRailCoords(world.x, world.y, mods);
        store.addCustomRail({ xMm: pos.xMm, yMm: pos.yMm, modules: mods });
        return;
      }
      if (item.isCableDuct) {
        if (store.state.project.enclosure.enclosureType !== 'shmp') {
          if (!confirm('Перфорированные кабель-каналы устанавливаются в корпусе ЩМП. Переключить корпус на ЩМП?')) return;
          store.setEnclosureType('shmp');
        }
        const orient = store.state.ui.ductDefaults?.orientation || 'h';
        const len = Number(item.defaultLengthMm) || 300;
        const pos = this.worldToDuctCoords(world.x, world.y, orient, item.widthMm || 40, len);
        store.addCableDuct({ catalogId: item.ductCatalogId, orientation: orient, xMm: pos.xMm, yMm: pos.yMm, lengthMm: pos.lengthMm });
        return;
      }
      if (item.isPlateDevice) {
        const pHit = this.worldToPlateCoords(world.x, world.y, Number(item.widthMm) || 80, Number(item.heightMm) || 120);
        store.addDeviceFromCatalog(catalogId, null, null, 'plate', { xMm: pHit.xMm, yMm: pHit.yMm });
        return;
      }
      if (item.isCabinetBus) {
        const zHit = this.worldToCabinetZoneSlot(world.x, world.y, item.modules);
        store.addDeviceFromCatalog(catalogId, null, zHit.slot, zHit.mountZone);
        return;
      }
      const isFineDrop = Boolean(item.widthMm && !item.isPlateDevice && !item.isCableDuct);
      const hit = this.worldToRailSlot(world.x, world.y, item.modules, isFineDrop);
      if (item.isBusbar) {
        if (hit) store.addBusbarFromCatalog(catalogId, hit.row, hit.slot, hit.railId);
        else store.addBusbarFromCatalog(catalogId);
      } else {
        if (hit) store.addDeviceFromCatalog(catalogId, hit.row, hit.slot, null, null, hit.railId);
        else store.addDeviceFromCatalog(catalogId);
      }
    });
  }
}
