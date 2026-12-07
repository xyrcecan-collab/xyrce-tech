import { DUCT_CATALOG, WIRE_NETS, WIRE_SECTIONS } from './catalog.js';
import { CadCanvas } from './canvas.js';
import { renderBomView, renderJournalView, renderStickersView } from './docs.js';
import { SidePanels } from './panels.js';
import { CURRENCIES, formatMoney, fromDisplayMoney, getCurrencySymbol } from './settings.js';
import { store } from './state.js';
import { escXml } from './deviceRenderer.js';

const els = {
  appRoot: document.documentElement,
  projectName: document.getElementById('project-name-input'),
  saveBtn: document.getElementById('btn-save'),
  saveDirtyDot: document.getElementById('save-dirty-dot'),
  undoBtn: document.getElementById('btn-undo'),
  redoBtn: document.getElementById('btn-redo'),
  projectsBtn: document.getElementById('btn-projects'),
  settingsBtn: document.getElementById('btn-settings'),
  themeBtn: document.getElementById('btn-theme'),
  navTabs: document.querySelectorAll('.nav-tab'),

  workspaceView: document.getElementById('workspace-view'),
  docView: document.getElementById('doc-view'),
  leftPanel: document.getElementById('left-panel'),
  rightPanel: document.getElementById('right-panel'),
  canvasContainer: document.getElementById('canvas-container'),
  statusPill: document.getElementById('status-pill'),

  toolBtns: document.querySelectorAll('.tool-btn[data-tool]'),
  shmpTools: document.querySelectorAll('.shmp-only-tool'),
  wireQuickBar: document.getElementById('wire-quick-bar'),
  busbarQuickBar: document.getElementById('busbar-quick-bar'),
  railQuickBar: document.getElementById('rail-quick-bar'),
  ductQuickBar: document.getElementById('duct-quick-bar'),
  netQuickSel: document.getElementById('quick-net-sel'),
  secQuickSel: document.getElementById('quick-sec-sel'),
  busbarPolesSel: document.getElementById('quick-busbar-poles'),
  busbarSideSel: document.getElementById('quick-busbar-side'),
  railModulesSel: document.getElementById('quick-rail-modules'),
  ductModelSel: document.getElementById('quick-duct-model'),
  ductOrientSel: document.getElementById('quick-duct-orient'),
  ductLenInp: document.getElementById('quick-duct-len'),
  routeDuctsBtn: document.getElementById('btn-route-ducts'),
  plastronToggleBtn: document.getElementById('btn-plastron-toggle'),
  fitBtn: document.getElementById('btn-fit'),
  zoomLabel: document.getElementById('zoom-label'),

  projectsModal: document.getElementById('projects-modal'),
  projectsModalBody: document.getElementById('projects-modal-body'),
  customModal: document.getElementById('custom-modal'),
  settingsModal: document.getElementById('settings-modal'),
  csvFileInput: document.getElementById('csv-file-input'),
  jsonImportInput: document.getElementById('json-import-input')
};

const canvas = new CadCanvas(els.canvasContainer);

const panels = new SidePanels(
  els.leftPanel,
  els.rightPanel,
  () => canvas.render(),
  () => canvas.fitToView(),
  () => openCustomDeviceModal(),
  () => els.csvFileInput.click()
);

let lastDuctCurKey = null;
function populateQuickDuctModels() {
  const s = store.state.settings;
  const key = `${s?.currency}|${s?.customCurrencySymbol}|${s?.currencyRate}`;
  if (key === lastDuctCurKey && els.ductModelSel.options.length > 0) return;
  lastDuctCurKey = key;
  const curVal = store.state.ui.ductDefaults?.catalogId || 'duct-40x40';
  els.ductModelSel.innerHTML = DUCT_CATALOG.map(d =>
    `<option value="${d.id}">${d.brand} ${d.widthMm}×${d.depthMm} (${formatMoney(d.pricePerM, s)}/м)</option>`
  ).join('');
  els.ductModelSel.value = curVal;
}

