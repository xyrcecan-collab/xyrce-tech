import { CATALOG, DEFAULT_RATES, DEFAULT_VFD_IO, DUCT_CATALOG, buildVfdTerminals, makeCabinetBusTerminals } from './catalog.js';
import { DEVICE_H_MM, DEVICE_H_PX, MODULE_MM, PX_PER_MM, getAllRails, getEnclosureLayout, getRailGeom, getTerminalMaxWires, getTerminalWireCount, isBreakerDevice } from './router.js';
import { DEFAULT_SETTINGS } from './settings.js';
import { TEMPLATES } from './templates.js';

const STORAGE_PREFIX = 'xyrce_project_';
const CUSTOM_CAT_KEY = 'xyrce_custom_catalog';
const SETTINGS_KEY = 'xyrce_settings';

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function makeUid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

class AppStore {
  constructor() {
    this.listeners = new Set();
    this.historyPast = [];
    this.historyFuture = [];
    this._autoSaveTimer = null;
    this._noticeTimer = null;

    const initialProject = TEMPLATES[0].create();
    this.state = {
      project: initialProject,
      customCatalog: this._loadCustomCatalogLocal(),
      settings: this._loadSettingsLocal(),
      projectList: [],
      serverOnline: true,
      dirty: false,
      lastSavedAt: null,
      ui: {
        activeTab: 'layout', // 'layout' | 'bom' | 'journal' | 'stickers'
        leftTab: 'catalog',  // 'catalog' | 'enclosure' | 'templates'
        tool: 'select',      // 'select' | 'wire' | 'busbar' | 'note'
        selectedDeviceIds: [],
        selectedWireId: null,
        selectedBusbarId: null,
        selectedAnnotationId: null,
        selectedRailId: null,
        selectedStdRow: null,
        selectedDuctId: null,
        pendingWireStart: null, // { deviceId, terminalId }
        pendingBusbarStart: null, // { deviceId }
        statusNotice: null, // { text, kind }
        wireDefaults: {
          net: 'L',
          section: 4.0,
          grade: 'ПуГВ (ПВ-3)'
        },
        busbarDefaults: {
          poles: 3,
          side: 'top',
          pinType: 'PIN',
          brand: 'Chint',
          ratedAmps: 63
        },
        railDefaults: {
          modules: 12
        },
        ductDefaults: {
          catalogId: 'duct-40x40',
          orientation: 'h',
          lengthMm: 350
        },
        layers: {
          wires: true,
          labels: true,
          terminals: true,
          grid: true,
          plastron: false,
          wireMarks: true
        },
        zoom: 0.72,
        panX: 40,
        panY: 20,
        theme: localStorage.getItem('xyrce_theme') || 'dark',
        searchQuery: '',
        categoryFilter: 'all',
        brandFilter: 'all'
      }
    };
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) {
      fn(this.state);
    }
  }

  getAllCatalogItems() {
    return [...CATALOG, ...this.state.customCatalog];
  }

  _pushHistory() {
    this.historyPast.push(deepClone(this.state.project));
    if (this.historyPast.length > 60) this.historyPast.shift();
    this.historyFuture = [];
    this.state.dirty = true;
    this.state.project.updatedAt = new Date().toISOString();
    if (this.state.settings?.autoSave) {
      clearTimeout(this._autoSaveTimer);
      this._autoSaveTimer = setTimeout(() => { this.saveProject(); }, 1500);
    }
  }

  undo() {
    if (this.historyPast.length === 0) return false;
    this.historyFuture.push(deepClone(this.state.project));
    this.state.project = this.historyPast.pop();
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedAnnotationId = null;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.state.ui.pendingWireStart = null;
    this.state.dirty = true;
    this.emit();
    return true;
  }

  redo() {
    if (this.historyFuture.length === 0) return false;
    this.historyPast.push(deepClone(this.state.project));
    this.state.project = this.historyFuture.pop();
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedAnnotationId = null;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.state.dirty = true;
    this.emit();
    return true;
  }

  setUI(patch) {
    Object.assign(this.state.ui, patch);
    this.emit();
  }

  setLayer(name, val) {
    this.state.ui.layers[name] = val;
    this.emit();
  }

  setWireDefault(patch) {
    Object.assign(this.state.ui.wireDefaults, patch);
    this.emit();
  }

  setBusbarDefault(patch) {
    Object.assign(this.state.ui.busbarDefaults, patch);
    this.emit();
  }

  setRailDefault(patch) {
    Object.assign(this.state.ui.railDefaults, patch);
    this.emit();
  }

  setDuctDefault(patch) {
    Object.assign(this.state.ui.ductDefaults, patch);
    this.emit();
  }

  setStatusNotice(text, kind = 'info', ttlMs = 3500) {
    clearTimeout(this._noticeTimer);
    this.state.ui.statusNotice = text ? { text, kind } : null;
    this.emit();
    if (text && ttlMs > 0) {
      this._noticeTimer = setTimeout(() => {
        if (this.state.ui.statusNotice?.text === text) {
          this.state.ui.statusNotice = null;
          this.emit();
        }
      }, ttlMs);
    }
  }

  toggleTheme() {
    const next = this.state.ui.theme === 'dark' ? 'light' : 'dark';
    this.state.ui.theme = next;
    localStorage.setItem('xyrce_theme', next);
    this.emit();
  }

  selectDevice(id, additive = false) {
    if (!id) {
      this.state.ui.selectedDeviceIds = [];
    } else if (additive) {
      const set = new Set(this.state.ui.selectedDeviceIds);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      this.state.ui.selectedDeviceIds = Array.from(set);
    } else {
      this.state.ui.selectedDeviceIds = [id];
    }
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedAnnotationId = null;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.emit();
  }

  selectWire(id) {
    this.state.ui.selectedWireId = id;
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedAnnotationId = null;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.emit();
  }

  selectBusbar(id) {
    this.state.ui.selectedBusbarId = id;
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedAnnotationId = null;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.emit();
  }

  selectAnnotation(id) {
    this.state.ui.selectedAnnotationId = id;
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.emit();
  }

  selectRail(id) {
    this.state.ui.selectedRailId = id;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedAnnotationId = null;
    this.emit();
  }

  selectStdRail(row) {
    this.state.ui.selectedStdRow = Number(row);
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedDuctId = null;
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedAnnotationId = null;
    this.emit();
  }

  selectDuct(id) {
    this.state.ui.selectedDuctId = id;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedAnnotationId = null;
    this.emit();
  }

  clearSelection() {
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedAnnotationId = null;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.state.ui.pendingWireStart = null;
    this.state.ui.pendingBusbarStart = null;
    this.emit();
  }

  // ===== PLACEMENT LOGIC =====
  _getFreeRailGaps(rail, widthModules, ignoreDeviceId = null, proj = this.state.project) {
    const devs = proj.devices
      .filter(d => d.id !== ignoreDeviceId && (!d.mountZone || d.mountZone === 'rail') && (rail.isCustom ? d.railId === rail.id : (!d.railId && d.row === rail.row)))
      .sort((a, b) => a.slot - b.slot);
    const gaps = [];
    let cursor = 0;
    for (const d of devs) {
      const start = Math.max(0, Number(d.slot) || 0);
      if (start - cursor >= widthModules - 1e-4) {
        gaps.push({ start: cursor, end: start });
      }
      cursor = Math.max(cursor, start + (Number(d.modules) || 0));
    }
    if (rail.modules - cursor >= widthModules - 1e-4) {
      gaps.push({ start: cursor, end: rail.modules });
    }
    return gaps;
  }

  canPlaceDevice(row, slot, widthModules, ignoreDeviceId = null, proj = this.state.project, mountZone = 'rail', railId = null) {
    const enc = proj.enclosure;

    if (mountZone === 'top' || mountZone === 'bottom') {
      const snappedSlot = Math.round(slot * 2) / 2;
      if (snappedSlot < 0 || snappedSlot + widthModules > enc.modulesPerRow + 1e-6) return false;
      for (const d of proj.devices) {
        if (d.id === ignoreDeviceId) continue;
        if (d.mountZone !== mountZone) continue;
        const dStart = d.slot;
        const dEnd = d.slot + d.modules;
        if (snappedSlot < dEnd - 1e-6 && snappedSlot + widthModules > dStart + 1e-6) {
          return false;
        }
      }
      return true;
    }

    const rail = getRailGeom(proj, row, railId);
    if (!rail) return false;
    const snappedSlot = Math.round(Number(slot) * 10000) / 10000;
    if (snappedSlot < -1e-4 || snappedSlot + widthModules > rail.modules + 1e-4) return false;
    for (const d of proj.devices) {
      if (d.id === ignoreDeviceId) continue;
      if (d.mountZone && d.mountZone !== 'rail') continue;
      if (railId ? d.railId !== railId : (d.railId || d.row !== row)) continue;
      const dStart = d.slot;
      const dEnd = d.slot + d.modules;
      if (snappedSlot < dEnd - 1e-4 && snappedSlot + widthModules > dStart + 1e-4) {
        return false;
      }
    }
    return true;
  }

  findNearestFreeZoneSlot(mountZone, preferredSlot, widthModules, ignoreDeviceId = null) {
    const enc = this.state.project.enclosure;
    const maxSlot = enc.modulesPerRow - widthModules;
    if (maxSlot < 0) return null;
    const start = Math.max(0, Math.min(maxSlot, Math.round(preferredSlot * 2) / 2));
    if (this.canPlaceDevice(0, start, widthModules, ignoreDeviceId, this.state.project, mountZone)) return start;

    for (let step = 0.5; step <= enc.modulesPerRow; step += 0.5) {
      if (start + step <= maxSlot + 1e-6 && this.canPlaceDevice(0, start + step, widthModules, ignoreDeviceId, this.state.project, mountZone)) {
        return start + step;
      }
      if (start - step >= -1e-6 && this.canPlaceDevice(0, start - step, widthModules, ignoreDeviceId, this.state.project, mountZone)) {
        return start - step;
      }
    }
    return null;
  }

  findFirstFreeZoneSlot(mountZone, widthModules) {
    const enc = this.state.project.enclosure;
    for (let s = 0; s <= enc.modulesPerRow - widthModules + 1e-6; s += 0.5) {
      if (this.canPlaceDevice(0, s, widthModules, null, this.state.project, mountZone)) {
        return s;
      }
    }
    return null;
  }

  findNearestFreeSlot(row, preferredSlot, widthModules, ignoreDeviceId = null, railId = null) {
    const rail = getRailGeom(this.state.project, row, railId);
    if (!rail) return null;
    const maxSlot = rail.modules - widthModules;
    if (maxSlot < -1e-4) return null;
    const isStdHalf = Math.abs(widthModules * 2 - Math.round(widthModules * 2)) < 0.01;
    const pref = Math.max(0, Math.min(Math.max(0, maxSlot), isStdHalf ? Math.round(preferredSlot * 2) / 2 : Math.round(Number(preferredSlot) * 10000) / 10000));
    if (this.canPlaceDevice(row, pref, widthModules, ignoreDeviceId, this.state.project, 'rail', railId)) return pref;

    const gaps = this._getFreeRailGaps(rail, widthModules, ignoreDeviceId, this.state.project);
    let best = null;
    let bestDist = Infinity;
    for (const g of gaps) {
      const candidates = [
        Math.min(g.end - widthModules, Math.max(g.start, pref)),
        g.start,
        Math.max(g.start, g.end - widthModules)
      ];
      if (isStdHalf) {
        const halfStart = Math.ceil(g.start * 2 - 1e-4) / 2;
        if (halfStart + widthModules <= g.end + 1e-4) candidates.push(halfStart);
        const halfPref = Math.min(g.end - widthModules, Math.max(g.start, Math.round(pref * 2) / 2));
        candidates.push(halfPref);
      }
      for (const c of candidates) {
        const clamped = Math.max(g.start, Math.min(g.end - widthModules, Math.round(c * 10000) / 10000));
        if (this.canPlaceDevice(row, clamped, widthModules, ignoreDeviceId, this.state.project, 'rail', railId)) {
          const dist = Math.abs(clamped - pref);
          if (dist < bestDist) {
            bestDist = dist;
            best = clamped;
          }
        }
      }
    }
    return best;
  }

  findFirstFreePosition(widthModules) {
    const isStdHalf = Math.abs(widthModules * 2 - Math.round(widthModules * 2)) < 0.01;
    for (const rail of getAllRails(this.state.project)) {
      const gaps = this._getFreeRailGaps(rail, widthModules, null, this.state.project);
      for (const g of gaps) {
        let slot = Math.round(g.start * 10000) / 10000;
        if (isStdHalf) {
          const halfSlot = Math.ceil(g.start * 2 - 1e-4) / 2;
          if (halfSlot + widthModules <= g.end + 1e-4) {
            slot = halfSlot;
          }
        }
        return { row: rail.row, slot, railId: rail.id };
      }
    }
    return null;
  }

  canPlacePlateDevice(xMm, yMm, widthMm, heightMm, ignoreDeviceId = null, proj = this.state.project) {
    const layout = getEnclosureLayout(proj.enclosure);
    const maxW = layout.plateW / PX_PER_MM;
    const maxH = layout.plateH / PX_PER_MM;
    if (xMm < 0 || yMm < 0 || xMm + widthMm > maxW + 0.5 || yMm + heightMm > maxH + 0.5) return false;
    for (const d of proj.devices) {
      if (d.id === ignoreDeviceId || d.mountZone !== 'plate') continue;
      const dx = Number(d.xMm) || 0;
      const dy = Number(d.yMm) || 0;
      const dw = Number(d.widthMm) || 80;
      const dh = Number(d.heightMm) || 120;
      if (xMm < dx + dw - 1 && xMm + widthMm > dx + 1 && yMm < dy + dh - 1 && yMm + heightMm > dy + 1) {
        return false;
      }
    }
    return true;
  }

  findFirstFreePlatePosition(widthMm, heightMm) {
    const layout = getEnclosureLayout(this.state.project.enclosure);
    const maxW = layout.plateW / PX_PER_MM;
    const maxH = layout.plateH / PX_PER_MM;
    const startX = Math.max(15, Math.round((layout.leftDuctBaseX - layout.plateX + 25) / PX_PER_MM));
    const minBelowRailsMm = layout.rows > 0
      ? Math.round((layout.railY(layout.rows - 1) + DEVICE_H_PX - layout.plateY) / PX_PER_MM) + 15
      : 20;

    // Pass 1: below DIN rails (typical ЩМП power zone)
    for (let y = minBelowRailsMm; y <= maxH - heightMm; y += 10) {
      for (let x = startX; x <= maxW - widthMm - 15; x += 10) {
        if (this.canPlacePlateDevice(x, y, widthMm, heightMm)) {
          return { xMm: x, yMm: y };
        }
      }
    }
    // Pass 2: anywhere on plate
    for (let y = 15; y <= maxH - heightMm; y += 10) {
      for (let x = 15; x <= maxW - widthMm; x += 10) {
        if (this.canPlacePlateDevice(x, y, widthMm, heightMm)) {
          return { xMm: x, yMm: y };
        }
      }
    }
    return { xMm: 25, yMm: Math.max(20, minBelowRailsMm) };
  }

  nextDesignation(prefix = 'QF') {
    const used = new Set(this.state.project.devices.map(d => d.designation));
    let n = 1;
    while (used.has(`${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  }

  nextWireMark() {
    const used = new Set(this.state.project.wires.map(w => w.mark));
    let n = 1;
    while (used.has(`W${String(n).padStart(2, '0')}`)) n++;
    return `W${String(n).padStart(2, '0')}`;
  }

  nextBusbarMark() {
    const used = new Set((this.state.project.busbars || []).map(b => b.mark));
    let n = 1;
    while (used.has(`Ш${n}`)) n++;
    return `Ш${n}`;
  }

  // ===== MUTATIONS =====
  addDeviceFromCatalog(catalogId, row = null, slot = null, mountZoneOverride = null, plateCoords = null, railId = null) {
    const item = this.getAllCatalogItems().find(c => c.id === catalogId);
    if (!item) return null;

    const isPlate = Boolean(item.isPlateDevice || mountZoneOverride === 'plate');
    const isCab = Boolean(!isPlate && (item.isCabinetBus || mountZoneOverride === 'top' || mountZoneOverride === 'bottom'));
    const enc = this.state.project.enclosure;

    let pos = null;
    let zone = 'rail';
    let terms = deepClone(item.terminals || []);
    let xMm = null;
    let yMm = null;
    const widthMm = item.widthMm || null;

    if (isPlate) {
      zone = 'plate';
      const wMm = Number(item.widthMm) || 80;
      const hMm = Number(item.heightMm) || 120;
      if (plateCoords && this.canPlacePlateDevice(plateCoords.xMm, plateCoords.yMm, wMm, hMm)) {
        xMm = Math.round(plateCoords.xMm / 5) * 5;
        yMm = Math.round(plateCoords.yMm / 5) * 5;
      } else {
        const free = this.findFirstFreePlatePosition(wMm, hMm);
        xMm = free.xMm;
        yMm = free.yMm;
      }
      pos = { row: -99, slot: 0, railId: null };
    } else if (isCab) {
      zone = mountZoneOverride || item.mountZone || 'top';
      let zSlot = slot !== null
        ? this.findNearestFreeZoneSlot(zone, slot, item.modules)
        : this.findFirstFreeZoneSlot(zone, item.modules);
      if (zSlot === null && !mountZoneOverride) {
        zone = zone === 'top' ? 'bottom' : 'top';
        zSlot = this.findFirstFreeZoneSlot(zone, item.modules);
      }
      if (zSlot === null) return null;
      pos = { row: zone === 'top' ? -1 : enc.rows, slot: zSlot, railId: null };
      const termSide = zone === 'top' ? 'bottom' : 'top';
      terms = terms.map(t => ({ ...t, side: termSide }));
    } else {
      if ((row !== null || railId !== null) && slot !== null) {
        const snapped = this.findNearestFreeSlot(row, slot, item.modules, null, railId);
        if (snapped !== null) pos = { row: railId ? -1 : row, slot: snapped, railId: railId || null };
      }
      if (!pos) {
        pos = this.findFirstFreePosition(item.modules);
      }
      if (!pos) return null;
    }

    this._pushHistory();
    const device = {
      id: makeUid('dev'),
      catalogId: item.id,
      brand: item.brand,
      model: item.model,
      article: item.article || '',
      name: item.name,
      shortLabel: item.shortLabel || item.name,
      modules: Number(item.modules),
      widthMm,
      heightMm: item.heightMm || 85,
      depthMm: item.depthMm || null,
      visualType: item.visualType || 'mcb',
      clampType: item.clampType || null,
      sectionMm2: item.sectionMm2 || null,
      bodyColor: item.bodyColor || null,
      poleColors: item.poleColors || null,
      mountZone: zone,
      railId: pos.railId || null,
      xMm,
      yMm,
      holes: item.holes || null,
      poleType: item.poleType || null,
      rating: item.rating || '',
      ratedAmps: item.ratedAmps ?? null,
      poles: item.poles || 1,
      price: Number(item.price) || 0,
      vfdIoConfig: item.vfdIoConfig ? deepClone(item.vfdIoConfig) : null,
      vfdIncludeBrake: item.vfdIncludeBrake ?? null,
      terminals: terms,
      row: pos.row,
      slot: pos.slot,
      designation: this.nextDesignation(item.defaultDesignationPrefix || 'QF'),
      label: item.shortLabel || item.name,
      loadKw: 0,
      phase: item.poleType || 'L1'
    };

    this.state.project.devices.push(device);
    this.state.ui.selectedDeviceIds = [device.id];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.emit();
    return device;
  }

  movePlateDevice(deviceId, newXMm, newYMm) {
    const dev = this.state.project.devices.find(d => d.id === deviceId);
    if (!dev || dev.mountZone !== 'plate') return false;
    const layout = getEnclosureLayout(this.state.project.enclosure);
    const wMm = Number(dev.widthMm) || 80;
    const hMm = Number(dev.heightMm) || 120;
    const xMm = Math.max(0, Math.min(layout.plateW / PX_PER_MM - wMm, Math.round(Number(newXMm) / 5) * 5));
    const yMm = Math.max(0, Math.min(layout.plateH / PX_PER_MM - hMm, Math.round(Number(newYMm) / 5) * 5));
    if (Math.abs((dev.xMm || 0) - xMm) < 0.5 && Math.abs((dev.yMm || 0) - yMm) < 0.5) return false;
    this._pushHistory();
    dev.xMm = xMm;
    dev.yMm = yMm;
    this.emit();
    return true;
  }

  setEnclosureType(type) {
    const next = type === 'shmp' ? 'shmp' : 'shrn';
    this._pushHistory();
    const enc = this.state.project.enclosure;
    enc.enclosureType = next;
    if (next === 'shmp') {
      if (!enc.widthMm) enc.widthMm = 500;
      if (!enc.heightMm) enc.heightMm = 650;
      if (!enc.depthMm) enc.depthMm = 220;
      if (enc.showPerforatedDucts === undefined) enc.showPerforatedDucts = true;
      if (!enc.ductWidthMm) enc.ductWidthMm = 40;
      if (!enc.defaultDuctId) enc.defaultDuctId = 'duct-40x40';
      if (!enc.ip || enc.ip === 'IP41') enc.ip = 'IP54';
      if (!Array.isArray(this.state.project.dinRails)) this.state.project.dinRails = [];
      if (!Array.isArray(this.state.project.cableDucts) || this.state.project.cableDucts.length === 0) {
        this.state.project.cableDucts = this._buildDefaultShmpDucts(enc.defaultDuctId);
      }
    } else if (enc.rows === 0) {
      enc.rows = 2;
    }
    this.emit();
  }

  moveDevice(deviceId, newRow, newSlot, newRailId = null) {
    const dev = this.state.project.devices.find(d => d.id === deviceId);
    if (!dev) return false;
    if (dev.mountZone === 'top' || dev.mountZone === 'bottom') {
      return this.moveCabinetBus(deviceId, dev.mountZone, newSlot);
    }
    const targetRailId = newRailId || null;
    const targetRow = targetRailId ? -1 : newRow;
    const snapped = Math.round(Number(newSlot) * 10000) / 10000;
    if ((dev.railId || null) === targetRailId && dev.row === targetRow && Math.abs(dev.slot - snapped) < 1e-5) return false;
    if (!this.canPlaceDevice(targetRow, snapped, dev.modules, deviceId, this.state.project, 'rail', targetRailId)) return false;

    this._pushHistory();
    dev.row = targetRow;
    dev.railId = targetRailId;
    dev.slot = snapped;
    this.emit();
    return true;
  }

  moveCabinetBus(deviceId, newZone, newSlot) {
    const dev = this.state.project.devices.find(d => d.id === deviceId);
    if (!dev) return false;
    const zone = newZone === 'bottom' ? 'bottom' : 'top';
    const enc = this.state.project.enclosure;
    const snapped = Math.max(0, Math.min(enc.modulesPerRow - dev.modules, Math.round(Number(newSlot) * 2) / 2));
    if (dev.mountZone === zone && Math.abs(dev.slot - snapped) < 1e-6) return false;
    if (!this.canPlaceDevice(0, snapped, dev.modules, deviceId, this.state.project, zone)) return false;

    this._pushHistory();
    dev.mountZone = zone;
    dev.row = zone === 'top' ? -1 : enc.rows;
    dev.slot = snapped;
    const termSide = zone === 'top' ? 'bottom' : 'top';
    dev.terminals = (dev.terminals || []).map(t => ({ ...t, side: termSide }));
    this.emit();
    return true;
  }

  addQuickCabinetBus(poleType = 'N', mountZone = 'top', holes = 12) {
    const h = [8, 12, 18].includes(Number(holes)) ? Number(holes) : 12;
    const id = `cab-bus-${poleType === 'PE' ? 'pe' : 'n'}-${h}`;
    return this.addDeviceFromCatalog(id, null, null, mountZone);
  }

  updateCabinetBusHoles(deviceId, newHoles) {
    const dev = this.state.project.devices.find(d => d.id === deviceId);
    if (!dev || (dev.mountZone !== 'top' && dev.mountZone !== 'bottom')) return false;
    const count = Math.max(4, Math.min(24, Math.round(Number(newHoles) || 8)));
    const enc = this.state.project.enclosure;
    const newWidth = Math.min(enc.modulesPerRow, Math.max(2, count * 0.5));
    const maxSlot = Math.max(0, enc.modulesPerRow - newWidth);
    const candidateSlot = Math.min(dev.slot, maxSlot);
    if (!this.canPlaceDevice(0, candidateSlot, newWidth, deviceId, this.state.project, dev.mountZone)) {
      return false;
    }

    this._pushHistory();
    const pole = dev.poleType || (dev.visualType === 'cab_bus_pe' ? 'PE' : 'N');
    const termSide = dev.mountZone === 'top' ? 'bottom' : 'top';
    dev.holes = count;
    dev.modules = newWidth;
    dev.slot = candidateSlot;
    dev.shortLabel = `${pole} ${count} отв.`;
    dev.rating = `${pole} ${count} отв. 100A`;
    dev.terminals = makeCabinetBusTerminals(count, pole, termSide);

    // Prune wires attached to removed terminals beyond new count
    const validTermIds = new Set(dev.terminals.map(t => t.id));
    this.state.project.wires = this.state.project.wires.filter(w => {
      if (w.fromDeviceId === dev.id && !validTermIds.has(w.fromTerminalId)) return false;
      if (w.toDeviceId === dev.id && !validTermIds.has(w.toTerminalId)) return false;
      return true;
    });
    this.emit();
    return true;
  }

  updateDevice(deviceId, patch) {
    const dev = this.state.project.devices.find(d => d.id === deviceId);
    if (!dev) return;
    this._pushHistory();
    Object.assign(dev, patch);
    if (patch.widthMm !== undefined && (!dev.mountZone || dev.mountZone === 'rail') && Number(patch.widthMm) > 0) {
      dev.modules = Number((Number(patch.widthMm) / MODULE_MM).toFixed(4));
    }
    this.emit();
  }

  updateVfdIoConfig(deviceId, patch) {
    const dev = this.state.project.devices.find(d => d.id === deviceId);
    if (!dev || dev.visualType !== 'vfd') return false;
    this._pushHistory();
    const raw = { ...DEFAULT_VFD_IO, ...(dev.vfdIoConfig || {}), ...patch };
    const nextCfg = {
      diCount: Math.max(0, Math.min(6, Math.round(Number(raw.diCount) || 0))),
      hasCom: Boolean(raw.hasCom),
      has24v: Boolean(raw.has24v),
      aiCount: Math.max(0, Math.min(2, Math.round(Number(raw.aiCount) || 0))),
      hasRs485: Boolean(raw.hasRs485),
      doCount: Math.max(0, Math.min(2, Math.round(Number(raw.doCount) || 0))),
      aoCount: Math.max(0, Math.min(2, Math.round(Number(raw.aoCount) || 0))),
      relayCount: Math.max(0, Math.min(2, Math.round(Number(raw.relayCount) || 0)))
    };
    const is1P = Number(dev.poles) === 1;
    const includeBrake = dev.vfdIncludeBrake !== null && dev.vfdIncludeBrake !== undefined
      ? Boolean(dev.vfdIncludeBrake)
      : (!is1P && (Number(dev.widthMm) || 100) >= 100);

    dev.vfdIoConfig = nextCfg;
    dev.terminals = buildVfdTerminals({ is1P, includeBrake, ioConfig: nextCfg });

    const validTermIds = new Set(dev.terminals.map(t => t.id));
    this.state.project.wires = this.state.project.wires.filter(w => {
      if (w.fromDeviceId === dev.id && !validTermIds.has(w.fromTerminalId)) return false;
      if (w.toDeviceId === dev.id && !validTermIds.has(w.toTerminalId)) return false;
      return true;
    });
    this.emit();
    return true;
  }

  duplicateDevice(deviceId) {
    const src = this.state.project.devices.find(d => d.id === deviceId);
    if (!src) return null;
    let pos = null;
    if (src.mountZone === 'plate') {
      const free = this.findFirstFreePlatePosition(Number(src.widthMm) || 80, Number(src.heightMm) || 120);
      this._pushHistory();
      const prefix = (src.designation || 'QF').replace(/\d+$/, '') || 'QF';
      const copy = deepClone(src);
      copy.id = makeUid('dev');
      copy.xMm = free.xMm;
      copy.yMm = free.yMm;
      copy.designation = this.nextDesignation(prefix);
      this.state.project.devices.push(copy);
      this.state.ui.selectedDeviceIds = [copy.id];
      this.emit();
      return copy;
    }
    if (src.mountZone === 'top' || src.mountZone === 'bottom') {
      const zSlot = this.findNearestFreeZoneSlot(src.mountZone, src.slot + src.modules, src.modules);
      if (zSlot !== null) pos = { row: src.row, slot: zSlot, railId: null };
    } else {
      const nearest = this.findNearestFreeSlot(src.row, src.slot + src.modules, src.modules, null, src.railId || null);
      pos = nearest !== null
        ? { row: src.railId ? -1 : src.row, slot: nearest, railId: src.railId || null }
        : this.findFirstFreePosition(src.modules);
    }
    if (!pos) return null;

    this._pushHistory();
    const prefix = (src.designation || 'QF').replace(/\d+$/, '') || 'QF';
    const copy = deepClone(src);
    copy.id = makeUid('dev');
    copy.row = pos.row;
    copy.slot = pos.slot;
    copy.railId = pos.railId || null;
    copy.designation = this.nextDesignation(prefix);
    this.state.project.devices.push(copy);
    this.state.ui.selectedDeviceIds = [copy.id];
    this.emit();
    return copy;
  }

  deleteDevice(deviceId) {
    const idx = this.state.project.devices.findIndex(d => d.id === deviceId);
    if (idx === -1) return;
    this._pushHistory();
    this.state.project.devices.splice(idx, 1);
    this.state.project.wires = this.state.project.wires.filter(
      w => w.fromDeviceId !== deviceId && w.toDeviceId !== deviceId
    );
    this.state.ui.selectedDeviceIds = this.state.ui.selectedDeviceIds.filter(id => id !== deviceId);
    this.emit();
  }

  addWire(fromDeviceId, fromTerminalId, toDeviceId, toTerminalId, netOverride = null) {
    if (fromDeviceId === toDeviceId && fromTerminalId === toTerminalId) return null;

    const fromDev = this.state.project.devices.find(d => d.id === fromDeviceId);
    const toDev = this.state.project.devices.find(d => d.id === toDeviceId);
    const fromTerm = fromDev?.terminals?.find(t => t.id === fromTerminalId);
    const toTerm = toDev?.terminals?.find(t => t.id === toTerminalId);
    if (!fromDev || !toDev || !fromTerm || !toTerm) return null;

    const fromMax = getTerminalMaxWires(fromDev, fromTerm);
    const toMax = getTerminalMaxWires(toDev, toTerm);
    const fromCount = getTerminalWireCount(this.state.project, fromDeviceId, fromTerminalId);
    const toCount = getTerminalWireCount(this.state.project, toDeviceId, toTerminalId);

    if (fromMax && fromCount >= fromMax) {
      this.setStatusNotice(`Клемма ${fromDev.designation}:${fromTerm.label} заполнена (макс. ${fromMax} проводника)`, 'warn');
      return null;
    }
    if (toMax && toCount >= toMax) {
      this.setStatusNotice(`Клемма ${toDev.designation}:${toTerm.label} заполнена (макс. ${toMax} проводника)`, 'warn');
      return null;
    }

    const samePairCount = this.state.project.wires.filter(w =>
      (w.fromDeviceId === fromDeviceId && w.fromTerminalId === fromTerminalId &&
       w.toDeviceId === toDeviceId && w.toTerminalId === toTerminalId) ||
      (w.toDeviceId === fromDeviceId && w.toTerminalId === fromTerminalId &&
       w.fromDeviceId === toDeviceId && w.fromTerminalId === toTerminalId)
    ).length;

    const allowParallel = isBreakerDevice(fromDev) || isBreakerDevice(toDev);
    if ((!allowParallel && samePairCount >= 1) || (allowParallel && samePairCount >= 2)) {
      if (allowParallel) {
        this.setStatusNotice('Между этими клеммами уже подключено 2 проводника', 'warn');
      }
      return null;
    }

    this._pushHistory();
    const wire = {
      id: makeUid('w'),
      mark: this.nextWireMark(),
      fromDeviceId,
      fromTerminalId,
      toDeviceId,
      toTerminalId,
      net: netOverride || this.state.ui.wireDefaults.net,
      section: Number(this.state.ui.wireDefaults.section) || 2.5,
      grade: this.state.ui.wireDefaults.grade || 'ПуГВ (ПВ-3)',
      ductSide: 'auto',
      offset: 0
    };
    this.state.project.wires.push(wire);
    this.state.ui.selectedWireId = wire.id;
    this.state.ui.selectedDeviceIds = [];

    const fullLabels = [];
    if (fromMax === 2 && fromCount + 1 === 2) fullLabels.push(`${fromDev.designation}:${fromTerm.label}`);
    if (toMax === 2 && toCount + 1 === 2) fullLabels.push(`${toDev.designation}:${toTerm.label}`);
    if (fullLabels.length > 0) {
      clearTimeout(this._noticeTimer);
      const noticeText = `Подключён 2-й проводник в клемму ${fullLabels.join(', ')} (2/2, НШВИ(2))`;
      this.state.ui.statusNotice = { text: noticeText, kind: 'success' };
      this._noticeTimer = setTimeout(() => {
        if (this.state.ui.statusNotice?.text === noticeText) {
          this.state.ui.statusNotice = null;
          this.emit();
        }
      }, 3000);
    }

    this.emit();
    return wire;
  }

  updateWire(wireId, patch) {
    const wire = this.state.project.wires.find(w => w.id === wireId);
    if (!wire) return;
    this._pushHistory();
    Object.assign(wire, patch);
    this.emit();
  }

  swapWireDirection(wireId) {
    const wire = this.state.project.wires.find(w => w.id === wireId);
    if (!wire) return;
    this._pushHistory();
    const fd = wire.fromDeviceId;
    const ft = wire.fromTerminalId;
    wire.fromDeviceId = wire.toDeviceId;
    wire.fromTerminalId = wire.toTerminalId;
    wire.toDeviceId = fd;
    wire.toTerminalId = ft;
    this.emit();
  }

  deleteWire(wireId) {
    const idx = this.state.project.wires.findIndex(w => w.id === wireId);
    if (idx === -1) return;
    this._pushHistory();
    this.state.project.wires.splice(idx, 1);
    if (this.state.ui.selectedWireId === wireId) this.state.ui.selectedWireId = null;
    this.emit();
  }

  addBusbar({
    row = 0,
    railId = null,
    startSlot = 0,
    modules = 6,
    side = 'top',
    poles = 3,
    pinType = 'PIN',
    brand = 'Chint',
    model = '',
    article = '',
    ratedAmps = 63,
    price = null
  }) {
    const rail = getRailGeom(this.state.project, Number(row) || 0, railId || null) || getAllRails(this.state.project)[0];
    if (!rail) return null;
    const clampedRow = rail.isCustom ? -1 : rail.row;
    const targetRailId = rail.isCustom ? rail.id : null;
    const clampedSlot = Math.max(0, Math.min(rail.modules - 1, Math.round(startSlot * 2) / 2));
    const maxLen = Math.max(1, rail.modules - clampedSlot);
    const clampedModules = Math.max(1, Math.min(maxLen, Math.round(Number(modules) || 1)));

    this._pushHistory();
    if (!this.state.project.busbars) this.state.project.busbars = [];
    const pCount = Number(poles) || 3;
    const calcPrice = price !== null ? Number(price) : Math.round(clampedModules * (pCount === 3 ? 60 : pCount === 4 ? 75 : pCount === 2 ? 45 : 28));
    const busbar = {
      id: makeUid('bus'),
      mark: this.nextBusbarMark(),
      row: clampedRow,
      railId: targetRailId,
      startSlot: clampedSlot,
      modules: clampedModules,
      side: side === 'bottom' ? 'bottom' : 'top',
      poles: pCount,
      pinType: pinType === 'FORK' ? 'FORK' : 'PIN',
      brand,
      model: model || `Шина ${pCount}P ${pinType} ${ratedAmps}A (${clampedModules}M)`,
      article: article || '',
      ratedAmps: Number(ratedAmps) || 63,
      price: calcPrice
    };
    this.state.project.busbars.push(busbar);
    this.state.ui.selectedBusbarId = busbar.id;
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedAnnotationId = null;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.emit();
    return busbar;
  }

  addBusbarFromCatalog(catalogId, row = null, startSlot = null, railId = null) {
    const item = this.getAllCatalogItems().find(c => c.id === catalogId);
    if (!item) return null;
    const allRails = getAllRails(this.state.project);
    if (allRails.length === 0) return null;

    let targetRail = (railId || row !== null) ? getRailGeom(this.state.project, row, railId) : null;
    if (!targetRail) {
      targetRail = allRails.find(r =>
        this.state.project.devices.some(d => (!d.mountZone || d.mountZone === 'rail') && (r.isCustom ? d.railId === r.id : (!d.railId && d.row === r.row)))
      ) || allRails[0];
    }

    let targetSlot = startSlot;
    if (targetSlot === null) {
      const rowDevs = this.state.project.devices
        .filter(d => (!d.mountZone || d.mountZone === 'rail') && (targetRail.isCustom ? d.railId === targetRail.id : (!d.railId && d.row === targetRail.row)))
        .sort((a, b) => a.slot - b.slot);
      targetSlot = rowDevs.length > 0 ? rowDevs[0].slot : 0;
    }
    targetSlot = Math.max(0, Math.min(targetRail.modules - 1, Math.round(targetSlot * 2) / 2));
    const len = Math.min(Number(item.modules) || 6, targetRail.modules - targetSlot);

    return this.addBusbar({
      row: targetRail.row,
      railId: targetRail.id,
      startSlot: targetSlot,
      modules: len,
      side: this.state.ui.busbarDefaults?.side || 'top',
      poles: item.busbarPoles || item.poles || 3,
      pinType: item.pinType || 'PIN',
      brand: item.brand || 'Chint',
      model: item.model,
      article: item.article || '',
      ratedAmps: item.ratedAmps || 63,
      price: item.price
    });
  }

  addBusbarBridge(fromDeviceId, toDeviceId, sideOverride = null) {
    const d1 = this.state.project.devices.find(d => d.id === fromDeviceId);
    const d2 = this.state.project.devices.find(d => d.id === toDeviceId);
    if (!d1 || !d2) return null;
    const sameRail = d1.railId ? (d1.railId === d2.railId) : (!d2.railId && d1.row === d2.row);
    if (!sameRail) return null;

    const startSlot = Math.min(d1.slot, d2.slot);
    const endSlot = Math.max(d1.slot + d1.modules, d2.slot + d2.modules);
    const modules = Math.max(2, Math.round(endSlot - startSlot));
    const def = this.state.ui.busbarDefaults || {};
    const side = sideOverride || def.side || 'top';

    return this.addBusbar({
      row: d1.row,
      railId: d1.railId || null,
      startSlot,
      modules,
      side,
      poles: def.poles || 3,
      pinType: def.pinType || 'PIN',
      brand: def.brand || 'Chint',
      ratedAmps: def.ratedAmps || 63
    });
  }

  updateBusbar(id, patch) {
    const b = (this.state.project.busbars || []).find(x => x.id === id);
    if (!b) return;
    this._pushHistory();
    Object.assign(b, patch);
    const rail = getRailGeom(this.state.project, Number(b.row) || 0, b.railId || null) || getAllRails(this.state.project)[0];
    if (rail) {
      b.row = rail.isCustom ? -1 : rail.row;
      b.railId = rail.isCustom ? rail.id : null;
      b.startSlot = Math.max(0, Math.min(rail.modules - 1, Math.round((Number(b.startSlot) || 0) * 2) / 2));
      b.modules = Math.max(1, Math.min(rail.modules - b.startSlot, Math.round(Number(b.modules) || 1)));
    }
    this.emit();
  }

  moveBusbar(id, newRow, newStartSlot, newRailId = null) {
    const b = (this.state.project.busbars || []).find(x => x.id === id);
    if (!b) return false;
    const rail = getRailGeom(this.state.project, newRow, newRailId || null);
    if (!rail) return false;
    const r = rail.isCustom ? -1 : rail.row;
    const targetRailId = rail.isCustom ? rail.id : null;
    const maxSlot = Math.max(0, rail.modules - b.modules);
    const s = Math.max(0, Math.min(maxSlot, Math.round(newStartSlot * 2) / 2));
    if ((b.railId || null) === targetRailId && b.row === r && Math.abs(b.startSlot - s) < 1e-6) return false;
    this._pushHistory();
    b.row = r;
    b.railId = targetRailId;
    b.startSlot = s;
    this.emit();
    return true;
  }

  deleteBusbar(id) {
    const list = this.state.project.busbars || [];
    const idx = list.findIndex(x => x.id === id);
    if (idx === -1) return;
    this._pushHistory();
    list.splice(idx, 1);
    if (this.state.ui.selectedBusbarId === id) this.state.ui.selectedBusbarId = null;
    this.emit();
  }

  syncDevicePhasesWithBusbar(busbarId) {
    const b = (this.state.project.busbars || []).find(x => x.id === busbarId);
    if (!b) return 0;
    const seq = b.poles === 3 ? ['L1', 'L2', 'L3']
      : b.poles === 4 ? ['L1', 'L2', 'L3', 'N']
      : b.poles === 2 ? ['L', 'N']
      : ['L'];
    const endSlot = b.startSlot + b.modules;
    const targets = this.state.project.devices.filter(d => {
      if (d.mountZone && d.mountZone !== 'rail') return false;
      const onSameRail = b.railId ? (d.railId === b.railId) : (!d.railId && d.row === b.row);
      return onSameRail && d.slot >= b.startSlot - 1e-6 && d.slot < endSlot - 1e-6 && d.poles === 1;
    });
    if (targets.length === 0) return 0;
    this._pushHistory();
    let count = 0;
    for (const d of targets) {
      const idx = Math.max(0, Math.floor(d.slot - b.startSlot)) % seq.length;
      d.phase = seq[idx];
      count++;
    }
    this.emit();
    return count;
  }

  // ===== CUSTOM DIN RAILS (ЩМП) =====
  nextRailLabel() {
    const used = new Set((this.state.project.dinRails || []).map(r => r.label));
    let n = 1;
    while (used.has(`D${n}`)) n++;
    return `D${n}`;
  }

  findFirstFreeCustomRailPosition(modules = 12) {
    const layout = getEnclosureLayout(this.state.project.enclosure);
    const maxWMm = layout.plateW / PX_PER_MM;
    const maxHMm = layout.plateH / PX_PER_MM;
    const railWMm = Math.max(2, modules) * MODULE_MM;
    const startX = Math.max(15, Math.min(Math.max(15, maxWMm - railWMm - 15), Math.round((layout.railX - layout.plateX) / PX_PER_MM)));
    const minBelowRows = layout.rows > 0
      ? Math.round((layout.railY(layout.rows - 1) + DEVICE_H_PX - layout.plateY) / PX_PER_MM) + 25
      : 35;

    const existingRails = this.state.project.dinRails || [];
    const collides = (xMm, yMm) => {
      for (const r of existingRails) {
        const rx = Number(r.xMm) || 0;
        const ry = Number(r.yMm) || 0;
        const rw = (Number(r.modules) || 12) * MODULE_MM;
        if (xMm < rx + rw + 10 && xMm + railWMm + 10 > rx && yMm < ry + DEVICE_H_MM + 15 && yMm + DEVICE_H_MM + 15 > ry) {
          return true;
        }
      }
      return false;
    };

    for (let y = minBelowRows; y <= maxHMm - DEVICE_H_MM - 10; y += 15) {
      if (!collides(startX, y)) return { xMm: Math.round(startX / 5) * 5, yMm: Math.round(y / 5) * 5 };
    }
    for (let y = 25; y <= maxHMm - DEVICE_H_MM - 10; y += 15) {
      for (let x = 20; x <= Math.max(20, maxWMm - railWMm - 15); x += 20) {
        if (!collides(x, y)) return { xMm: Math.round(x / 5) * 5, yMm: Math.round(y / 5) * 5 };
      }
    }
    return { xMm: Math.round(startX / 5) * 5, yMm: Math.max(25, Math.round((maxHMm - DEVICE_H_MM - 30) / 5) * 5) };
  }

  addCustomRail({ xMm = null, yMm = null, modules = null, label = null } = {}) {
    const layout = getEnclosureLayout(this.state.project.enclosure);
    const maxWMm = layout.plateW / PX_PER_MM;
    const maxHMm = layout.plateH / PX_PER_MM;
    const mods = Math.max(2, Math.min(36, Math.round(Number(modules ?? this.state.ui.railDefaults?.modules ?? 12))));
    const railWMm = mods * MODULE_MM;
    const free = (xMm === null || yMm === null) ? this.findFirstFreeCustomRailPosition(mods) : null;
    const rawX = xMm !== null ? Number(xMm) : free.xMm;
    const rawY = yMm !== null ? Number(yMm) : free.yMm;
    const cx = Math.max(0, Math.min(Math.max(0, maxWMm - railWMm), Math.round(rawX / 5) * 5));
    const cy = Math.max(0, Math.min(Math.max(0, maxHMm - DEVICE_H_MM), Math.round(rawY / 5) * 5));

    this._pushHistory();
    if (!Array.isArray(this.state.project.dinRails)) this.state.project.dinRails = [];
    const rail = {
      id: makeUid('rail'),
      label: label || this.nextRailLabel(),
      xMm: cx,
      yMm: cy,
      modules: mods
    };
    this.state.project.dinRails.push(rail);
    this.state.ui.selectedRailId = rail.id;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDuctId = null;
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedAnnotationId = null;
    this.emit();
    return rail;
  }

  moveCustomRail(railId, newXMm, newYMm) {
    const r = (this.state.project.dinRails || []).find(x => x.id === railId);
    if (!r) return false;
    const layout = getEnclosureLayout(this.state.project.enclosure);
    const maxWMm = layout.plateW / PX_PER_MM;
    const maxHMm = layout.plateH / PX_PER_MM;
    const railWMm = (Number(r.modules) || 12) * MODULE_MM;
    const xMm = Math.max(0, Math.min(Math.max(0, maxWMm - railWMm), Math.round(Number(newXMm) / 5) * 5));
    const yMm = Math.max(0, Math.min(Math.max(0, maxHMm - DEVICE_H_MM), Math.round(Number(newYMm) / 5) * 5));
    if (Math.abs((r.xMm || 0) - xMm) < 0.5 && Math.abs((r.yMm || 0) - yMm) < 0.5) return false;
    this._pushHistory();
    r.xMm = xMm;
    r.yMm = yMm;
    this.emit();
    return true;
  }

  updateCustomRail(railId, patch) {
    const r = (this.state.project.dinRails || []).find(x => x.id === railId);
    if (!r) return;
    this._pushHistory();
    const layout = getEnclosureLayout(this.state.project.enclosure);
    const maxWMm = layout.plateW / PX_PER_MM;
    const maxHMm = layout.plateH / PX_PER_MM;

    if (patch.label !== undefined) r.label = String(patch.label).trim() || r.label;
    if (patch.modules !== undefined) {
      const devs = this.state.project.devices.filter(d => d.railId === railId);
      const minOccupied = devs.reduce((m, d) => Math.max(m, (Number(d.slot) || 0) + (Number(d.modules) || 0)), 0);
      const reqMods = Math.max(2, Math.ceil(minOccupied), Math.round(Number(patch.modules) || 12));
      const maxFitMods = Math.max(2, Math.floor(maxWMm / MODULE_MM));
      r.modules = Math.min(36, Math.min(maxFitMods, reqMods));
      for (const b of (this.state.project.busbars || [])) {
        if (b.railId === railId) {
          if (b.startSlot >= r.modules) b.startSlot = Math.max(0, r.modules - 1);
          if (b.startSlot + b.modules > r.modules) b.modules = Math.max(1, r.modules - b.startSlot);
        }
      }
    }
    if (patch.xMm !== undefined) r.xMm = Number(patch.xMm);
    if (patch.yMm !== undefined) r.yMm = Number(patch.yMm);

    const railWMm = (Number(r.modules) || 12) * MODULE_MM;
    r.xMm = Math.max(0, Math.min(Math.max(0, maxWMm - railWMm), Math.round((Number(r.xMm) || 0) / 5) * 5));
    r.yMm = Math.max(0, Math.min(Math.max(0, maxHMm - DEVICE_H_MM), Math.round((Number(r.yMm) || 0) / 5) * 5));
    this.emit();
  }

  duplicateCustomRail(railId) {
    const src = (this.state.project.dinRails || []).find(x => x.id === railId);
    if (!src) return null;
    const layout = getEnclosureLayout(this.state.project.enclosure);
    const maxHMm = layout.plateH / PX_PER_MM;
    let nextY = Number(src.yMm) + DEVICE_H_MM + 20;
    if (nextY + DEVICE_H_MM > maxHMm) {
      const free = this.findFirstFreeCustomRailPosition(src.modules);
      nextY = free.yMm;
    }
    return this.addCustomRail({
      xMm: src.xMm,
      yMm: nextY,
      modules: src.modules
    });
  }

  deleteCustomRail(railId) {
    const list = this.state.project.dinRails || [];
    const idx = list.findIndex(x => x.id === railId);
    if (idx === -1) return;
    this._pushHistory();
    list.splice(idx, 1);
    const removedDevIds = new Set(
      this.state.project.devices.filter(d => d.railId === railId).map(d => d.id)
    );
    this.state.project.devices = this.state.project.devices.filter(d => d.railId !== railId);
    this.state.project.busbars = (this.state.project.busbars || []).filter(b => b.railId !== railId);
    this.state.project.wires = this.state.project.wires.filter(
      w => !removedDevIds.has(w.fromDeviceId) && !removedDevIds.has(w.toDeviceId)
    );
    this.state.ui.selectedDeviceIds = this.state.ui.selectedDeviceIds.filter(id => !removedDevIds.has(id));
    if (this.state.ui.selectedRailId === railId) this.state.ui.selectedRailId = null;
    this.emit();
  }

  // ===== CABLE DUCTS (ПЕРФОКОРОБА ЩМП) =====
  nextDuctMark() {
    const used = new Set((this.state.project.cableDucts || []).map(d => d.mark));
    let n = 1;
    while (used.has(`КК${n}`)) n++;
    return `КК${n}`;
  }

  _buildDefaultShmpDucts(catalogId = 'duct-40x40') {
    const enc = this.state.project.enclosure;
    const layout = getEnclosureLayout(enc);
    const cat = DUCT_CATALOG.find(c => c.id === catalogId) || DUCT_CATALOG[2];
    const plateWMm = Math.round(layout.plateW / PX_PER_MM);
    const plateHMm = Math.round(layout.plateH / PX_PER_MM);
    const wMm = cat.widthMm;
    const rightX = Math.max(15 + wMm + 20, plateWMm - 15 - wMm);
    const vertLen = Math.max(120, plateHMm - 70);
    const ducts = [
      {
        id: makeUid('duct'),
        mark: 'КК1',
        catalogId: cat.id,
        brand: cat.brand,
        model: cat.model,
        article: cat.article,
        widthMm: cat.widthMm,
        depthMm: cat.depthMm,
        pricePerM: cat.pricePerM,
        orientation: 'v',
        xMm: 15,
        yMm: 35,
        lengthMm: vertLen
      },
      {
        id: makeUid('duct'),
        mark: 'КК2',
        catalogId: cat.id,
        brand: cat.brand,
        model: cat.model,
        article: cat.article,
        widthMm: cat.widthMm,
        depthMm: cat.depthMm,
        pricePerM: cat.pricePerM,
        orientation: 'v',
        xMm: rightX,
        yMm: 35,
        lengthMm: vertLen
      }
    ];
    if (layout.rows > 0) {
      const sepY = Math.round((layout.railY(layout.rows - 1) + DEVICE_H_PX + 20 - layout.plateY) / PX_PER_MM);
      if (sepY + wMm < plateHMm - 40) {
        ducts.push({
          id: makeUid('duct'),
          mark: 'КК3',
          catalogId: cat.id,
          brand: cat.brand,
          model: cat.model,
          article: cat.article,
          widthMm: cat.widthMm,
          depthMm: cat.depthMm,
          pricePerM: cat.pricePerM,
          orientation: 'h',
          xMm: 15 + wMm + 5,
          yMm: sepY,
          lengthMm: Math.max(120, rightX - (15 + wMm + 10))
        });
      }
    }
    return ducts;
  }

  _clampDuct(d) {
    const layout = getEnclosureLayout(this.state.project.enclosure);
    const plateWMm = layout.plateW / PX_PER_MM;
    const plateHMm = layout.plateH / PX_PER_MM;
    const isVert = d.orientation === 'v';
    const maxLen = Math.max(40, Math.round((isVert ? plateHMm : plateWMm) / 5) * 5);
    d.lengthMm = Math.max(40, Math.min(maxLen, Math.round((Number(d.lengthMm) || 300) / 5) * 5));
    const wMm = isVert ? (Number(d.widthMm) || 40) : d.lengthMm;
    const hMm = isVert ? d.lengthMm : (Number(d.widthMm) || 40);
    d.xMm = Math.max(0, Math.min(Math.max(0, plateWMm - wMm), Math.round((Number(d.xMm) || 0) / 5) * 5));
    d.yMm = Math.max(0, Math.min(Math.max(0, plateHMm - hMm), Math.round((Number(d.yMm) || 0) / 5) * 5));
  }

  addCableDuct({ catalogId = null, orientation = 'h', xMm = null, yMm = null, lengthMm = null, mark = null } = {}) {
    const cid = catalogId || this.state.project.enclosure.defaultDuctId || this.state.ui.ductDefaults?.catalogId || 'duct-40x40';
    const cat = DUCT_CATALOG.find(c => c.id === cid) || DUCT_CATALOG[2];
    const layout = getEnclosureLayout(this.state.project.enclosure);
    const plateWMm = layout.plateW / PX_PER_MM;
    const plateHMm = layout.plateH / PX_PER_MM;
    const orient = orientation === 'v' ? 'v' : 'h';
    const defLen = lengthMm !== null ? Number(lengthMm) : Number(this.state.ui.ductDefaults?.lengthMm || 350);

    this._pushHistory();
    if (!Array.isArray(this.state.project.cableDucts)) this.state.project.cableDucts = [];
    this.state.project.enclosure.showPerforatedDucts = true;

    const duct = {
      id: makeUid('duct'),
      mark: mark || this.nextDuctMark(),
      catalogId: cat.id,
      brand: cat.brand,
      model: cat.model,
      article: cat.article,
      widthMm: cat.widthMm,
      depthMm: cat.depthMm,
      pricePerM: cat.pricePerM,
      orientation: orient,
      xMm: xMm !== null ? Number(xMm) : (orient === 'v' ? 20 : Math.max(20, Math.round((plateWMm - defLen) / 2))),
      yMm: yMm !== null ? Number(yMm) : (orient === 'h' ? Math.max(30, Math.round(plateHMm * 0.48)) : 35),
      lengthMm: defLen
    };
    this._clampDuct(duct);

    this.state.project.cableDucts.push(duct);
    this.state.ui.selectedDuctId = duct.id;
    this.state.ui.selectedRailId = null;
    this.state.ui.selectedStdRow = null;
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.state.ui.selectedBusbarId = null;
    this.state.ui.selectedAnnotationId = null;
    this.emit();
    return duct;
  }

  moveCableDuct(ductId, newXMm, newYMm) {
    const d = (this.state.project.cableDucts || []).find(x => x.id === ductId);
    if (!d) return false;
    const prevX = d.xMm;
    const prevY = d.yMm;
    const layout = getEnclosureLayout(this.state.project.enclosure);
    const plateWMm = layout.plateW / PX_PER_MM;
    const plateHMm = layout.plateH / PX_PER_MM;
    const isVert = d.orientation === 'v';
    const wMm = isVert ? (Number(d.widthMm) || 40) : (Number(d.lengthMm) || 300);
    const hMm = isVert ? (Number(d.lengthMm) || 300) : (Number(d.widthMm) || 40);
    const nx = Math.max(0, Math.min(Math.max(0, plateWMm - wMm), Math.round(Number(newXMm) / 5) * 5));
    const ny = Math.max(0, Math.min(Math.max(0, plateHMm - hMm), Math.round(Number(newYMm) / 5) * 5));
    if (Math.abs((prevX || 0) - nx) < 0.5 && Math.abs((prevY || 0) - ny) < 0.5) return false;
    this._pushHistory();
    d.xMm = nx;
    d.yMm = ny;
    this.emit();
    return true;
  }

  updateCableDuct(ductId, patch) {
    const d = (this.state.project.cableDucts || []).find(x => x.id === ductId);
    if (!d) return;
    this._pushHistory();
    if (patch.catalogId) {
      const cat = DUCT_CATALOG.find(c => c.id === patch.catalogId);
      if (cat) {
        d.catalogId = cat.id;
        d.brand = cat.brand;
        d.model = cat.model;
        d.article = cat.article;
        d.widthMm = cat.widthMm;
        d.depthMm = cat.depthMm;
        d.pricePerM = cat.pricePerM;
      }
    }
    const { catalogId, ...rest } = patch;
    Object.assign(d, rest);
    this._clampDuct(d);
    this.emit();
  }

  applyDuctTypeToAll(catalogId) {
    const cat = DUCT_CATALOG.find(c => c.id === catalogId);
    if (!cat) return;
    this._pushHistory();
    this.state.project.enclosure.defaultDuctId = cat.id;
    this.state.project.enclosure.ductWidthMm = cat.widthMm;
    this.state.ui.ductDefaults.catalogId = cat.id;
    for (const d of (this.state.project.cableDucts || [])) {
      d.catalogId = cat.id;
      d.brand = cat.brand;
      d.model = cat.model;
      d.article = cat.article;
      d.widthMm = cat.widthMm;
      d.depthMm = cat.depthMm;
      d.pricePerM = cat.pricePerM;
      this._clampDuct(d);
    }
    this.emit();
  }

  generateDefaultShmpDucts(catalogId = null) {
    const cid = catalogId || this.state.project.enclosure.defaultDuctId || this.state.ui.ductDefaults?.catalogId || 'duct-40x40';
    this._pushHistory();
    this.state.project.enclosure.showPerforatedDucts = true;
    this.state.project.enclosure.defaultDuctId = cid;
    this.state.project.cableDucts = this._buildDefaultShmpDucts(cid);
    this.state.ui.selectedDuctId = null;
    this.emit();
  }

  duplicateCableDuct(ductId) {
    const src = (this.state.project.cableDucts || []).find(x => x.id === ductId);
    if (!src) return null;
    return this.addCableDuct({
      catalogId: src.catalogId,
      orientation: src.orientation,
      xMm: (Number(src.xMm) || 15) + (src.orientation === 'v' ? Number(src.widthMm) + 15 : 0),
      yMm: (Number(src.yMm) || 15) + (src.orientation === 'h' ? Number(src.widthMm) + 15 : 0),
      lengthMm: src.lengthMm
    });
  }

  deleteCableDuct(ductId) {
    const list = this.state.project.cableDucts || [];
    const idx = list.findIndex(x => x.id === ductId);
    if (idx === -1) return;
    this._pushHistory();
    list.splice(idx, 1);
    if (this.state.ui.selectedDuctId === ductId) this.state.ui.selectedDuctId = null;
    this.emit();
  }

  addAnnotation(x, y, text = 'Примечание') {
    this._pushHistory();
    const note = { id: makeUid('note'), x: Math.round(x), y: Math.round(y), text };
    if (!this.state.project.annotations) this.state.project.annotations = [];
    this.state.project.annotations.push(note);
    this.state.ui.selectedAnnotationId = note.id;
    this.state.ui.selectedDeviceIds = [];
    this.state.ui.selectedWireId = null;
    this.emit();
    return note;
  }

  updateAnnotation(id, patch) {
    const note = (this.state.project.annotations || []).find(a => a.id === id);
    if (!note) return;
    this._pushHistory();
    Object.assign(note, patch);
    this.emit();
  }

  deleteAnnotation(id) {
    const idx = (this.state.project.annotations || []).findIndex(a => a.id === id);
    if (idx === -1) return;
    this._pushHistory();
    this.state.project.annotations.splice(idx, 1);
    if (this.state.ui.selectedAnnotationId === id) this.state.ui.selectedAnnotationId = null;
    this.emit();
  }

  _ensureShmpHeightForRails() {
    const enc = this.state.project.enclosure;
    if (enc.enclosureType !== 'shmp') return;
    const layout = getEnclosureLayout(enc);
    const neededMm = Math.ceil((layout.height / PX_PER_MM) / 10) * 10;
    if (neededMm > (Number(enc.heightMm) || 650)) {
      enc.heightMm = neededMm;
    }
  }

  _normalizeRailOffsets(offsets, layout) {
    const minGapPx = DEVICE_H_PX + 20;
    for (let k = 1; k < layout.rows; k++) {
      const prevY = layout.topMarginPx + (k - 1) * layout.railPitchPx + offsets[k - 1] * PX_PER_MM;
      const curY = layout.topMarginPx + k * layout.railPitchPx + offsets[k] * PX_PER_MM;
      if (curY < prevY + minGapPx) {
        const reqY = prevY + minGapPx;
        offsets[k] = Math.ceil((reqY - (layout.topMarginPx + k * layout.railPitchPx)) / PX_PER_MM / 5) * 5;
      }
    }
    return offsets;
  }

  moveStdRail(row, deltaMm, { cascade = true } = {}) {
    const enc = this.state.project.enclosure;
    const layout = getEnclosureLayout(enc);
    if (row < 0 || row >= layout.rows) return false;

    const stepDeltaMm = Math.round(Number(deltaMm) / 5) * 5;
    if (stepDeltaMm === 0) return false;

    const minGapPx = DEVICE_H_PX + 20;
    const minY = row === 0 ? 110 : layout.railY(row - 1) + minGapPx;
    const curY = layout.railY(row);
    const targetY = Math.max(minY, curY + stepDeltaMm * PX_PER_MM);
    const newOffMm = Math.round((targetY - (layout.topMarginPx + row * layout.railPitchPx)) / PX_PER_MM / 5) * 5;

    const prevOffsets = Array.from({ length: layout.rows }, (_, i) => Number(enc.railOffsetsMm?.[i]) || 0);
    const nextOffsets = [...prevOffsets];
    nextOffsets[row] = newOffMm;

    if (cascade) {
      for (let k = row + 1; k < layout.rows; k++) {
        const prevY = layout.topMarginPx + (k - 1) * layout.railPitchPx + nextOffsets[k - 1] * PX_PER_MM;
        const curKY = layout.topMarginPx + k * layout.railPitchPx + nextOffsets[k] * PX_PER_MM;
        if (curKY < prevY + minGapPx) {
          const reqY = prevY + minGapPx;
          nextOffsets[k] = Math.ceil((reqY - (layout.topMarginPx + k * layout.railPitchPx)) / PX_PER_MM / 5) * 5;
        }
      }
    }

    const changed = nextOffsets.some((v, i) => v !== prevOffsets[i]);
    if (!changed) return false;

    this._pushHistory();
    enc.railOffsetsMm = nextOffsets;
    this._ensureShmpHeightForRails();
    this.emit();
    return true;
  }

  shiftStdRailsFrom(startRow, deltaMm) {
    const enc = this.state.project.enclosure;
    const layout = getEnclosureLayout(enc);
    if (startRow < 0 || startRow >= layout.rows) return false;

    const stepDeltaMm = Math.round(Number(deltaMm) / 5) * 5;
    if (stepDeltaMm === 0) return false;

    const minGapPx = DEVICE_H_PX + 20;
    const minY = startRow === 0 ? 110 : layout.railY(startRow - 1) + minGapPx;
    const curY = layout.railY(startRow);
    const clampedTargetY = Math.max(minY, curY + stepDeltaMm * PX_PER_MM);
    const appliedDeltaMm = Math.round(((clampedTargetY - curY) / PX_PER_MM) / 5) * 5;
    if (appliedDeltaMm === 0) return false;

    const prevOffsets = Array.from({ length: layout.rows }, (_, i) => Number(enc.railOffsetsMm?.[i]) || 0);
    const nextOffsets = [...prevOffsets];
    for (let k = startRow; k < layout.rows; k++) {
      nextOffsets[k] = prevOffsets[k] + appliedDeltaMm;
    }
    this._normalizeRailOffsets(nextOffsets, layout);

    const changed = nextOffsets.some((v, i) => v !== prevOffsets[i]);
    if (!changed) return false;

    this._pushHistory();
    enc.railOffsetsMm = nextOffsets;
    this._ensureShmpHeightForRails();
    this.emit();
    return true;
  }

  shiftAllRails(deltaMm) {
    const step = Math.round(Number(deltaMm) / 5) * 5;
    if (step === 0) return false;

    const enc = this.state.project.enclosure;
    const layout = getEnclosureLayout(enc);
    const curTopMm = Math.max(67, Number(enc.topMarginMm) || 67);
    const nextTopMm = Math.max(67, Math.min(400, curTopMm + step));
    const appliedDelta = nextTopMm - curTopMm;

    if (appliedDelta === 0) {
      if (step < 0 && Array.isArray(enc.railOffsetsMm) && enc.railOffsetsMm.some(v => (Number(v) || 0) > 0)) {
        const prevOffsets = Array.from({ length: layout.rows }, (_, i) => Number(enc.railOffsetsMm?.[i]) || 0);
        const nextOffsets = prevOffsets.map(v => Math.max(0, v + step));
        this._normalizeRailOffsets(nextOffsets, layout);
        if (nextOffsets.some((v, i) => v !== prevOffsets[i])) {
          this._pushHistory();
          enc.railOffsetsMm = nextOffsets;
          this.emit();
          return true;
        }
      }
      return false;
    }

    this._pushHistory();
    enc.topMarginMm = nextTopMm;
    for (const r of (this.state.project.dinRails || [])) {
      r.yMm = Math.max(0, Math.round(((Number(r.yMm) || 0) + appliedDelta) / 5) * 5);
    }
    this._ensureShmpHeightForRails();
    const updatedLayout = getEnclosureLayout(enc);
    const maxH = updatedLayout.plateH / PX_PER_MM;
    for (const r of (this.state.project.dinRails || [])) {
      r.yMm = Math.max(0, Math.min(Math.max(0, maxH - DEVICE_H_MM), Number(r.yMm) || 20));
    }
    this.emit();
    return true;
  }

  resetStdRailOffsets(row = null) {
    const enc = this.state.project.enclosure;
    const layout = getEnclosureLayout(enc);
    this._pushHistory();
    if (row === null || row === undefined) {
      enc.railOffsetsMm = [];
      enc.topMarginMm = 52;
    } else if (Array.isArray(enc.railOffsetsMm)) {
      const nextOffsets = Array.from({ length: layout.rows }, (_, i) => Number(enc.railOffsetsMm?.[i]) || 0);
      if (row >= 0 && row < nextOffsets.length) {
        nextOffsets[row] = 0;
        this._normalizeRailOffsets(nextOffsets, layout);
        enc.railOffsetsMm = nextOffsets;
      }
    }
    this.emit();
  }

  autoRouteWiresInDucts({ toggle = false } = {}) {
    const enc = this.state.project.enclosure;
    const ducts = this.state.project.cableDucts || [];
    const hasDucts = enc.showPerforatedDucts !== false && ducts.length > 0;
    if (!hasDucts) {
      return { ok: false, reason: 'no_ducts' };
    }

    const wires = this.state.project.wires || [];
    const hasManualOverrides = wires.some(
      w => (w.ductSide && w.ductSide !== 'auto') || (Number(w.offset) || 0) !== 0
    );

    if (toggle && enc.routeWiresInDucts && !hasManualOverrides) {
      this._pushHistory();
      enc.routeWiresInDucts = false;
      this.emit();
      return { ok: true, enabled: false };
    }

    this._pushHistory();
    enc.routeWiresInDucts = true;
    for (const w of wires) {
      w.ductSide = 'auto';
      w.offset = 0;
    }
    this.emit();
    return { ok: true, enabled: true, wireCount: wires.length };
  }

  updateProjectMeta(patch) {
    this._pushHistory();
    Object.assign(this.state.project, patch);
    this.emit();
  }

  updateEnclosure(patch) {
    this._pushHistory();
    Object.assign(this.state.project.enclosure, patch);
    // Clamp devices, custom rails, cable ducts, and busbars if dimensions shrunk
    const enc = this.state.project.enclosure;
    const layout = getEnclosureLayout(enc);
    const maxW = layout.plateW / PX_PER_MM;
    const maxH = layout.plateH / PX_PER_MM;

    if (Array.isArray(enc.railOffsetsMm) && enc.railOffsetsMm.length > layout.rows) {
      enc.railOffsetsMm = enc.railOffsetsMm.slice(0, layout.rows);
    }
    if (this.state.ui.selectedStdRow !== null && this.state.ui.selectedStdRow >= layout.rows) {
      this.state.ui.selectedStdRow = null;
    }

    for (const r of (this.state.project.dinRails || [])) {
      const rw = (Number(r.modules) || 12) * MODULE_MM;
      r.xMm = Math.max(0, Math.min(Math.max(0, maxW - rw), Number(r.xMm) || 20));
      r.yMm = Math.max(0, Math.min(Math.max(0, maxH - DEVICE_H_MM), Number(r.yMm) || 20));
    }
    for (const d of (this.state.project.cableDucts || [])) {
      this._clampDuct(d);
    }

    for (const d of this.state.project.devices) {
      if (d.mountZone === 'plate') {
        d.xMm = Math.max(0, Math.min(maxW - (Number(d.widthMm) || 80), Number(d.xMm) || 20));
        d.yMm = Math.max(0, Math.min(maxH - (Number(d.heightMm) || 120), Number(d.yMm) || 20));
      } else if (d.mountZone === 'top') {
        d.row = -1;
        if (d.slot + d.modules > enc.modulesPerRow) d.slot = Math.max(0, enc.modulesPerRow - d.modules);
      } else if (d.mountZone === 'bottom') {
        d.row = enc.rows;
        if (d.slot + d.modules > enc.modulesPerRow) d.slot = Math.max(0, enc.modulesPerRow - d.modules);
      } else if (d.railId) {
        const rail = getRailGeom(this.state.project, -1, d.railId);
        if (rail && d.slot + d.modules > rail.modules) {
          d.slot = Math.max(0, rail.modules - d.modules);
        }
      } else if (enc.rows > 0) {
        if (d.row >= enc.rows) d.row = enc.rows - 1;
        if (d.row < 0) d.row = 0;
        if (d.slot + d.modules > enc.modulesPerRow) {
          d.slot = Math.max(0, enc.modulesPerRow - d.modules);
        }
      }
    }
    for (const b of (this.state.project.busbars || [])) {
      if (b.railId) {
        const rail = getRailGeom(this.state.project, -1, b.railId);
        if (rail) {
          if (b.startSlot >= rail.modules) b.startSlot = Math.max(0, rail.modules - 1);
          if (b.startSlot + b.modules > rail.modules) b.modules = Math.max(1, rail.modules - b.startSlot);
        }
      } else if (enc.rows > 0) {
        if (b.row >= enc.rows) b.row = enc.rows - 1;
        if (b.row < 0) b.row = 0;
        if (b.startSlot >= enc.modulesPerRow) b.startSlot = Math.max(0, enc.modulesPerRow - 1);
        if (b.startSlot + b.modules > enc.modulesPerRow) {
          b.modules = Math.max(1, enc.modulesPerRow - b.startSlot);
        }
      }
    }
    this.emit();
  }

  updateRates(patch) {
    this._pushHistory();
    this.state.project.rates = { ...DEFAULT_RATES, ...(this.state.project.rates || {}), ...patch };
    this.emit();
  }

  loadTemplate(templateId) {
    const tpl = TEMPLATES.find(t => t.id === templateId);
    if (!tpl) return;
    this.historyPast = [];
    this.historyFuture = [];
    this.state.project = tpl.create();
    this.state.project.id = makeUid('proj');
    this.state.dirty = true;
    this.clearSelection();
  }

  createEmptyProject(name = 'Новый электрощит', preset = null) {
    const now = new Date().toISOString();
    this.historyPast = [];
    this.historyFuture = [];
    this.state.project = {
      id: makeUid('proj'),
      name,
      description: '',
      createdAt: now,
      updatedAt: now,
      enclosure: {
        name: preset ? preset.name : 'ЩРН-36 (3×12M)',
        ip: preset ? preset.ip : 'IP41',
        rows: preset ? preset.rows : 3,
        modulesPerRow: preset ? preset.modulesPerRow : 12,
        railPitchMm: preset ? preset.railPitchMm : 155,
        sideChannelMm: preset ? preset.sideChannelMm : 55,
        topMarginMm: 52,
        bottomMarginMm: 52,
        plastronMode: false,
        showDoorFrame: true,
        enclosurePrice: preset ? preset.price : 5400
      },
      rates: { ...DEFAULT_RATES },
      devices: [],
      dinRails: [],
      cableDucts: [],
      busbars: [],
      wires: [],
      annotations: []
    };
    this.state.dirty = true;
    this.clearSelection();
  }

  // ===== SETTINGS =====
  _loadSettingsLocal() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  async loadSettings() {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === 'object' && Object.keys(data).length > 0) {
          this.state.settings = { ...DEFAULT_SETTINGS, ...data };
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.state.settings));
          this.emit();
        }
      }
    } catch {
      // keep local
    }
  }

  async updateSettings(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.state.settings));
    this.emit();
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.state.settings, null, 2)
      });
    } catch {
      // offline fallback already saved
    }
  }

  async resetSettings() {
    await this.updateSettings({ ...DEFAULT_SETTINGS });
  }

  // ===== CUSTOM CATALOG =====
  _loadCustomCatalogLocal() {
    try {
      const raw = localStorage.getItem(CUSTOM_CAT_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  async loadCustomCatalog() {
    try {
      const res = await fetch('/api/catalog');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          this.state.customCatalog = data;
          localStorage.setItem(CUSTOM_CAT_KEY, JSON.stringify(data));
          this.emit();
        }
      }
    } catch {
      // keep local
    }
  }

  async addCustomCatalogItems(newItems) {
    this.state.customCatalog = [...this.state.customCatalog, ...newItems];
    localStorage.setItem(CUSTOM_CAT_KEY, JSON.stringify(this.state.customCatalog));
    this.emit();
    try {
      await fetch('/api/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.state.customCatalog)
      });
    } catch {
      // offline fallback already saved
    }
  }

  // ===== SERVER & LOCAL PERSISTENCE =====
  async loadProjectList() {
    const localItems = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(STORAGE_PREFIX)) {
        try {
          const p = JSON.parse(localStorage.getItem(k));
          localItems.push({
            id: p.id,
            name: p.name,
            updatedAt: p.updatedAt,
            rows: p.enclosure?.rows || 0,
            modulesPerRow: p.enclosure?.modulesPerRow || 0,
            deviceCount: (p.devices || []).length,
            wireCount: (p.wires || []).length
          });
        } catch {}
      }
    }

    try {
      const res = await fetch('/api/projects');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const serverItems = await res.json();
      this.state.serverOnline = true;
      const byId = new Map();
      for (const item of localItems) byId.set(item.id, item);
      for (const item of serverItems) byId.set(item.id, item);
      this.state.projectList = Array.from(byId.values()).sort(
        (a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
      );
    } catch {
      this.state.serverOnline = false;
      this.state.projectList = localItems;
    }
    this.emit();
    return this.state.projectList;
  }

  async saveProject() {
    const proj = this.state.project;
    if (!proj.id || !/^[a-zA-Z0-9_-]+$/.test(proj.id)) {
      proj.id = makeUid('proj');
    }
    proj.updatedAt = new Date().toISOString();
    const json = JSON.stringify(proj, null, 2);
    localStorage.setItem(STORAGE_PREFIX + proj.id, json);

    let savedOnServer = false;
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: json
      });
      if (res.ok) {
        savedOnServer = true;
        this.state.serverOnline = true;
      }
    } catch {
      this.state.serverOnline = false;
    }

    this.state.dirty = false;
    this.state.lastSavedAt = new Date().toLocaleTimeString('ru-RU');
    await this.loadProjectList();
    return savedOnServer;
  }

  async openProject(id) {
    let loaded = null;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`);
      if (res.ok) {
        loaded = await res.json();
        this.state.serverOnline = true;
      }
    } catch {
      this.state.serverOnline = false;
    }

    if (!loaded) {
      const raw = localStorage.getItem(STORAGE_PREFIX + id);
      if (raw) loaded = JSON.parse(raw);
    }
    if (!loaded) throw new Error('Проект не найден');

    this.historyPast = [];
    this.historyFuture = [];
    this.state.project = loaded;
    this.state.dirty = false;
    this.clearSelection();
  }

  async deleteProjectById(id) {
    localStorage.removeItem(STORAGE_PREFIX + id);
    try {
      await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {}
    await this.loadProjectList();
  }

  importProjectJson(obj) {
    if (!obj || !obj.enclosure || !Array.isArray(obj.devices)) {
      throw new Error('Некорректный формат JSON проекта');
    }
    this.historyPast = [];
    this.historyFuture = [];
    obj.id = obj.id && /^[a-zA-Z0-9_-]+$/.test(obj.id) ? obj.id : makeUid('proj');
    obj.updatedAt = new Date().toISOString();
    this.state.project = obj;
    this.state.dirty = true;
    this.clearSelection();
  }
}

export const store = new AppStore();
