import {
  CATEGORIES,
  DEFAULT_RATES,
  DEFAULT_VFD_IO,
  DUCT_CATALOG,
  ENCLOSURE_PRESETS,
  SHMP_PRESETS,
  WIRE_GRADES,
  WIRE_NETS,
  WIRE_SECTIONS
} from './catalog.js';
import { TEMPLATES } from './templates.js';
import { MODULE_MM, PX_PER_MM, computeConsumables, getAllRails, getEnclosureLayout, getTerminalMaxWires, inferNetFromPole, isBreakerDevice, routeAllWires, runElectricalDRC } from './router.js';
import { formatMoney, fromDisplayMoney, getCurrencySymbol, toDisplayMoney } from './settings.js';
import { store } from './state.js';
import { escXml } from './deviceRenderer.js';

function fmtMoney(n) {
  return formatMoney(n, store.state.settings);
}

export class SidePanels {
  constructor(leftEl, rightEl, onRequestCanvasRender, onFitView, onOpenCustomModal, onImportCsv) {
    this.leftEl = leftEl;
    this.rightEl = rightEl;
    this.onRequestCanvasRender = onRequestCanvasRender;
    this.onFitView = onFitView;
    this.onOpenCustomModal = onOpenCustomModal;
    this.onImportCsv = onImportCsv;
    this.lastRightKey = null;
    this.lastLeftTab = null;
    this.rightEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
        e.preventDefault();
        e.target.blur();
      }
    });
  }

  renderLeft(force = false) {
    const { ui, project } = store.state;
    if (!force && this.lastLeftTab === ui.leftTab && this.leftEl.querySelector('#catalog-list') && ui.leftTab === 'catalog') {
      this._renderCatalogListOnly();
      return;
    }
    this.lastLeftTab = ui.leftTab;

    const tabsHtml = `
      <div class="panel-tabs">
        <button class="panel-tab ${ui.leftTab === 'catalog' ? 'active' : ''}" data-left-tab="catalog">Оборудование</button>
        <button class="panel-tab ${ui.leftTab === 'enclosure' ? 'active' : ''}" data-left-tab="enclosure">Корпус</button>
        <button class="panel-tab ${ui.leftTab === 'templates' ? 'active' : ''}" data-left-tab="templates">Шаблоны</button>
      </div>
    `;

    let bodyHtml = '';
    if (ui.leftTab === 'catalog') {
      const items = store.getAllCatalogItems();
      const brandCounts = new Map();
      for (const i of items) {
        brandCounts.set(i.brand, (brandCounts.get(i.brand) || 0) + 1);
      }
      const brands = Array.from(brandCounts.keys()).sort((a, b) => (brandCounts.get(b) - brandCounts.get(a)) || a.localeCompare(b));

      bodyHtml = `
        <div class="panel-section">
          <div class="search-row">
            <input id="catalog-search" type="search" class="input" placeholder="Поиск: АВ, УЗО, Chint, шина..." value="${escXml(ui.searchQuery)}">
          </div>
          <div class="chip-row" id="category-chips">
            ${CATEGORIES.map(c => `
              <button class="chip ${ui.categoryFilter === c.id ? 'active' : ''}" data-cat="${c.id}">${c.label}</button>
            `).join('')}
          </div>
          <div class="row-between" style="margin-top:8px; gap:6px;">
            <select id="brand-filter" class="input input-sm">
              <option value="all">Все бренды (${items.length})</option>
              ${brands.map(b => `<option value="${escXml(b)}" ${ui.brandFilter === b ? 'selected' : ''}>${escXml(b)} (${brandCounts.get(b)})</option>`).join('')}
            </select>
            <button id="btn-custom-device" class="btn btn-sm btn-secondary" title="Создать свой аппарат">+ Свой</button>
            <button id="btn-import-csv" class="btn btn-sm btn-ghost" title="Импорт CSV">CSV</button>
          </div>
        </div>
        <div class="catalog-list" id="catalog-list"></div>
      `;
    } else if (ui.leftTab === 'enclosure') {
      const enc = project.enclosure;
      const isShmp = enc.enclosureType === 'shmp';
      const presets = isShmp ? SHMP_PRESETS : ENCLOSURE_PRESETS;
      const layers = ui.layers;
      bodyHtml = `
        <div class="panel-scroll">
          <div class="panel-group">
            <div class="group-title">Тип корпуса</div>
            <div class="field-grid-2" style="margin-bottom:8px;">
              <button class="btn btn-sm ${!isShmp ? 'btn-primary' : 'btn-secondary'}" data-enc-type="shrn">ЩРН (модульный)</button>
              <button class="btn btn-sm ${isShmp ? 'btn-primary' : 'btn-secondary'}" data-enc-type="shmp">ЩМП (монт. панель)</button>
            </div>
            <div class="group-title">${isShmp ? 'Типовые корпуса ЩМП' : 'Типовые корпуса ЩРН'}</div>
            <div class="preset-grid">
              ${presets.map(p => `
                <button class="preset-btn ${enc.name === p.name ? 'active' : ''}" data-preset-id="${p.id}">
                  <strong>${escXml(p.name)}</strong>
                  <span>${p.ip} • ${fmtMoney(p.price)}</span>
                </button>
              `).join('')}
            </div>
          </div>

          <div class="panel-group">
            <div class="group-title">Параметры щита</div>
            <label class="field"><span>Модель корпуса</span>
              <input class="input" data-enc-field="name" value="${escXml(enc.name)}">
            </label>
            <div class="field-grid-2">
              <label class="field"><span>Степень защиты</span>
                <input class="input" data-enc-field="ip" value="${escXml(enc.ip || (isShmp ? 'IP54' : 'IP41'))}">
              </label>
              <label class="field"><span>Цена корпуса, ${escXml(getCurrencySymbol(store.state.settings))}</span>
                <input class="input" type="number" min="0" step="any" data-enc-num="enclosurePrice" value="${toDisplayMoney(enc.enclosurePrice || 0, store.state.settings)}">
              </label>
            </div>
            ${isShmp ? `
              <div class="field-grid-3">
                <label class="field"><span>Высота, мм</span>
                  <input class="input" type="number" min="300" max="2000" step="10" data-enc-num="heightMm" value="${enc.heightMm || 650}">
                </label>
                <label class="field"><span>Ширина, мм</span>
                  <input class="input" type="number" min="250" max="1500" step="10" data-enc-num="widthMm" value="${enc.widthMm || 500}">
                </label>
                <label class="field"><span>Глубина, мм</span>
                  <input class="input" type="number" min="150" max="600" step="10" data-enc-num="depthMm" value="${enc.depthMm || 220}">
                </label>
              </div>
              <div class="field-grid-2">
                <label class="field"><span>Кабель-канал по умолчанию</span>
                  <select class="input" id="shmp-default-duct">
                    ${DUCT_CATALOG.map(d => `<option value="${d.id}" ${(enc.defaultDuctId || 'duct-40x40') === d.id ? 'selected' : ''}>${escXml(d.brand)} ${d.widthMm}×${d.depthMm} (${fmtMoney(d.pricePerM)}/м)</option>`).join('')}
                  </select>
                </label>
                <label class="field"><span>DIN-реек сверху (0..6)</span>
                  <input class="input" type="number" min="0" max="6" data-enc-num="rows" value="${enc.rows ?? 2}">
                </label>
              </div>
              <div class="field-grid-2" style="margin-bottom:6px;">
                <button class="btn btn-sm btn-secondary" id="btn-apply-duct-all">Применить ко всем коробам</button>
                <button class="btn btn-sm btn-secondary" id="btn-shmp-gen-ducts">Авторамка коробов</button>
              </div>
              <button class="btn btn-sm btn-primary btn-block" id="btn-route-wires-ducts" style="margin-bottom:6px;">Уложить провода в короб</button>
              <label class="check-row"><input type="checkbox" data-enc-bool="showPerforatedDucts" ${enc.showPerforatedDucts !== false ? 'checked' : ''}><span>Перфорированные кабель-каналы</span></label>
              <label class="check-row"><input type="checkbox" data-enc-bool="routeWiresInDucts" ${enc.routeWiresInDucts ? 'checked' : ''}><span>Автоукладка проводов в перфокороба</span></label>
            ` : `
              <div class="field-grid-2">
                <label class="field"><span>Рядов (DIN-реек)</span>
                  <input class="input" type="number" min="1" max="8" data-enc-num="rows" value="${enc.rows}">
                </label>
                <label class="field"><span>Модулей в ряду</span>
                  <input class="input" type="number" min="6" max="36" data-enc-num="modulesPerRow" value="${enc.modulesPerRow}">
                </label>
              </div>
            `}
            <div class="field-grid-2">
              <label class="field"><span>Модулей в ряду</span>
                <input class="input" type="number" min="6" max="36" data-enc-num="modulesPerRow" value="${enc.modulesPerRow}">
              </label>
              <label class="field"><span>Шаг реек, мм</span>
                <input class="input" type="number" min="120" max="240" step="5" data-enc-num="railPitchMm" value="${enc.railPitchMm}">
              </label>
            </div>
            <div class="field-grid-2">
              <label class="field"><span>Боковой каб. канал, мм</span>
                <input class="input" type="number" min="25" max="120" step="5" data-enc-num="sideChannelMm" value="${enc.sideChannelMm}">
              </label>
              <label class="field"><span>Отступ реек сверху, мм</span>
                <input class="input" type="number" min="67" max="400" step="5" data-enc-num="topMarginMm" value="${Math.max(67, Number(enc.topMarginMm) || 67)}">
              </label>
            </div>
            <div class="field-grid-2" style="margin-top:6px;">
              <button class="btn btn-sm btn-secondary" id="btn-shift-rails-down" title="Сдвинуть все DIN-рейки вниз (чтобы освободить место под верхний короб)">↓ Рейки вниз (+25 мм)</button>
              <button class="btn btn-sm btn-secondary" id="btn-shift-rails-up" title="Поднять все DIN-рейки вверх">↑ Рейки вверх (−25 мм)</button>
            </div>
          </div>

          <div class="panel-group">
            <div class="group-title">Слои и отображение</div>
            <label class="check-row"><input type="checkbox" data-layer="wires" ${layers.wires ? 'checked' : ''}><span>Провода и трассы</span></label>
            <label class="check-row"><input type="checkbox" data-layer="wireMarks" ${layers.wireMarks ? 'checked' : ''}><span>Маркировка проводов (W01)</span></label>
            <label class="check-row"><input type="checkbox" data-layer="labels" ${layers.labels ? 'checked' : ''}><span>Подписи аппаратов</span></label>
            <label class="check-row"><input type="checkbox" data-layer="terminals" ${layers.terminals ? 'checked' : ''}><span>Точки клемм</span></label>
            <label class="check-row"><input type="checkbox" data-layer="grid" ${layers.grid ? 'checked' : ''}><span>Сетка модулей (1M)</span></label>
            <label class="check-row"><input type="checkbox" data-layer="plastron" ${layers.plastron ? 'checked' : ''}><span>Вид с пластроном (лицевая панель)</span></label>
            <label class="check-row"><input type="checkbox" data-enc-bool="showDoorFrame" ${enc.showDoorFrame !== false ? 'checked' : ''}><span>Рамка корпуса</span></label>
          </div>

          ${isShmp ? `
            <div class="panel-group">
              <div class="group-title">Элементы монтажной панели ЩМП</div>
              <div class="preset-grid">
                <button class="btn btn-sm btn-primary" id="btn-shmp-add-rail">+ DIN-рейка на панель</button>
                <button class="btn btn-sm btn-secondary" id="btn-shmp-add-duct-h">+ Перфокороб (гориз.)</button>
                <button class="btn btn-sm btn-secondary" id="btn-shmp-add-duct-v">+ Перфокороб (верт.)</button>
              </div>
              <p class="muted-hint" style="margin-top:6px;">Выберите элемент и кликните/протяните по монтажной панели. Длина и модель меняются в правом инспекторе.</p>
            </div>
          ` : ''}

          <div class="panel-group">
            <div class="group-title">Корпусные шины N и PE (верх / низ щита)</div>
            <label class="field"><span>Размер шины</span>
              <select class="input input-sm" id="cab-bus-holes-sel">
                <option value="8">8 отверстий (4M)</option>
                <option value="12" selected>12 отверстий (6M)</option>
                <option value="18">18 отверстий (9M)</option>
              </select>
            </label>
            <div class="preset-grid">
              <button class="btn btn-sm btn-secondary" data-quick-cab="N:top">+ Шина N (вверху)</button>
              <button class="btn btn-sm btn-secondary" data-quick-cab="PE:top">+ Шина PE (вверху)</button>
              <button class="btn btn-sm btn-secondary" data-quick-cab="N:bottom">+ Шина N (внизу)</button>
              <button class="btn btn-sm btn-secondary" data-quick-cab="PE:bottom">+ Шина PE (внизу)</button>
            </div>
          </div>
        </div>
      `;
    } else if (ui.leftTab === 'templates') {
      bodyHtml = `
        <div class="panel-scroll">
          <div class="panel-group">
            <div class="group-title">Готовые предсобранные щиты</div>
            <p class="muted-hint">Загрузите шаблон с расставленной автоматикой и разведёнными проводами для быстрого старта.</p>
            <div class="template-list">
              ${TEMPLATES.map(t => `
                <div class="template-card">
                  <div class="template-title">${escXml(t.title)}</div>
                  <div class="template-sub">${escXml(t.subtitle)}</div>
                  <button class="btn btn-sm btn-primary" data-load-template="${t.id}">Открыть шаблон</button>
                </div>
              `).join('')}
            </div>
          </div>
          <div class="panel-group">
            <div class="group-title">Новый пустой щит</div>
            <button class="btn btn-secondary btn-block" id="btn-empty-shield">Создать пустой щит (3×12M)</button>
          </div>
        </div>
      `;
    }

    this.leftEl.innerHTML = tabsHtml + bodyHtml;
    this._bindLeftEvents();
    if (ui.leftTab === 'catalog') this._renderCatalogListOnly();
  }

  _renderCatalogListOnly() {
    const listEl = this.leftEl.querySelector('#catalog-list');
    if (!listEl) return;
    const { ui } = store.state;
    const q = (ui.searchQuery || '').trim().toLowerCase();

    const filtered = store.getAllCatalogItems().filter(item => {
      if (ui.categoryFilter !== 'all' && item.category !== ui.categoryFilter) return false;
      if (ui.brandFilter !== 'all' && item.brand !== ui.brandFilter) return false;
      if (q) {
        const hay = `${item.name} ${item.brand} ${item.model} ${item.article} ${item.rating} ${item.shortLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-msg">Ничего не найдено по фильтру.</div>`;
      return;
    }

    const badgeColor = {
      mcb: '#3b82f6',
      rcd: '#0284c7',
      relay: '#f59e0b',
      dist: '#10b981',
      terminals: '#0d9488',
      power: '#ec4899',
      smart: '#8b5cf6',
      meter: '#14b8a6',
      industrial: '#475569'
    };

    listEl.innerHTML = filtered.map(item => {
      const badgeBg = item.isBusbar
        ? '#d97706'
        : item.isCabinetBus
          ? (item.poleType === 'PE' ? '#16a34a' : '#2563eb')
          : item.isCustomRail
            ? '#0f766e'
            : item.isCableDuct
              ? '#334155'
              : (badgeColor[item.category] || '#64748b');
      const badgeTxt = item.isBusbar
        ? `${item.busbarPoles || 3}P`
        : item.isCabinetBus
          ? `${item.poleType}${item.holes}`
          : item.isCustomRail
            ? `DIN ${item.modules}M`
            : item.isCableDuct
              ? `${item.widthMm}×${item.depthMm}`
              : item.isPlateDevice
                ? 'ЩМП'
                : (item.category === 'terminals' && item.widthMm)
                  ? `${item.widthMm}мм`
                  : `${item.modules}M`;
      const addTitle = item.isBusbar
        ? 'Установить шину-гребёнку сверху ряда'
        : item.isCabinetBus
          ? 'Установить шину вверху/внизу щита'
          : item.isCustomRail
            ? 'Установить DIN-рейку на монтажную панель ЩМП'
            : item.isCableDuct
              ? 'Установить перфокороб на монтажную панель ЩМП'
              : item.isPlateDevice
                ? 'Установить на монтажную панель ЩМП'
                : 'Добавить на первую свободную рейку';
      const dimMeta = ((item.category === 'terminals' || item.isPlateDevice) && item.widthMm)
        ? ` • ${item.widthMm}×${item.heightMm}${item.depthMm ? `×${item.depthMm}` : ''}мм`
        : '';
      return `
      <div class="catalog-card" draggable="true" data-catalog-id="${escXml(item.id)}">
        <div class="cat-badge" style="background:${badgeBg}${badgeTxt.length > 4 ? ';font-size:9px' : ''}">${badgeTxt}</div>
        <div class="cat-info">
          <div class="cat-name">${escXml(item.name)}</div>
          <div class="cat-meta">${escXml(item.brand)} • ${escXml(item.model)}${dimMeta} • <strong>${fmtMoney(item.price)}${item.isCableDuct ? '/м' : ''}</strong></div>
        </div>
        <button class="btn-add-dev" data-add-catalog="${escXml(item.id)}" title="${addTitle}">+</button>
      </div>`;
    }).join('');

    listEl.querySelectorAll('.catalog-card').forEach(card => {
      card.addEventListener('dragstart', (e) => {
        const cid = card.dataset.catalogId;
        window.__draggingCatalogId = cid;
        e.dataTransfer?.setData('text/plain', cid);
      });
      card.addEventListener('dragend', () => {
        window.__draggingCatalogId = null;
      });
    });

    listEl.querySelectorAll('[data-add-catalog]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const cid = btn.dataset.addCatalog;
        const item = store.getAllCatalogItems().find(c => c.id === cid);
        if (item?.isCustomRail) {
          if (store.state.project.enclosure.enclosureType !== 'shmp') {
            if (!confirm('Свободные DIN-рейки размещаются на монтажной панели ЩМП. Переключить корпус на ЩМП?')) return;
            store.setEnclosureType('shmp');
          }
          store.addCustomRail({ modules: item.modules });
          return;
        }
        if (item?.isCableDuct) {
          if (store.state.project.enclosure.enclosureType !== 'shmp') {
            if (!confirm('Перфорированные кабель-каналы устанавливаются в корпусе ЩМП. Переключить корпус на ЩМП?')) return;
            store.setEnclosureType('shmp');
          }
          store.addCableDuct({
            catalogId: item.ductCatalogId,
            orientation: store.state.ui.ductDefaults?.orientation || 'h',
            lengthMm: item.defaultLengthMm || 300
          });
          return;
        }
        if (item?.isBusbar) {
          store.addBusbarFromCatalog(cid);
          return;
        }
        const added = store.addDeviceFromCatalog(cid);
        if (!added) {
          alert('На DIN-рейках нет свободного места для этого модуля. Увеличьте размер щита во вкладке «Корпус».');
        }
      });
    });
  }

  _bindLeftEvents() {
    this.leftEl.querySelectorAll('[data-left-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        store.setUI({ leftTab: btn.dataset.leftTab });
      });
    });

    const searchInput = this.leftEl.querySelector('#catalog-search');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        store.state.ui.searchQuery = searchInput.value;
        this._renderCatalogListOnly();
      });
    }

    this.leftEl.querySelectorAll('[data-cat]').forEach(chip => {
      chip.addEventListener('click', () => {
        store.state.ui.categoryFilter = chip.dataset.cat;
        this.leftEl.querySelectorAll('[data-cat]').forEach(c => c.classList.toggle('active', c === chip));
        this._renderCatalogListOnly();
      });
    });

    const brandSel = this.leftEl.querySelector('#brand-filter');
    if (brandSel) {
      brandSel.addEventListener('change', () => {
        store.state.ui.brandFilter = brandSel.value;
        this._renderCatalogListOnly();
      });
    }

    const customBtn = this.leftEl.querySelector('#btn-custom-device');
    if (customBtn) customBtn.addEventListener('click', () => this.onOpenCustomModal());

    const csvBtn = this.leftEl.querySelector('#btn-import-csv');
    if (csvBtn) csvBtn.addEventListener('click', () => this.onImportCsv());

    // Enclosure events
    this.leftEl.querySelectorAll('[data-enc-type]').forEach(btn => {
      btn.addEventListener('click', () => {
        store.setEnclosureType(btn.dataset.encType);
        setTimeout(() => this.onFitView(), 20);
      });
    });

    this.leftEl.querySelectorAll('[data-preset-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = [...ENCLOSURE_PRESETS, ...SHMP_PRESETS].find(x => x.id === btn.dataset.presetId);
        if (p) {
          store.updateEnclosure({
            name: p.name,
            enclosureType: p.enclosureType || 'shrn',
            ip: p.ip,
            widthMm: p.widthMm || null,
            heightMm: p.heightMm || null,
            depthMm: p.depthMm || null,
            ductWidthMm: p.ductWidthMm || 40,
            showPerforatedDucts: p.enclosureType === 'shmp',
            rows: p.rows,
            modulesPerRow: p.modulesPerRow,
            railPitchMm: p.railPitchMm,
            sideChannelMm: p.sideChannelMm,
            topMarginMm: 52,
            railOffsetsMm: [],
            enclosurePrice: p.price
          });
          setTimeout(() => this.onFitView(), 20);
        }
      });
    });

    this.leftEl.querySelectorAll('[data-enc-field]').forEach(inp => {
      inp.addEventListener('change', () => {
        store.updateEnclosure({ [inp.dataset.encField]: inp.value });
      });
    });

    this.leftEl.querySelectorAll('[data-enc-num]').forEach(inp => {
      inp.addEventListener('change', () => {
        const key = inp.dataset.encNum;
        const val = key === 'enclosurePrice'
          ? fromDisplayMoney(Number(inp.value) || 0, store.state.settings)
          : Number(inp.value);
        store.updateEnclosure({ [key]: val });
      });
    });

    this.leftEl.querySelectorAll('[data-enc-bool]').forEach(inp => {
      inp.addEventListener('change', () => {
        store.updateEnclosure({ [inp.dataset.encBool]: inp.checked });
      });
    });

    this.leftEl.querySelectorAll('[data-layer]').forEach(inp => {
      inp.addEventListener('change', () => {
        store.setLayer(inp.dataset.layer, inp.checked);
      });
    });

    this.leftEl.querySelectorAll('[data-quick-cab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const [pole, zone] = btn.dataset.quickCab.split(':');
        const holes = Number(this.leftEl.querySelector('#cab-bus-holes-sel')?.value) || 12;
        const added = store.addQuickCabinetBus(pole, zone, holes);
        if (!added) {
          alert(`В ${zone === 'top' ? 'верхней' : 'нижней'} зоне щита недостаточно свободного места для шины на ${holes} отв.`);
        }
      });
    });

    const defDuctSel = this.leftEl.querySelector('#shmp-default-duct');
    if (defDuctSel) {
      defDuctSel.addEventListener('change', () => {
        const cat = DUCT_CATALOG.find(d => d.id === defDuctSel.value);
        store.setDuctDefault({ catalogId: defDuctSel.value });
        store.updateEnclosure({ defaultDuctId: defDuctSel.value, ductWidthMm: cat?.widthMm || 40 });
      });
    }
    const applyAllDuctBtn = this.leftEl.querySelector('#btn-apply-duct-all');
    if (applyAllDuctBtn) {
      applyAllDuctBtn.addEventListener('click', () => {
        const cid = this.leftEl.querySelector('#shmp-default-duct')?.value || 'duct-40x40';
        store.applyDuctTypeToAll(cid);
      });
    }
    const genDuctsBtn = this.leftEl.querySelector('#btn-shmp-gen-ducts');
    if (genDuctsBtn) {
      genDuctsBtn.addEventListener('click', () => {
        const cid = this.leftEl.querySelector('#shmp-default-duct')?.value || 'duct-40x40';
        store.generateDefaultShmpDucts(cid);
      });
    }
    const routeDuctsLeftBtn = this.leftEl.querySelector('#btn-route-wires-ducts');
    if (routeDuctsLeftBtn) {
      routeDuctsLeftBtn.addEventListener('click', () => {
        const res = store.autoRouteWiresInDucts({ toggle: false });
        if (!res.ok) {
          alert('На схеме нет перфорированных кабель-каналов. Добавьте короб инструментом «+ Перфокороб» или кнопкой «Авторамка коробов».');
        }
      });
    }
    const shiftRailsDownBtn = this.leftEl.querySelector('#btn-shift-rails-down');
    if (shiftRailsDownBtn) {
      shiftRailsDownBtn.addEventListener('click', () => store.shiftAllRails(25));
    }
    const shiftRailsUpBtn = this.leftEl.querySelector('#btn-shift-rails-up');
    if (shiftRailsUpBtn) {
      shiftRailsUpBtn.addEventListener('click', () => store.shiftAllRails(-25));
    }
    const addShmpRailBtn = this.leftEl.querySelector('#btn-shmp-add-rail');
    if (addShmpRailBtn) {
      addShmpRailBtn.addEventListener('click', () => store.setUI({ tool: 'place_rail' }));
    }
    const addShmpDuctHBtn = this.leftEl.querySelector('#btn-shmp-add-duct-h');
    if (addShmpDuctHBtn) {
      addShmpDuctHBtn.addEventListener('click', () => {
        store.setDuctDefault({ orientation: 'h' });
        store.setUI({ tool: 'place_duct' });
      });
    }
    const addShmpDuctVBtn = this.leftEl.querySelector('#btn-shmp-add-duct-v');
    if (addShmpDuctVBtn) {
      addShmpDuctVBtn.addEventListener('click', () => {
        store.setDuctDefault({ orientation: 'v' });
        store.setUI({ tool: 'place_duct' });
      });
    }

    // Templates
    this.leftEl.querySelectorAll('[data-load-template]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (store.state.dirty && !confirm('Загрузить шаблон? Несохранённые изменения текущего щита будут потеряны.')) {
          return;
        }
        store.loadTemplate(btn.dataset.loadTemplate);
        setTimeout(() => this.onFitView(), 30);
      });
    });

    const emptyBtn = this.leftEl.querySelector('#btn-empty-shield');
    if (emptyBtn) {
      emptyBtn.addEventListener('click', () => {
        if (store.state.dirty && !confirm('Создать пустой щит? Несохранённые изменения будут потеряны.')) return;
        store.createEmptyProject('Новый электрощит');
        setTimeout(() => this.onFitView(), 30);
      });
    }
  }

  renderRight(force = false) {
    const { project, ui } = store.state;
    const selDev = ui.selectedDeviceIds.length === 1 ? project.devices.find(d => d.id === ui.selectedDeviceIds[0]) : null;
    const selRail = ui.selectedRailId ? (project.dinRails || []).find(r => r.id === ui.selectedRailId) : null;
    const selDuct = ui.selectedDuctId ? (project.cableDucts || []).find(d => d.id === ui.selectedDuctId) : null;
    const selBus = ui.selectedBusbarId ? (project.busbars || []).find(b => b.id === ui.selectedBusbarId) : null;
    const key = JSON.stringify({
      d: ui.selectedDeviceIds,
      b: ui.selectedBusbarId,
      w: ui.selectedWireId,
      a: ui.selectedAnnotationId,
      r: ui.selectedRailId,
      srStd: ui.selectedStdRow,
      du: ui.selectedDuctId,
      pws: ui.pendingWireStart ? `${ui.pendingWireStart.deviceId}:${ui.pendingWireStart.terminalId}` : null,
      sd: selDev ? [selDev.row, selDev.railId, selDev.slot, selDev.xMm, selDev.yMm, selDev.widthMm, selDev.heightMm, selDev.designation, selDev.price, selDev.vfdIoConfig] : null,
      sr: selRail ? [selRail.label, selRail.modules, selRail.xMm, selRail.yMm] : null,
      sdu: selDuct ? [selDuct.mark, selDuct.catalogId, selDuct.orientation, selDuct.lengthMm, selDuct.xMm, selDuct.yMm, selDuct.pricePerM] : null,
      sb: selBus ? [selBus.row, selBus.railId, selBus.startSlot, selBus.modules, selBus.side, selBus.poles] : null,
      nW: project.wires.length,
      nD: project.devices.length,
      nB: (project.busbars || []).length,
      nR: (project.dinRails || []).length,
      nDu: (project.cableDucts || []).length,
      rows: project.enclosure.rows,
      mpr: project.enclosure.modulesPerRow,
      topM: project.enclosure.topMarginMm,
      rOffs: project.enclosure.railOffsetsMm,
      rDucts: project.enclosure.routeWiresInDucts,
      rates: project.rates,
      cur: store.state.settings?.currency,
      rate: store.state.settings?.currencyRate,
      autoConv: store.state.settings?.autoConvertPrices,
      res: store.state.settings?.wireReservePct,
      vat: store.state.settings?.vatPct,
      volt: store.state.settings?.nominalVoltage
    });

    // Avoid destroying active range/input while user types without committing
    const activeEl = document.activeElement;
    const activeInRight = this.rightEl.contains(activeEl) &&
      ['INPUT', 'SELECT', 'TEXTAREA'].includes(activeEl?.tagName);
    if (!force && (activeEl?.type === 'range' || (activeInRight && key === this.lastRightKey))) {
      return;
    }
    this.lastRightKey = key;

    if (ui.selectedDeviceIds.length === 1) {
      this._renderDeviceInspector(ui.selectedDeviceIds[0]);
      return;
    }
    if (ui.selectedRailId) {
      this._renderCustomRailInspector(ui.selectedRailId);
      return;
    }
    if (ui.selectedStdRow !== null && ui.selectedStdRow !== undefined) {
      this._renderStdRailInspector(ui.selectedStdRow);
      return;
    }
    if (ui.selectedDuctId) {
      this._renderDuctInspector(ui.selectedDuctId);
      return;
    }
    if (ui.selectedBusbarId) {
      this._renderBusbarInspector(ui.selectedBusbarId);
      return;
    }
    if (ui.selectedWireId) {
      this._renderWireInspector(ui.selectedWireId);
      return;
    }
    if (ui.selectedAnnotationId) {
      this._renderAnnotationInspector(ui.selectedAnnotationId);
      return;
    }
    this._renderOverviewAndDRC();
  }

  _renderDeviceInspector(deviceId) {
    const { project } = store.state;
    const dev = project.devices.find(d => d.id === deviceId);
    if (!dev) return this._renderOverviewAndDRC();

    const connectedWires = project.wires.filter(w => w.fromDeviceId === dev.id || w.toDeviceId === dev.id);
    const devMap = new Map(project.devices.map(d => [d.id, d]));
    const termById = new Map((dev.terminals || []).map(t => [t.id, t]));
    const wiresByTerm = new Map();
    for (const w of connectedWires) {
      if (w.fromDeviceId === dev.id) {
        if (!wiresByTerm.has(w.fromTerminalId)) wiresByTerm.set(w.fromTerminalId, []);
        wiresByTerm.get(w.fromTerminalId).push(w);
      }
      if (w.toDeviceId === dev.id) {
        if (!wiresByTerm.has(w.toTerminalId)) wiresByTerm.set(w.toTerminalId, []);
        wiresByTerm.get(w.toTerminalId).push(w);
      }
    }
    const isCabBus = dev.mountZone === 'top' || dev.mountZone === 'bottom';
    const isPlateDev = dev.mountZone === 'plate';
    const breakerTermsHtml = isBreakerDevice(dev) ? `
      <div class="panel-group">
        <div class="group-title">Клеммы автомата (до 2 проводников)</div>
        <div class="breaker-term-list">
          ${(dev.terminals || []).map(t => {
            const tWires = wiresByTerm.get(t.id) || [];
            const used = tWires.length;
            const maxW = getTerminalMaxWires(dev, t) || 2;
            const capCls = used >= maxW ? 'cap-full' : (used > 0 ? 'cap-partial' : 'cap-empty');
            const sideIcon = t.side === 'top' ? '▲' : '▼';
            const marksTxt = tWires.length > 0 ? tWires.map(w => escXml(w.mark)).join(', ') : 'свободно';
            const isFull = used >= maxW;
            return `
              <div class="breaker-term-row">
                <span class="term-side-ico" title="${t.side === 'top' ? 'Верхняя клемма' : 'Нижняя клемма'}">${sideIcon}</span>
                <span class="term-name-lbl">${escXml(t.label)}</span>
                <span class="term-wires-lbl ${tWires.length === 0 ? 'muted' : ''}">${marksTxt}</span>
                <span class="term-cap-badge ${capCls}">${used}/${maxW}</span>
                <button type="button" class="btn-term-add" data-start-wire-term="${escXml(t.id)}" data-pole-type="${escXml(t.poleType || 'L')}" ${isFull ? 'disabled title="Клемма заполнена (макс. 2)"' : 'title="Подключить проводник к клемме"'}>+</button>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    ` : '';

    this.rightEl.innerHTML = `
      <div class="panel-header-bar">
        <span>${isCabBus ? 'Корпусная шина' : (isPlateDev ? 'Аппарат на панели' : 'Аппарат')} <strong>${escXml(dev.designation)}</strong></span>
        <span class="badge">${isCabBus ? ((dev.holes || dev.terminals?.length || 8) + ' отв.') : ((isPlateDev || dev.widthMm) ? `${dev.widthMm || 80}×${dev.heightMm || 85}мм` : (dev.modules + 'M'))}</span>
      </div>
      <div class="panel-scroll">
        <div class="panel-group">
          <div class="field-grid-2">
            <label class="field"><span>Поз. обозн.</span>
              <input class="input" data-dev-str="designation" value="${escXml(dev.designation)}">
            </label>
            <label class="field"><span>Номинал</span>
              <input class="input" data-dev-str="rating" value="${escXml(dev.rating || '')}">
            </label>
          </div>
          <label class="field"><span>Назначение (подпись линии)</span>
            <input class="input" data-dev-str="label" value="${escXml(dev.label || '')}" placeholder="Напр.: Главная N / PE">
          </label>
          ${isCabBus ? `
            <div class="field-grid-3">
              <label class="field"><span>Расположение</span>
                <select class="input" id="insp-cab-zone">
                  <option value="top" ${dev.mountZone === 'top' ? 'selected' : ''}>Вверху щита</option>
                  <option value="bottom" ${dev.mountZone === 'bottom' ? 'selected' : ''}>Внизу щита</option>
                </select>
              </label>
              <label class="field"><span>Слот (M)</span>
                <input class="input" type="number" min="0" max="${project.enclosure.modulesPerRow - dev.modules}" step="0.5" id="insp-cab-slot" value="${dev.slot}">
              </label>
              <label class="field"><span>Отверстий</span>
                <select class="input" id="insp-cab-holes">
                  ${[6, 8, 10, 12, 14, 16, 18].map(h => `<option value="${h}" ${(dev.holes || dev.terminals?.length) === h ? 'selected' : ''}>${h}</option>`).join('')}
                </select>
              </label>
            </div>
          ` : isPlateDev ? `
            <div class="field-grid-3">
              <label class="field"><span>Ток, А</span>
                <input class="input" type="number" min="0" step="1" data-dev-num="ratedAmps" value="${dev.ratedAmps ?? ''}">
              </label>
              <label class="field"><span>Нагрузка, кВт</span>
                <input class="input" type="number" min="0" step="0.1" data-dev-num="loadKw" value="${dev.loadKw ?? 0}">
              </label>
              <label class="field"><span>Фаза</span>
                <select class="input" data-dev-str="phase">
                  ${['L', 'L1', 'L2', 'L3', 'N', 'PE'].map(p => `<option value="${p}" ${dev.phase === p ? 'selected' : ''}>${p}</option>`).join('')}
                </select>
              </label>
            </div>
            <div class="field-grid-2">
              <label class="field"><span>X на панели, мм</span>
                <input class="input" type="number" min="0" step="5" id="insp-plate-x" value="${dev.xMm ?? 20}">
              </label>
              <label class="field"><span>Y на панели, мм</span>
                <input class="input" type="number" min="0" step="5" id="insp-plate-y" value="${dev.yMm ?? 20}">
              </label>
            </div>
            <div class="field-grid-2">
              <label class="field"><span>Ширина, мм</span>
                <input class="input" type="number" min="25" max="400" step="5" data-dev-num="widthMm" value="${dev.widthMm ?? 80}">
              </label>
              <label class="field"><span>Высота, мм</span>
                <input class="input" type="number" min="40" max="400" step="5" data-dev-num="heightMm" value="${dev.heightMm ?? 120}">
              </label>
            </div>
            ${dev.depthMm ? `<div class="muted-hint" style="margin-top:4px;">Габариты: <strong>${dev.widthMm}×${dev.heightMm}×${dev.depthMm} мм</strong></div>` : ''}
            ${dev.visualType === 'vfd' ? (() => {
              const vio = { ...DEFAULT_VFD_IO, ...(dev.vfdIoConfig || {}) };
              return `
                <div style="margin-top:10px; padding-top:8px; border-top:1px solid var(--border);">
                  <div class="group-title">Клеммы управления ПЧ (входы / выходы)</div>
                  <div class="field-grid-2">
                    <label class="field"><span>Дискр. входы (X)</span>
                      <select class="input input-sm" data-vfd-io-num="diCount">
                        ${[0, 1, 2, 3, 4, 5, 6].map(n => `<option value="${n}" ${Number(vio.diCount) === n ? 'selected' : ''}>${n}</option>`).join('')}
                      </select>
                    </label>
                    <label class="field"><span>Аналог. входы (AI)</span>
                      <select class="input input-sm" data-vfd-io-num="aiCount">
                        ${[0, 1, 2].map(n => `<option value="${n}" ${Number(vio.aiCount) === n ? 'selected' : ''}>${n}</option>`).join('')}
                      </select>
                    </label>
                    <label class="field"><span>Дискр. выходы (Y)</span>
                      <select class="input input-sm" data-vfd-io-num="doCount">
                        ${[0, 1, 2].map(n => `<option value="${n}" ${Number(vio.doCount) === n ? 'selected' : ''}>${n}</option>`).join('')}
                      </select>
                    </label>
                    <label class="field"><span>Аналог. выходы (AO)</span>
                      <select class="input input-sm" data-vfd-io-num="aoCount">
                        ${[0, 1, 2].map(n => `<option value="${n}" ${Number(vio.aoCount) === n ? 'selected' : ''}>${n}</option>`).join('')}
                      </select>
                    </label>
                  </div>
                  <label class="field" style="margin-top:4px;"><span>Релейные выходы</span>
                    <select class="input input-sm" data-vfd-io-num="relayCount">
                      <option value="0" ${Number(vio.relayCount) === 0 ? 'selected' : ''}>Нет</option>
                      <option value="1" ${Number(vio.relayCount) === 1 ? 'selected' : ''}>1 реле (TA / TB / TC)</option>
                      <option value="2" ${Number(vio.relayCount) === 2 ? 'selected' : ''}>2 реле (TA/TB/TC + RA/RC)</option>
                    </select>
                  </label>
                  <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:6px;">
                    <label class="check-row"><input type="checkbox" data-vfd-io-bool="hasCom" ${vio.hasCom ? 'checked' : ''}><span>COM</span></label>
                    <label class="check-row"><input type="checkbox" data-vfd-io-bool="has24v" ${vio.has24v ? 'checked' : ''}><span>+24V</span></label>
                    <label class="check-row"><input type="checkbox" data-vfd-io-bool="hasRs485" ${vio.hasRs485 ? 'checked' : ''}><span>RS-485</span></label>
                  </div>
                </div>
              `;
            })() : ''}
          ` : `
            <div class="field-grid-3">
              <label class="field"><span>Ток, А</span>
                <input class="input" type="number" min="0" step="1" data-dev-num="ratedAmps" value="${dev.ratedAmps ?? ''}">
              </label>
              <label class="field"><span>Нагрузка, кВт</span>
                <input class="input" type="number" min="0" step="0.1" data-dev-num="loadKw" value="${dev.loadKw ?? 0}">
              </label>
              <label class="field"><span>Фаза</span>
                <select class="input" data-dev-str="phase">
                  ${['L', 'L1', 'L2', 'L3', 'N', 'PE'].map(p => `<option value="${p}" ${dev.phase === p ? 'selected' : ''}>${p}</option>`).join('')}
                </select>
              </label>
            </div>
            <div class="field-grid-2">
              <label class="field"><span>DIN-рейка</span>
                <select class="input" id="insp-dev-rail">
                  ${getAllRails(project).map(r => {
                    const val = r.isCustom ? `cr:${r.id}` : `std:${r.row}`;
                    const isCur = dev.railId ? (r.id === dev.railId) : (!r.isCustom && r.row === dev.row);
                    const lbl = r.isCustom ? `DIN ${r.label} (${r.modules}M)` : `Ряд ${r.row + 1} (${r.modules}M)`;
                    return `<option value="${escXml(val)}" ${isCur ? 'selected' : ''}>${escXml(lbl)}</option>`;
                  }).join('')}
                </select>
              </label>
              <label class="field"><span>Слот (M)</span>
                <input class="input" type="number" min="0" max="${Math.max(0, (getAllRails(project).find(r => dev.railId ? r.id === dev.railId : (!r.isCustom && r.row === dev.row))?.modules || project.enclosure.modulesPerRow) - dev.modules)}" step="any" id="insp-dev-slot" value="${Number((dev.slot || 0).toFixed(3))}">
              </label>
            </div>
            ${dev.widthMm ? `
              <div class="field-grid-2">
                <label class="field"><span>Ширина, мм</span>
                  <input class="input" type="number" min="4" max="200" step="0.2" data-dev-num="widthMm" value="${dev.widthMm}">
                </label>
                <label class="field"><span>Высота, мм</span>
                  <input class="input" type="number" min="35" max="140" step="1" data-dev-num="heightMm" value="${dev.heightMm || 54}">
                </label>
              </div>
              <div class="muted-hint" style="margin-top:4px;">Габариты: <strong>${dev.widthMm}×${dev.heightMm || 54}${dev.depthMm ? `×${dev.depthMm}` : ''} мм</strong> • X на рейке: <strong>${(Number(dev.slot || 0) * MODULE_MM).toFixed(1)} мм</strong></div>
            ` : ''}
          `}
        </div>

        <div class="panel-group">
          <div class="group-title">Каталожные данные</div>
          <div class="field-grid-2">
            <label class="field"><span>Бренд</span>
              <input class="input" data-dev-str="brand" value="${escXml(dev.brand)}">
            </label>
            <label class="field"><span>Цена, ${escXml(getCurrencySymbol(store.state.settings))}</span>
              <input class="input" type="number" min="0" step="any" data-dev-num="price" value="${toDisplayMoney(dev.price || 0, store.state.settings)}">
            </label>
          </div>
          <label class="field"><span>Модель</span>
            <input class="input" data-dev-str="model" value="${escXml(dev.model)}">
          </label>
          <label class="field"><span>Артикул</span>
            <input class="input" data-dev-str="article" value="${escXml(dev.article || '')}">
          </label>
        </div>

        ${breakerTermsHtml}

        <div class="panel-group">
          <div class="group-title">Подключённые провода (${connectedWires.length})</div>
          ${connectedWires.length === 0 ? '<div class="muted-hint">К аппарату пока не подключены провода. Выберите инструмент «Провод» (W) и кликните на клемму.</div>' : `
            <div class="mini-wire-list">
              ${connectedWires.map(w => {
                const isFrom = w.fromDeviceId === dev.id;
                const myTermId = isFrom ? w.fromTerminalId : w.toTerminalId;
                const otherId = isFrom ? w.toDeviceId : w.fromDeviceId;
                const otherTermId = isFrom ? w.toTerminalId : w.fromTerminalId;
                const other = devMap.get(otherId);
                const myTermLabel = termById.get(myTermId)?.label || myTermId;
                const otherTermLabel = other?.terminals?.find(t => t.id === otherTermId)?.label || otherTermId;
                const net = WIRE_NETS.find(n => n.id === w.net);
                return `
                  <div class="mini-wire-row" data-jump-wire="${w.id}">
                    <span class="net-dot" style="background:${net?.color || '#888'}"></span>
                    <span class="mini-wire-text"><span class="muted">[${escXml(myTermLabel)}]</span> <strong>${escXml(w.mark)}</strong> (${w.section}мм²) → ${escXml(other?.designation || '?')}:${escXml(otherTermLabel)}</span>
                    <button class="btn-icon-del" data-del-wire="${w.id}" title="Удалить провод">×</button>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>

        <div class="panel-actions-row">
          <button class="btn btn-secondary" id="btn-dup-dev">Дублировать</button>
          <button class="btn btn-danger" id="btn-del-dev">Удалить</button>
        </div>
      </div>
    `;

    this.rightEl.querySelectorAll('[data-dev-str]').forEach(el => {
      el.addEventListener('change', () => {
        store.updateDevice(dev.id, { [el.dataset.devStr]: el.value });
      });
    });
    this.rightEl.querySelectorAll('[data-dev-num]').forEach(el => {
      el.addEventListener('change', () => {
        const key = el.dataset.devNum;
        let v = el.value === '' ? null : Number(el.value);
        if (key === 'price' && v !== null) {
          v = fromDisplayMoney(v, store.state.settings);
        }
        store.updateDevice(dev.id, { [key]: v });
      });
    });
    this.rightEl.querySelectorAll('[data-vfd-io-num]').forEach(el => {
      el.addEventListener('change', () => {
        store.updateVfdIoConfig(dev.id, { [el.dataset.vfdIoNum]: Number(el.value) || 0 });
      });
    });
    this.rightEl.querySelectorAll('[data-vfd-io-bool]').forEach(el => {
      el.addEventListener('change', () => {
        store.updateVfdIoConfig(dev.id, { [el.dataset.vfdIoBool]: el.checked });
      });
    });

    if (isCabBus) {
      const zoneSel = this.rightEl.querySelector('#insp-cab-zone');
      const cabSlotInp = this.rightEl.querySelector('#insp-cab-slot');
      const holesSel = this.rightEl.querySelector('#insp-cab-holes');
      const applyCab = () => {
        if (!store.moveCabinetBus(dev.id, zoneSel.value, Number(cabSlotInp.value))) {
          zoneSel.value = dev.mountZone;
          cabSlotInp.value = dev.slot;
          alert('Выбранная зона занята или недостаточно места.');
        }
      };
      zoneSel.addEventListener('change', applyCab);
      cabSlotInp.addEventListener('change', applyCab);
      holesSel.addEventListener('change', () => {
        if (!store.updateCabinetBusHoles(dev.id, Number(holesSel.value))) {
          holesSel.value = String(dev.holes || dev.terminals?.length || 12);
          alert('Недостаточно места для увеличения длины шины.');
        }
      });
    } else if (isPlateDev) {
      const pxInp = this.rightEl.querySelector('#insp-plate-x');
      const pyInp = this.rightEl.querySelector('#insp-plate-y');
      const applyPlatePos = () => {
        store.movePlateDevice(dev.id, Number(pxInp.value), Number(pyInp.value));
      };
      pxInp.addEventListener('change', applyPlatePos);
      pyInp.addEventListener('change', applyPlatePos);
    } else {
      const railSel = this.rightEl.querySelector('#insp-dev-rail');
      const slotInp = this.rightEl.querySelector('#insp-dev-slot');
      const applyPos = () => {
        const val = railSel.value || 'std:0';
        const isCr = val.startsWith('cr:');
        const targetRailId = isCr ? val.slice(3) : null;
        const targetRow = isCr ? -1 : Number(val.slice(4));
        const s = Number(slotInp.value);
        if (!store.moveDevice(dev.id, targetRow, s, targetRailId)) {
          railSel.value = dev.railId ? `cr:${dev.railId}` : `std:${dev.row}`;
          slotInp.value = dev.slot;
          alert('На выбранной DIN-рейке недостаточно места в этом слоте.');
        }
      };
      railSel.addEventListener('change', applyPos);
      slotInp.addEventListener('change', applyPos);
    }

    this.rightEl.querySelectorAll('[data-start-wire-term]').forEach(btn => {
      btn.addEventListener('click', () => {
        const terminalId = btn.dataset.startWireTerm;
        const poleType = btn.dataset.poleType;
        if (store.state.settings?.autoInferNet !== false) {
          store.setWireDefault({ net: inferNetFromPole(poleType, store.state.ui.wireDefaults.net) });
        }
        store.setUI({ tool: 'wire', pendingWireStart: { deviceId: dev.id, terminalId } });
      });
    });

    this.rightEl.querySelectorAll('[data-jump-wire]').forEach(row => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('[data-del-wire]')) return;
        store.selectWire(row.dataset.jumpWire);
      });
    });
    this.rightEl.querySelectorAll('[data-del-wire]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        store.deleteWire(btn.dataset.delWire);
      });
    });

    this.rightEl.querySelector('#btn-dup-dev').addEventListener('click', () => {
      if (!store.duplicateDevice(dev.id)) alert('Нет свободного места для дублирования.');
    });
    this.rightEl.querySelector('#btn-del-dev').addEventListener('click', () => {
      store.deleteDevice(dev.id);
    });
  }

  _renderWireInspector(wireId) {
    const { project } = store.state;
    const routed = routeAllWires(project);
    const rw = routed.find(r => r.wire.id === wireId);
    const w = rw?.wire || project.wires.find(x => x.id === wireId);
    if (!w) return this._renderOverviewAndDRC();

    const fromDev = project.devices.find(d => d.id === w.fromDeviceId);
    const toDev = project.devices.find(d => d.id === w.toDeviceId);
    const fromTermLabel = fromDev?.terminals?.find(t => t.id === w.fromTerminalId)?.label || w.fromTerminalId;
    const toTermLabel = toDev?.terminals?.find(t => t.id === w.toTerminalId)?.label || w.toTerminalId;

    this.rightEl.innerHTML = `
      <div class="panel-header-bar">
        <span>Провод <strong>${escXml(w.mark)}</strong></span>
        <span class="badge">${rw ? rw.lengthMm + ' мм' : ''}</span>
      </div>
      <div class="panel-scroll">
        <div class="panel-group">
          <div class="wire-endpoints">
            <div><span class="muted">Откуда:</span> <strong>${escXml(fromDev?.designation || '?')}</strong> : ${escXml(fromTermLabel)}</div>
            <div><span class="muted">Куда:</span> <strong>${escXml(toDev?.designation || '?')}</strong> : ${escXml(toTermLabel)}</div>
          </div>
          <label class="field"><span>Маркировка (бирка)</span>
            <input class="input" id="wire-mark-inp" value="${escXml(w.mark)}">
          </label>
          <div class="field">
            <span>Цепь / Цвет изоляции</span>
            <div class="net-swatch-grid">
              ${WIRE_NETS.map(n => `
                <button class="net-swatch ${w.net === n.id ? 'active' : ''}" data-wire-net="${n.id}" title="${n.label}">
                  <span class="net-dot" style="background:${n.id === 'PE' ? 'linear-gradient(45deg,#2EA043 50%,#F2C94C 50%)' : n.color}"></span>
                  <span>${n.short}</span>
                </button>
              `).join('')}
            </div>
          </div>
          <div class="field-grid-2">
            <label class="field"><span>Сечение, мм²</span>
              <select class="input" id="wire-sec-sel">
                ${WIRE_SECTIONS.map(s => `<option value="${s}" ${Number(w.section) === s ? 'selected' : ''}>${s} мм²</option>`).join('')}
              </select>
            </label>
            <label class="field"><span>Марка провода</span>
              <select class="input" id="wire-grade-sel">
                ${WIRE_GRADES.map(g => `<option value="${escXml(g)}" ${w.grade === g ? 'selected' : ''}>${escXml(g)}</option>`).join('')}
              </select>
            </label>
          </div>
          <div class="field-grid-2">
            <label class="field"><span>Кабель-канал</span>
              <select class="input" id="wire-duct-sel">
                <option value="auto" ${(!w.ductSide || w.ductSide === 'auto') ? 'selected' : ''}>Авто</option>
                <option value="left" ${w.ductSide === 'left' ? 'selected' : ''}>Слева</option>
                <option value="right" ${w.ductSide === 'right' ? 'selected' : ''}>Справа</option>
              </select>
            </label>
            <label class="field"><span>Сдвиг трассы (${w.offset || 0}px)</span>
              <input type="range" min="-24" max="24" step="2" id="wire-offset-rng" value="${w.offset || 0}">
            </label>
          </div>
        </div>
        <div class="panel-actions-row">
          <button class="btn btn-secondary" id="btn-swap-wire">Поменять направление</button>
          <button class="btn btn-danger" id="btn-del-wire">Удалить</button>
        </div>
      </div>
    `;

    this.rightEl.querySelector('#wire-mark-inp').addEventListener('change', (e) => {
      store.updateWire(w.id, { mark: e.target.value });
    });
    this.rightEl.querySelectorAll('[data-wire-net]').forEach(btn => {
      btn.addEventListener('click', () => {
        store.updateWire(w.id, { net: btn.dataset.wireNet });
      });
    });
    this.rightEl.querySelector('#wire-sec-sel').addEventListener('change', (e) => {
      store.updateWire(w.id, { section: Number(e.target.value) });
    });
    this.rightEl.querySelector('#wire-grade-sel').addEventListener('change', (e) => {
      store.updateWire(w.id, { grade: e.target.value });
    });
    this.rightEl.querySelector('#wire-duct-sel').addEventListener('change', (e) => {
      store.updateWire(w.id, { ductSide: e.target.value });
    });
    this.rightEl.querySelector('#wire-offset-rng').addEventListener('input', (e) => {
      store.updateWire(w.id, { offset: Number(e.target.value) });
    });
    this.rightEl.querySelector('#btn-swap-wire').addEventListener('click', () => {
      store.swapWireDirection(w.id);
    });
    this.rightEl.querySelector('#btn-del-wire').addEventListener('click', () => {
      store.deleteWire(w.id);
    });
  }

  _renderBusbarInspector(busbarId) {
    const { project } = store.state;
    const b = (project.busbars || []).find(x => x.id === busbarId);
    if (!b) return this._renderOverviewAndDRC();

    this.rightEl.innerHTML = `
      <div class="panel-header-bar">
        <span>Шина-гребёнка <strong>${escXml(b.mark)}</strong></span>
        <span class="badge">${b.poles}P • ${b.modules}M</span>
      </div>
      <div class="panel-scroll">
        <div class="panel-group">
          <div class="field-grid-2">
            <label class="field"><span>Маркировка</span>
              <input class="input" data-bus-str="mark" value="${escXml(b.mark)}">
            </label>
            <label class="field"><span>Номинал, А</span>
              <input class="input" type="number" min="40" max="125" step="5" data-bus-num="ratedAmps" value="${b.ratedAmps || 63}">
            </label>
          </div>
          <div class="field-grid-2">
            <label class="field"><span>Фазность / полюса</span>
              <select class="input" data-bus-num="poles">
                <option value="3" ${Number(b.poles) === 3 ? 'selected' : ''}>3Ф (L1-L2-L3)</option>
                <option value="1" ${Number(b.poles) === 1 ? 'selected' : ''}>1Ф (L)</option>
                <option value="2" ${Number(b.poles) === 2 ? 'selected' : ''}>2P (L+N)</option>
                <option value="4" ${Number(b.poles) === 4 ? 'selected' : ''}>4P (L1-L2-L3-N)</option>
              </select>
            </label>
            <label class="field"><span>Исполнение</span>
              <select class="input" data-bus-str="pinType">
                <option value="PIN" ${b.pinType !== 'FORK' ? 'selected' : ''}>PIN (штыревая)</option>
                <option value="FORK" ${b.pinType === 'FORK' ? 'selected' : ''}>FORK (вилочная)</option>
              </select>
            </label>
          </div>
          <label class="field"><span>Расположение на автоматах</span>
            <select class="input" data-bus-str="side">
              <option value="top" ${(b.side || 'top') === 'top' ? 'selected' : ''}>Сверху автоматов</option>
              <option value="bottom" ${b.side === 'bottom' ? 'selected' : ''}>Снизу автоматов</option>
            </select>
          </label>
          <div class="field-grid-3">
            <label class="field"><span>Ряд</span>
              <input class="input" type="number" min="1" max="${project.enclosure.rows}" id="bus-row-inp" value="${b.row + 1}">
            </label>
            <label class="field"><span>От слота</span>
              <input class="input" type="number" min="0" max="${project.enclosure.modulesPerRow - 1}" step="0.5" data-bus-num="startSlot" value="${b.startSlot}">
            </label>
            <label class="field"><span>Длина, M</span>
              <input class="input" type="number" min="1" max="${project.enclosure.modulesPerRow}" step="1" data-bus-num="modules" value="${b.modules}">
            </label>
          </div>
        </div>

        <div class="panel-group">
          <div class="group-title">Спецификация</div>
          <div class="field-grid-2">
            <label class="field"><span>Бренд</span>
              <input class="input" data-bus-str="brand" value="${escXml(b.brand || 'Chint')}">
            </label>
            <label class="field"><span>Цена, ${escXml(getCurrencySymbol(store.state.settings))}</span>
              <input class="input" type="number" min="0" step="any" data-bus-num="price" value="${toDisplayMoney(b.price || 0, store.state.settings)}">
            </label>
          </div>
          <label class="field"><span>Модель</span>
            <input class="input" data-bus-str="model" value="${escXml(b.model || '')}">
          </label>
        </div>

        <div class="panel-group">
          <button class="btn btn-primary btn-block" id="btn-sync-phases">Назначить фазы L1/L2/L3 автоматам</button>
          <p class="muted-hint" style="margin-top:6px;">Распределит фазы 1P автоматов под шиной в порядке ${Number(b.poles) === 3 ? 'L1 → L2 → L3' : Number(b.poles) === 4 ? 'L1 → L2 → L3 → N' : 'соответствующем шине'} для расчёта нагрузки.</p>
        </div>

        <div class="panel-actions-row">
          <button class="btn btn-danger" id="btn-del-busbar">Удалить шину</button>
        </div>
      </div>
    `;

    this.rightEl.querySelectorAll('[data-bus-str]').forEach(el => {
      el.addEventListener('change', () => {
        store.updateBusbar(b.id, { [el.dataset.busStr]: el.value });
      });
    });
    this.rightEl.querySelectorAll('[data-bus-num]').forEach(el => {
      el.addEventListener('change', () => {
        const key = el.dataset.busNum;
        const val = key === 'price'
          ? fromDisplayMoney(Number(el.value) || 0, store.state.settings)
          : Number(el.value);
        store.updateBusbar(b.id, { [key]: val });
      });
    });
    this.rightEl.querySelector('#bus-row-inp').addEventListener('change', (e) => {
      store.updateBusbar(b.id, { row: Number(e.target.value) - 1 });
    });
    this.rightEl.querySelector('#btn-sync-phases').addEventListener('click', () => {
      const n = store.syncDevicePhasesWithBusbar(b.id);
      if (n === 0) alert('Под этой шиной не найдено 1-полюсных автоматов.');
    });
    this.rightEl.querySelector('#btn-del-busbar').addEventListener('click', () => {
      store.deleteBusbar(b.id);
    });
  }

  _renderAnnotationInspector(noteId) {
    const note = (store.state.project.annotations || []).find(a => a.id === noteId);
    if (!note) return this._renderOverviewAndDRC();

    this.rightEl.innerHTML = `
      <div class="panel-header-bar"><span>Заметка на схеме</span></div>
      <div class="panel-scroll">
        <div class="panel-group">
          <label class="field"><span>Текст заметки</span>
            <input class="input" id="note-text-inp" value="${escXml(note.text)}">
          </label>
        </div>
        <div class="panel-actions-row">
          <button class="btn btn-danger" id="btn-del-note">Удалить заметку</button>
        </div>
      </div>
    `;
    this.rightEl.querySelector('#note-text-inp').addEventListener('change', (e) => {
      store.updateAnnotation(note.id, { text: e.target.value });
    });
    this.rightEl.querySelector('#btn-del-note').addEventListener('click', () => {
      store.deleteAnnotation(note.id);
    });
  }

  _renderCustomRailInspector(railId) {
    const { project } = store.state;
    const r = (project.dinRails || []).find(x => x.id === railId);
    if (!r) return this._renderOverviewAndDRC();

    const mods = Number(r.modules) || 12;
    const lenMm = Math.round(mods * MODULE_MM);
    const devs = project.devices.filter(d => d.railId === r.id);
    const usedM = devs.reduce((s, d) => s + (Number(d.modules) || 0), 0);

    this.rightEl.innerHTML = `
      <div class="panel-header-bar">
        <span>DIN-рейка <strong>${escXml(r.label)}</strong></span>
        <span class="badge">${mods}M (${lenMm} мм)</span>
      </div>
      <div class="panel-scroll">
        <div class="panel-group">
          <div class="field-grid-2">
            <label class="field"><span>Маркировка</span>
              <input class="input" id="rail-label-inp" value="${escXml(r.label)}">
            </label>
            <label class="field"><span>Длина, модулей (M)</span>
              <input class="input" type="number" min="2" max="36" step="1" id="rail-mods-inp" value="${mods}">
            </label>
          </div>
          <div class="field-grid-2">
            <label class="field"><span>X на панели, мм</span>
              <input class="input" type="number" min="0" step="5" id="rail-x-inp" value="${r.xMm ?? 20}">
            </label>
            <label class="field"><span>Y на панели, мм</span>
              <input class="input" type="number" min="0" step="5" id="rail-y-inp" value="${r.yMm ?? 20}">
            </label>
          </div>
          <div class="muted-hint" style="margin-top:6px;">Установлено модулей: <strong>${usedM} / ${mods}M</strong> (${devs.length} шт.). Перетаскивайте рейку за шильдик или правый маркер.</div>
        </div>
        <div class="panel-actions-row">
          <button class="btn btn-secondary" id="btn-dup-rail">Дублировать</button>
          <button class="btn btn-danger" id="btn-del-rail">Удалить рейку</button>
        </div>
      </div>
    `;

    this.rightEl.querySelector('#rail-label-inp').addEventListener('change', (e) => {
      store.updateCustomRail(r.id, { label: e.target.value });
    });
    this.rightEl.querySelector('#rail-mods-inp').addEventListener('change', (e) => {
      store.updateCustomRail(r.id, { modules: Number(e.target.value) });
    });
    this.rightEl.querySelector('#rail-x-inp').addEventListener('change', (e) => {
      store.updateCustomRail(r.id, { xMm: Number(e.target.value) });
    });
    this.rightEl.querySelector('#rail-y-inp').addEventListener('change', (e) => {
      store.updateCustomRail(r.id, { yMm: Number(e.target.value) });
    });
    this.rightEl.querySelector('#btn-dup-rail').addEventListener('click', () => {
      store.duplicateCustomRail(r.id);
    });
    this.rightEl.querySelector('#btn-del-rail').addEventListener('click', () => {
      if (devs.length > 0 && !confirm(`Удалить DIN-рейку ${r.label} вместе с ${devs.length} аппаратами на ней?`)) return;
      store.deleteCustomRail(r.id);
    });
  }

  _renderStdRailInspector(row) {
    const { project } = store.state;
    const enc = project.enclosure;
    const layout = getEnclosureLayout(enc);
    if (row < 0 || row >= layout.rows) return this._renderOverviewAndDRC();

    const yMm = Math.round(layout.railY(row) / PX_PER_MM);
    const offsetMm = Math.round(Number(enc.railOffsetsMm?.[row]) || 0);
    const devs = project.devices.filter(d => (!d.mountZone || d.mountZone === 'rail') && !d.railId && d.row === row);

    this.rightEl.innerHTML = `
      <div class="panel-header-bar">
        <span>DIN-рейка <strong>R${row + 1}</strong></span>
        <span class="badge">${enc.modulesPerRow}M</span>
      </div>
      <div class="panel-scroll">
        <div class="panel-group">
          <div class="stat-grid" style="grid-template-columns:repeat(3,1fr); margin-bottom:10px;">
            <div class="stat-box"><span>Позиция Y</span><strong>${yMm} мм</strong></div>
            <div class="stat-box"><span>Сдвиг</span><strong>${offsetMm > 0 ? `+${offsetMm}` : offsetMm} мм</strong></div>
            <div class="stat-box"><span>Аппаратов</span><strong>${devs.length}</strong></div>
          </div>
          <div class="field-grid-2" style="margin-bottom:6px;">
            <button class="btn btn-sm btn-secondary" id="btn-std-rail-up">↑ Вверх (−10 мм)</button>
            <button class="btn btn-sm btn-secondary" id="btn-std-rail-down">↓ Вниз (+10 мм)</button>
          </div>
          <button class="btn btn-sm btn-primary btn-block" id="btn-std-rail-push" style="margin-bottom:6px;">↓ Сдвинуть эту и нижние (+45 мм)</button>
          <div class="field-grid-2">
            <button class="btn btn-sm btn-ghost" id="btn-std-rail-reset-one">Сбросить сдвиг этой рейки</button>
            <button class="btn btn-sm btn-ghost" id="btn-std-rail-reset-all">Сбросить все сдвиги</button>
          </div>
          <p class="muted-hint" style="margin-top:8px;">Тяните значок <strong>R${row + 1}↕</strong> или саму рейку вверх/вниз по схеме. При сдвиге вниз нижние рейки автоматически отодвигаются.</p>
        </div>
      </div>
    `;

    this.rightEl.querySelector('#btn-std-rail-up').addEventListener('click', () => {
      store.moveStdRail(row, -10, { cascade: false });
    });
    this.rightEl.querySelector('#btn-std-rail-down').addEventListener('click', () => {
      store.moveStdRail(row, 10, { cascade: true });
    });
    this.rightEl.querySelector('#btn-std-rail-push').addEventListener('click', () => {
      store.shiftStdRailsFrom(row, 45);
    });
    this.rightEl.querySelector('#btn-std-rail-reset-one').addEventListener('click', () => {
      store.resetStdRailOffsets(row);
    });
    this.rightEl.querySelector('#btn-std-rail-reset-all').addEventListener('click', () => {
      store.resetStdRailOffsets(null);
    });
  }

  _renderDuctInspector(ductId) {
    const { project } = store.state;
    const d = (project.cableDucts || []).find(x => x.id === ductId);
    if (!d) return this._renderOverviewAndDRC();

    const segCost = Math.round(((Number(d.lengthMm) || 300) / 1000) * (Number(d.pricePerM) || 380));

    this.rightEl.innerHTML = `
      <div class="panel-header-bar">
        <span>Перфокороб <strong>${escXml(d.mark)}</strong></span>
        <span class="badge">${d.widthMm}×${d.depthMm} • ${d.lengthMm} мм</span>
      </div>
      <div class="panel-scroll">
        <div class="panel-group">
          <div class="field-grid-2">
            <label class="field"><span>Маркировка</span>
              <input class="input" id="duct-mark-inp" value="${escXml(d.mark)}">
            </label>
            <label class="field"><span>Ориентация</span>
              <select class="input" id="duct-orient-sel">
                <option value="h" ${d.orientation !== 'v' ? 'selected' : ''}>Горизонтальный</option>
                <option value="v" ${d.orientation === 'v' ? 'selected' : ''}>Вертикальный</option>
              </select>
            </label>
          </div>
          <label class="field"><span>Модель кабель-канала</span>
            <select class="input" id="duct-cat-sel">
              ${DUCT_CATALOG.map(c => `<option value="${c.id}" ${d.catalogId === c.id ? 'selected' : ''}>${escXml(c.brand)} ${escXml(c.model)} (${c.widthMm}×${c.depthMm} мм) — ${fmtMoney(c.pricePerM)}/м</option>`).join('')}
            </select>
          </label>
          <div class="field-grid-2">
            <label class="field"><span>Длина, мм</span>
              <input class="input" type="number" min="40" max="1500" step="10" id="duct-len-inp" value="${d.lengthMm}">
            </label>
            <label class="field"><span>Цена за метр, ${escXml(getCurrencySymbol(store.state.settings))}</span>
              <input class="input" type="number" min="0" step="any" id="duct-price-inp" value="${toDisplayMoney(d.pricePerM || 0, store.state.settings)}">
            </label>
          </div>
          <div class="field-grid-2">
            <label class="field"><span>X на панели, мм</span>
              <input class="input" type="number" min="0" step="5" id="duct-x-inp" value="${d.xMm ?? 15}">
            </label>
            <label class="field"><span>Y на панели, мм</span>
              <input class="input" type="number" min="0" step="5" id="duct-y-inp" value="${d.yMm ?? 15}">
            </label>
          </div>
          <button class="btn btn-sm btn-secondary btn-block" id="btn-rotate-duct" style="margin-top:6px;">Повернуть на 90°</button>
          <button class="btn btn-sm btn-primary btn-block" id="btn-duct-auto-route" style="margin-top:6px;">Уложить провода в короб</button>
          <div class="muted-hint" style="margin-top:6px;">Отрезок ${((Number(d.lengthMm) || 300) / 1000).toFixed(2)} м ≈ <strong>${fmtMoney(segCost)}</strong></div>
        </div>
        <div class="panel-actions-row">
          <button class="btn btn-secondary" id="btn-dup-duct">Дублировать</button>
          <button class="btn btn-danger" id="btn-del-duct">Удалить короб</button>
        </div>
      </div>
    `;

    this.rightEl.querySelector('#duct-mark-inp').addEventListener('change', (e) => {
      store.updateCableDuct(d.id, { mark: e.target.value });
    });
    this.rightEl.querySelector('#duct-orient-sel').addEventListener('change', (e) => {
      store.updateCableDuct(d.id, { orientation: e.target.value });
    });
    this.rightEl.querySelector('#duct-cat-sel').addEventListener('change', (e) => {
      store.updateCableDuct(d.id, { catalogId: e.target.value });
    });
    this.rightEl.querySelector('#duct-len-inp').addEventListener('change', (e) => {
      store.updateCableDuct(d.id, { lengthMm: Number(e.target.value) });
    });
    this.rightEl.querySelector('#duct-price-inp').addEventListener('change', (e) => {
      store.updateCableDuct(d.id, { pricePerM: fromDisplayMoney(Number(e.target.value) || 0, store.state.settings) });
    });
    this.rightEl.querySelector('#duct-x-inp').addEventListener('change', (e) => {
      store.updateCableDuct(d.id, { xMm: Number(e.target.value) });
    });
    this.rightEl.querySelector('#duct-y-inp').addEventListener('change', (e) => {
      store.updateCableDuct(d.id, { yMm: Number(e.target.value) });
    });
    this.rightEl.querySelector('#btn-rotate-duct').addEventListener('click', () => {
      store.updateCableDuct(d.id, { orientation: d.orientation === 'v' ? 'h' : 'v' });
    });
    this.rightEl.querySelector('#btn-duct-auto-route').addEventListener('click', () => {
      store.autoRouteWiresInDucts({ toggle: false });
    });
    this.rightEl.querySelector('#btn-dup-duct').addEventListener('click', () => {
      store.duplicateCableDuct(d.id);
    });
    this.rightEl.querySelector('#btn-del-duct').addEventListener('click', () => {
      store.deleteCableDuct(d.id);
    });
  }

  _renderOverviewAndDRC() {
    const { project } = store.state;
    const enc = project.enclosure;
    const customSlots = (project.dinRails || []).reduce((s, r) => s + Math.max(2, Number(r.modules) || 12), 0);
    const totalM = enc.rows * enc.modulesPerRow + customSlots;
    const rawUsedM = project.devices
      .filter(d => (!d.mountZone || d.mountZone === 'rail') && d.visualType !== 'vfd')
      .reduce((s, d) => s + (Number(d.modules) || 0), 0);
    const usedM = Math.round(rawUsedM * 10) / 10;
    const vfdCount = project.devices.filter(d => d.visualType === 'vfd').length;
    const pct = totalM > 0 ? Math.min(100, Math.round((rawUsedM / totalM) * 100)) : 0;

    const settings = store.state.settings;
    const routed = routeAllWires(project);
    const consumables = computeConsumables(project, routed, settings);
    const drc = runElectricalDRC(project, routed, settings);

    const busbarsCost = (project.busbars || []).reduce((s, b) => s + (Number(b.price) || 0) + 50, 0);
    const equipCost = (enc.enclosurePrice || 0) + busbarsCost + project.devices.reduce((s, d) => s + (Number(d.price) || 0), 0);
    const consCost = consumables.wiresSummary.reduce((s, w) => s + w.totalPrice, 0) +
      consumables.ferrules.reduce((s, f) => s + f.totalPrice, 0) +
      consumables.dinRailPrice + consumables.stopClampsPrice + (consumables.perfDuctPrice || 0);
    const rates = { ...DEFAULT_RATES, ...(project.rates || {}) };
    const workCost =
      Math.round(usedM * (Number(rates.moduleInstall) || 0)) +
      Math.round(vfdCount * (Number(rates.vfdInstall) || 0)) +
      Math.round(vfdCount * (Number(rates.vfdSetup) || 0)) +
      Math.round(project.wires.length * 2 * (Number(rates.wireEnd) || 0)) +
      Math.round(Number(rates.panelPrep) || 0);
    const withMarkup = (equipCost + consCost + workCost) * (1 + (rates.markupPct || 0) / 100);
    const vatPct = Math.max(0, Number(settings?.vatPct) || 0);
    const grandTotal = withMarkup * (1 + vatPct / 100);

    // Phase loads
    const voltage = Number(settings?.nominalVoltage) || 230;
    const phaseKw = { L: 0, L1: 0, L2: 0, L3: 0 };
    for (const d of project.devices) {
      const kw = Number(d.loadKw) || 0;
      if (kw > 0) phaseKw[d.phase || 'L'] = (phaseKw[d.phase || 'L'] || 0) + kw;
    }
    const maxPhase = Math.max(1, phaseKw.L, phaseKw.L1, phaseKw.L2, phaseKw.L3);
    const is3Phase = phaseKw.L1 > 0 || phaseKw.L2 > 0 || phaseKw.L3 > 0;

    this.rightEl.innerHTML = `
      <div class="panel-header-bar">
        <span>Сводка щита</span>
        <span class="badge">${usedM} / ${totalM}M</span>
      </div>
      <div class="panel-scroll">
        <div class="panel-group">
          <div class="row-between">
            <span class="muted">Заполнение DIN-реек</span>
            <strong>${pct}%</strong>
          </div>
          <div class="progress-bar"><div class="progress-fill ${pct > 85 ? 'warn' : ''}" style="width:${pct}%"></div></div>
          <div class="stat-grid">
            <div class="stat-box"><span>Аппаратов</span><strong>${project.devices.length}</strong></div>
            <div class="stat-box"><span>Проводов</span><strong>${project.wires.length}</strong></div>
            <div class="stat-box"><span>Итого смета</span><strong>${fmtMoney(grandTotal)}</strong></div>
          </div>
        </div>

        <div class="panel-group">
          <div class="group-title">Расчётная нагрузка ${is3Phase ? `(3Ф, ${voltage}В)` : `(1Ф, ${voltage}В)`}</div>
          ${(is3Phase ? ['L1', 'L2', 'L3'] : ['L']).map(ph => {
            const kw = phaseKw[ph] || 0;
            const amps = (kw * 1000 / voltage).toFixed(1);
            const barW = Math.min(100, Math.round((kw / maxPhase) * 100));
            return `
              <div class="phase-row">
                <span class="phase-lbl">${ph}</span>
                <div class="phase-track"><div class="phase-fill phase-${ph}" style="width:${barW}%"></div></div>
                <span class="phase-val">${kw.toFixed(1)} кВт (${amps}А)</span>
              </div>
            `;
          }).join('')}
        </div>

        <div class="panel-group">
          <div class="group-title">Контроль ошибок (DRC) • ${drc.length}</div>
          ${drc.length === 0 ? `
            <div class="drc-ok">Ошибок монтажа и перегрузки клемм не обнаружено.</div>
          ` : `
            <div class="drc-list">
              ${drc.map(item => `
                <div class="drc-item drc-${item.severity}" data-drc-dev="${item.deviceId || ''}" data-drc-wire="${item.wireId || ''}">
                  <div class="drc-title">${escXml(item.title)}</div>
                  <div class="drc-detail">${escXml(item.detail)}</div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    `;

    this.rightEl.querySelectorAll('.drc-item').forEach(el => {
      el.addEventListener('click', () => {
        if (el.dataset.drcDev) store.selectDevice(el.dataset.drcDev);
        else if (el.dataset.drcWire) store.selectWire(el.dataset.drcWire);
      });
    });
  }
}