// Populate quick wire bar
function populateQuickWireBar() {
  els.netQuickSel.innerHTML = WIRE_NETS.map(n =>
    `<option value="${n.id}">${n.short} — ${n.label}</option>`
  ).join('');
  els.secQuickSel.innerHTML = WIRE_SECTIONS.map(s =>
    `<option value="${s}">${s} мм²</option>`
  ).join('');
  populateQuickDuctModels();
}

function updateStatusPill(state) {
  const { ui, serverOnline, lastSavedAt } = state;
  const srvText = serverOnline
    ? (lastSavedAt ? `Сохранено в ${lastSavedAt}` : 'Сервер активен')
    : 'Автономный режим (localStorage)';

  els.statusPill.classList.toggle('status-pill-warn', ui.statusNotice?.kind === 'warn');
  els.statusPill.classList.toggle('status-pill-success', ui.statusNotice?.kind === 'success');

  if (ui.statusNotice?.text) {
    els.statusPill.innerHTML = `<span>${escXml(ui.statusNotice.text)}</span><span>•</span><span>${srvText}</span>`;
    return;
  }

  let hint = 'Перетащите модуль из каталога или кликните по клемме для проводки';
  if (ui.tool === 'wire' && !ui.pendingWireStart) {
    hint = 'Инструмент «Провод»: кликните клемму (в клемму автомата — до 2 проводников)';
  } else if (ui.pendingWireStart) {
    hint = 'Выберите конечную клемму для завершения провода (Esc — отмена)';
  } else if (ui.tool === 'busbar') {
    const p = ui.busbarDefaults?.poles || 3;
    const s = ui.busbarDefaults?.side === 'bottom' ? 'снизу' : 'сверху';
    hint = ui.pendingBusbarStart
      ? `Шина ${p}P ${s}: кликните последний автомат этого же ряда`
      : `Шина ${p}P ${s}: кликните первый и последний автомат ряда (или один для 3M)`;
  } else if (ui.tool === 'place_rail') {
    hint = 'Кликните на монтажную панель ЩМП, чтобы установить DIN-рейку (Esc — отмена)';
  } else if (ui.tool === 'place_duct') {
    hint = 'Кликните или протяните мышью по панели, чтобы установить перфокороб (Esc — отмена)';
  } else if (ui.tool === 'note') {
    hint = 'Кликните на схему для добавления текстовой заметки';
  }

  els.statusPill.innerHTML = `<span>${hint}</span><span>•</span><span>${srvText}</span>`;
}

function renderApp() {
  const state = store.state;
  const { project, ui } = state;

  els.appRoot.setAttribute('data-theme', ui.theme);
  els.themeBtn.textContent = ui.theme === 'dark' ? '☀' : '☾';

  if (document.activeElement !== els.projectName) {
    els.projectName.value = project.name || 'Электрощит';
  }
  els.saveDirtyDot.style.display = state.dirty ? 'inline-block' : 'none';

  els.navTabs.forEach(t => t.classList.toggle('active', t.dataset.tab === ui.activeTab));

  if (ui.activeTab === 'layout') {
    els.workspaceView.style.display = 'grid';
    els.docView.style.display = 'none';

    const isShmp = project.enclosure.enclosureType === 'shmp';
    els.shmpTools.forEach(b => {
      b.style.display = isShmp ? '' : 'none';
    });
    if (!isShmp && (ui.tool === 'place_rail' || ui.tool === 'place_duct')) {
      ui.tool = 'select';
    }

    els.toolBtns.forEach(b => b.classList.toggle('active', b.dataset.tool === ui.tool));
    els.wireQuickBar.style.display = (ui.tool === 'busbar' || ui.tool === 'place_rail' || ui.tool === 'place_duct') ? 'none' : 'flex';
    els.busbarQuickBar.style.display = ui.tool === 'busbar' ? 'flex' : 'none';
    els.railQuickBar.style.display = ui.tool === 'place_rail' ? 'flex' : 'none';
    els.ductQuickBar.style.display = ui.tool === 'place_duct' ? 'flex' : 'none';

    els.netQuickSel.value = ui.wireDefaults.net;
    els.secQuickSel.value = String(ui.wireDefaults.section);
    els.busbarPolesSel.value = String(ui.busbarDefaults?.poles || 3);
    els.busbarSideSel.value = ui.busbarDefaults?.side || 'top';
    els.railModulesSel.value = String(ui.railDefaults?.modules || 12);
    populateQuickDuctModels();
    els.ductModelSel.value = ui.ductDefaults?.catalogId || 'duct-40x40';
    els.ductOrientSel.value = ui.ductDefaults?.orientation || 'h';
    if (document.activeElement !== els.ductLenInp) {
      els.ductLenInp.value = String(ui.ductDefaults?.lengthMm || 350);
    }
    els.plastronToggleBtn.classList.toggle('active', ui.layers.plastron);
    const ducts = project.cableDucts || [];
    const hasActiveDucts = project.enclosure.showPerforatedDucts !== false && ducts.length > 0;
    els.routeDuctsBtn.style.display = (isShmp || ducts.length > 0) ? '' : 'none';
    const isDuctRouteActive = Boolean(project.enclosure.routeWiresInDucts) && hasActiveDucts;
    els.routeDuctsBtn.classList.toggle('active', isDuctRouteActive);
    els.routeDuctsBtn.title = !hasActiveDucts
      ? 'Сначала установите перфорированный кабель-канал (короб)'
      : (isDuctRouteActive
        ? 'Автоукладка в короба включена (нажмите для отключения или пересчёта)'
        : 'Автоматически уложить провода в установленные перфорированные кабель-каналы');
    els.zoomLabel.textContent = Math.round(ui.zoom * 100) + '%';

    panels.renderLeft();
    canvas.render();
    panels.renderRight();
    updateStatusPill(state);
  } else {
    els.workspaceView.style.display = 'none';
    els.docView.style.display = 'block';

    if (ui.activeTab === 'bom') {
      renderBomView(els.docView);
    } else if (ui.activeTab === 'journal') {
      renderJournalView(els.docView, (wireId) => {
        store.setUI({ activeTab: 'layout' });
        store.selectWire(wireId);
      });
    } else if (ui.activeTab === 'stickers') {
      renderStickersView(els.docView, canvas);
    }
  }
}

// ===== MODALS =====
async function openProjectsModal() {
  els.projectsModal.classList.add('open');
  await store.loadProjectList();
  renderProjectsModalBody();
}

function renderProjectsModalBody() {
  const { projectList, project } = store.state;
  els.projectsModalBody.innerHTML = `
    <div style="display:flex; gap:8px; margin-bottom:12px; flex-wrap:wrap;">
      <button class="btn btn-primary" id="pm-new-empty">+ Новый пустой щит</button>
      <button class="btn btn-secondary" id="pm-export-json">Экспорт текущего (.json)</button>
      <button class="btn btn-secondary" id="pm-import-json">Импорт .json</button>
    </div>
    <div class="group-title">Сохранённые проекты (${projectList.length})</div>
    ${projectList.length === 0 ? '<p class="muted">Пока нет сохранённых проектов на диске. Нажмите «Сохранить» в верхней панели.</p>' : `
      <div>
        ${projectList.map(p => `
          <div class="proj-list-item">
            <div>
              <strong>${escXml(p.name)}</strong> ${p.id === project.id ? '<span class="badge">Открыт</span>' : ''}
              <div class="muted" style="font-size:11.5px; margin-top:2px;">
                ${p.rows}×${p.modulesPerRow}M • Аппаратов: ${p.deviceCount} • Проводов: ${p.wireCount}
              </div>
            </div>
            <div style="display:flex; gap:6px;">
              <button class="btn btn-sm btn-primary" data-open-proj="${escXml(p.id)}">Открыть</button>
              <button class="btn btn-sm btn-danger" data-del-proj="${escXml(p.id)}">Удалить</button>
            </div>
          </div>
        `).join('')}
      </div>
    `}
  `;

  els.projectsModalBody.querySelector('#pm-new-empty').addEventListener('click', () => {
    const name = prompt('Название нового проекта:', 'Новый электрощит');
    if (name) {
      store.createEmptyProject(name.trim());
      els.projectsModal.classList.remove('open');
      setTimeout(() => canvas.fitToView(), 30);
    }
  });

  els.projectsModalBody.querySelector('#pm-export-json').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(store.state.project, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${store.state.project.id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  els.projectsModalBody.querySelector('#pm-import-json').addEventListener('click', () => {
    els.jsonImportInput.click();
  });

  els.projectsModalBody.querySelectorAll('[data-open-proj]').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await store.openProject(btn.dataset.openProj);
        els.projectsModal.classList.remove('open');
        setTimeout(() => canvas.fitToView(), 30);
      } catch (err) {
        alert(err.message);
      }
    });
  });

  els.projectsModalBody.querySelectorAll('[data-del-proj]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('Удалить проект с диска?')) return;
      await store.deleteProjectById(btn.dataset.delProj);
      renderProjectsModalBody();
    });
  });
}

function openCustomDeviceModal() {
  const lbl = document.getElementById('custom-price-lbl');
  if (lbl) lbl.textContent = `Цена, ${getCurrencySymbol(store.state.settings)}`;
  els.customModal.classList.add('open');
}

function populateSettingsModal() {
  const s = store.state.settings;
  const curSel = document.getElementById('set-currency');
  curSel.innerHTML = Object.values(CURRENCIES).map(c =>
    `<option value="${c.code}">${c.name} — ${c.symbol}</option>`
  ).join('');
  curSel.value = s.currency || 'RUB';

  const customWrap = document.getElementById('set-custom-sym-wrap');
  customWrap.style.display = curSel.value === 'CUSTOM' ? 'flex' : 'none';
  document.getElementById('set-custom-sym').value = s.customCurrencySymbol || '¤';
  document.getElementById('set-currency-rate').value = s.currencyRate ?? 1;
  document.getElementById('set-auto-convert').checked = s.autoConvertPrices !== false;
  document.getElementById('set-wire-reserve').value = s.wireReservePct ?? 15;
  document.getElementById('set-vat-pct').value = s.vatPct ?? 0;

  document.getElementById('set-voltage').value = String(s.nominalVoltage || 230);
  document.getElementById('set-snap-step').value = String(s.snapStep || 0.5);
  document.getElementById('set-min-reserve').value = s.minReservePct ?? 15;
  document.getElementById('set-max-imbalance').value = s.maxPhaseImbalancePct ?? 35;
  document.getElementById('set-auto-infer').checked = s.autoInferNet !== false;
  document.getElementById('set-auto-save').checked = Boolean(s.autoSave);

  document.getElementById('set-theme').value = store.state.ui.theme || 'dark';
  document.getElementById('set-company').value = s.companyName || '';
  document.getElementById('set-engineer').value = s.engineerName || '';
  document.getElementById('set-contact').value = s.companyContact || '';
}

function openSettingsModal() {
  populateSettingsModal();
  els.settingsModal.classList.add('open');
}

// ===== EVENT WIRING =====
populateQuickWireBar();

els.navTabs.forEach(tab => {
  tab.addEventListener('click', () => store.setUI({ activeTab: tab.dataset.tab }));
});

els.projectName.addEventListener('change', () => {
  store.updateProjectMeta({ name: els.projectName.value.trim() || 'Электрощит' });
});

els.saveBtn.addEventListener('click', async () => {
  const ok = await store.saveProject();
  els.saveBtn.textContent = ok ? 'Сохранено ✓' : 'Сохранено (локально)';
  setTimeout(() => {
    els.saveBtn.innerHTML = 'Сохранить <span class="dirty-dot" id="save-dirty-dot"></span>';
    els.saveDirtyDot = document.getElementById('save-dirty-dot');
    els.saveDirtyDot.style.display = store.state.dirty ? 'inline-block' : 'none';
  }, 1500);
});

els.undoBtn.addEventListener('click', () => store.undo());
els.redoBtn.addEventListener('click', () => store.redo());
els.projectsBtn.addEventListener('click', openProjectsModal);
els.settingsBtn.addEventListener('click', openSettingsModal);
els.themeBtn.addEventListener('click', () => store.toggleTheme());

els.toolBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    store.setUI({ tool: btn.dataset.tool, pendingWireStart: null, pendingBusbarStart: null });
  });
});

els.netQuickSel.addEventListener('change', () => {
  store.setWireDefault({ net: els.netQuickSel.value });
});
els.secQuickSel.addEventListener('change', () => {
  store.setWireDefault({ section: Number(els.secQuickSel.value) });
});
els.busbarPolesSel.addEventListener('change', () => {
  store.setBusbarDefault({ poles: Number(els.busbarPolesSel.value) });
});
els.busbarSideSel.addEventListener('change', () => {
  store.setBusbarDefault({ side: els.busbarSideSel.value });
});
els.railModulesSel.addEventListener('change', () => {
  store.setRailDefault({ modules: Number(els.railModulesSel.value) || 12 });
});
els.ductModelSel.addEventListener('change', () => {
  store.setDuctDefault({ catalogId: els.ductModelSel.value });
});
els.ductOrientSel.addEventListener('change', () => {
  store.setDuctDefault({ orientation: els.ductOrientSel.value });
});
els.ductLenInp.addEventListener('input', () => {
  const val = Number(els.ductLenInp.value);
  if (!Number.isNaN(val) && val >= 40) {
    store.state.ui.ductDefaults.lengthMm = Math.min(1200, Math.round(val));
  }
});
els.ductLenInp.addEventListener('change', () => {
  store.setDuctDefault({ lengthMm: Math.max(40, Math.min(1200, Number(els.ductLenInp.value) || 350)) });
});
els.ductLenInp.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    els.ductLenInp.blur();
  }
});
els.routeDuctsBtn.addEventListener('click', () => {
  const res = store.autoRouteWiresInDucts({ toggle: true });
  if (!res.ok) {
    alert('На схеме нет перфорированных кабель-каналов. Добавьте короб инструментом «+ Перфокороб» или кнопкой «Авторамка коробов».');
  }
});
els.plastronToggleBtn.addEventListener('click', () => {
  store.setLayer('plastron', !store.state.ui.layers.plastron);
});
els.fitBtn.addEventListener('click', () => canvas.fitToView());

document.querySelectorAll('[data-close-modal]').forEach(btn => {
  btn.addEventListener('click', () => {
    btn.closest('.modal-backdrop').classList.remove('open');
  });
});

// Custom device submit
document.getElementById('custom-dev-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const modules = Math.max(0.5, Number(fd.get('modules')) || 1);
  const poles = Math.max(1, Math.min(4, Math.round(modules)));
  const terms = [];
  for (let i = 0; i < poles; i++) {
    const ratio = (i + 0.5) / poles;
    terms.push({ id: `t${i + 1}`, label: `${i * 2 + 1}`, side: 'top', offsetRatio: ratio, poleType: 'L' });
    terms.push({ id: `b${i + 1}`, label: `${i * 2 + 2}`, side: 'bottom', offsetRatio: ratio, poleType: 'L' });
  }
  const newItem = {
    id: 'custom_' + Date.now().toString(36),
    category: fd.get('category') || 'smart',
    brand: fd.get('brand') || 'Custom',
    model: fd.get('model') || 'MOD-1',
    article: fd.get('article') || '',
    name: fd.get('name') || 'Пользовательский модуль',
    shortLabel: fd.get('shortLabel') || fd.get('name') || 'Модуль',
    modules,
    heightMm: 85,
    visualType: fd.get('visualType') || 'mcb',
    defaultDesignationPrefix: fd.get('prefix') || 'A',
    rating: fd.get('rating') || '',
    ratedAmps: fd.get('ratedAmps') ? Number(fd.get('ratedAmps')) : null,
    poles,
    price: fromDisplayMoney(Number(fd.get('price')) || 0, store.state.settings),
    terminals: terms
  };
  await store.addCustomCatalogItems([newItem]);
  panels.renderLeft(true);
  els.customModal.classList.remove('open');
  e.target.reset();
});

// CSV import into catalog
els.csvFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const imported = [];
  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i].split(/[;,]/).map(c => c.trim().replace(/^"|"$/g, ''));
    if (i === 0 && /brand|бренд|name|наимен/i.test(cols.join(' '))) continue;
    if (cols.length < 4) continue;
    const [brand, model, article, name, modStr, rating, priceStr] = cols;
    const modules = Math.max(0.5, Number(modStr) || 1);
    const poles = Math.max(1, Math.min(4, Math.round(modules)));
    const terms = [];
    for (let p = 0; p < poles; p++) {
      const ratio = (p + 0.5) / poles;
      terms.push({ id: `t${p + 1}`, label: `${p + 1}`, side: 'top', offsetRatio: ratio, poleType: 'L' });
      terms.push({ id: `b${p + 1}`, label: `${p + 1}'`, side: 'bottom', offsetRatio: ratio, poleType: 'L' });
    }
    imported.push({
      id: `csv_${Date.now().toString(36)}_${i}`,
      category: 'smart',
      brand: brand || 'CSV',
      model: model || name,
      article: article || '',
      name: name || model,
      shortLabel: (name || model).slice(0, 14),
      modules,
      heightMm: 85,
      visualType: 'mcb',
      defaultDesignationPrefix: 'A',
      rating: rating || '',
      ratedAmps: null,
      poles,
      price: Number(priceStr) || 0,
      terminals: terms
    });
  }
  if (imported.length > 0) {
    await store.addCustomCatalogItems(imported);
    panels.renderLeft(true);
    alert(`Импортировано позиций в каталог: ${imported.length}`);
  } else {
    alert('Не удалось распознать строки CSV. Формат: Бренд;Модель;Артикул;Название;Модули;Номинал;Цена');
  }
  els.csvFileInput.value = '';
});

// JSON Project import
els.jsonImportInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const obj = JSON.parse(await file.text());
    store.importProjectJson(obj);
    els.projectsModal.classList.remove('open');
    setTimeout(() => canvas.fitToView(), 30);
  } catch (err) {
    alert('Ошибка импорта: ' + err.message);
  }
  els.jsonImportInput.value = '';
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag);

  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
    e.preventDefault();
    els.saveBtn.click();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey) {
    if (inInput) return;
    e.preventDefault();
    store.undo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
    if (inInput) return;
    e.preventDefault();
    store.redo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD') {
    if (inInput) return;
    e.preventDefault();
    const ui = store.state.ui;
    if (ui.selectedDeviceIds[0]) store.duplicateDevice(ui.selectedDeviceIds[0]);
    else if (ui.selectedRailId) store.duplicateCustomRail(ui.selectedRailId);
    else if (ui.selectedDuctId) store.duplicateCableDuct(ui.selectedDuctId);
    return;
  }

  if (inInput) return;

  if (e.key === 'Escape') {
    store.setUI({ pendingWireStart: null, pendingBusbarStart: null, tool: 'select' });
  } else if (e.code === 'KeyV') {
    store.setUI({ tool: 'select' });
  } else if (e.code === 'KeyW') {
    store.setUI({ tool: 'wire' });
  } else if (e.code === 'KeyB') {
    store.setUI({ tool: 'busbar' });
  } else if (e.code === 'KeyR' && store.state.project.enclosure.enclosureType === 'shmp') {
    store.setUI({ tool: 'place_rail' });
  } else if (e.code === 'KeyK' && store.state.project.enclosure.enclosureType === 'shmp') {
    store.setUI({ tool: 'place_duct' });
  } else if (e.code === 'KeyT') {
    store.setUI({ tool: 'note' });
  } else if (e.code === 'KeyF') {
    canvas.fitToView();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    const ui = store.state.ui;
    if (ui.selectedDeviceIds.length > 0) {
      for (const id of [...ui.selectedDeviceIds]) store.deleteDevice(id);
    } else if (ui.selectedBusbarId) {
      store.deleteBusbar(ui.selectedBusbarId);
    } else if (ui.selectedWireId) {
      store.deleteWire(ui.selectedWireId);
    } else if (ui.selectedRailId) {
      store.deleteCustomRail(ui.selectedRailId);
    } else if (ui.selectedDuctId) {
      store.deleteCableDuct(ui.selectedDuctId);
    } else if (ui.selectedAnnotationId) {
      store.deleteAnnotation(ui.selectedAnnotationId);
    }
  }
});

// Settings modal events
document.getElementById('set-currency').addEventListener('change', (e) => {
  const code = e.target.value;
  const meta = CURRENCIES[code] || CURRENCIES.RUB;
  document.getElementById('set-currency-rate').value = meta.defaultRate;
  document.getElementById('set-custom-sym-wrap').style.display = code === 'CUSTOM' ? 'flex' : 'none';
});

document.getElementById('btn-reset-rate').addEventListener('click', () => {
  const code = document.getElementById('set-currency').value;
  const meta = CURRENCIES[code] || CURRENCIES.RUB;
  document.getElementById('set-currency-rate').value = meta.defaultRate;
});

document.getElementById('btn-reset-settings').addEventListener('click', async () => {
  await store.resetSettings();
  populateSettingsModal();
  panels.renderLeft(true);
  panels.renderRight(true);
});

document.getElementById('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const patch = {
    currency: document.getElementById('set-currency').value,
    customCurrencySymbol: document.getElementById('set-custom-sym').value.trim() || '¤',
    currencyRate: Math.max(0.0001, Number(document.getElementById('set-currency-rate').value) || 1),
    autoConvertPrices: document.getElementById('set-auto-convert').checked,
    wireReservePct: Math.max(0, Number(document.getElementById('set-wire-reserve').value) || 0),
    vatPct: Math.max(0, Number(document.getElementById('set-vat-pct').value) || 0),
    nominalVoltage: Number(document.getElementById('set-voltage').value) || 230,
    snapStep: Number(document.getElementById('set-snap-step').value) || 0.5,
    minReservePct: Math.max(0, Number(document.getElementById('set-min-reserve').value) || 0),
    maxPhaseImbalancePct: Math.max(5, Number(document.getElementById('set-max-imbalance').value) || 35),
    autoInferNet: document.getElementById('set-auto-infer').checked,
    autoSave: document.getElementById('set-auto-save').checked,
    companyName: document.getElementById('set-company').value.trim(),
    engineerName: document.getElementById('set-engineer').value.trim(),
    companyContact: document.getElementById('set-contact').value.trim()
  };
  const nextTheme = document.getElementById('set-theme').value;
  if (nextTheme !== store.state.ui.theme) {
    store.state.ui.theme = nextTheme;
    localStorage.setItem('xyrce_theme', nextTheme);
  }
  await store.updateSettings(patch);
  panels.renderLeft(true);
  panels.renderRight(true);
  els.settingsModal.classList.remove('open');
});

// Boot
store.subscribe(() => renderApp());
renderApp();
setTimeout(() => canvas.fitToView(), 40);
store.loadSettings();
store.loadProjectList();
store.loadCustomCatalog();
