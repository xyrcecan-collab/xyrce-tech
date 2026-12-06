import { DEFAULT_RATES, WIRE_NETS } from './catalog.js';
import { computeConsumables, getEnclosureLayout, routeAllWires } from './router.js';
import { formatMoney, fromDisplayMoney, getCurrencySymbol, toDisplayMoney } from './settings.js';
import { store } from './state.js';
import { escXml } from './deviceRenderer.js';
import { buildXlsxBlob } from './xlsx.js';

function fmtNum(n, dec = 0) {
  return Number(n || 0).toLocaleString('ru-RU', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec
  });
}

function downloadBlob(filename, content, mimeType) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildBomData(project, settings) {
  const routed = routeAllWires(project);
  const cons = computeConsumables(project, routed, settings);
  const enc = project.enclosure;
  const rates = { ...DEFAULT_RATES, ...(project.rates || {}) };

  // Group equipment by catalog/model/price
  const equipMap = new Map();
  equipMap.set('__enclosure__', {
    key: '__enclosure__',
    isEnclosure: true,
    category: 'Корпус',
    brand: 'Корпус',
    model: enc.name,
    article: enc.ip || 'IP41',
    name: enc.name.includes('(') ? enc.name : `${enc.name} (${enc.rows}×${enc.modulesPerRow}M)`,
    qty: 1,
    unit: 'шт',
    price: Number(enc.enclosurePrice) || 0,
    deviceIds: []
  });

  for (const d of project.devices) {
    const key = `${d.brand}|${d.model}|${d.article}|${d.price}`;
    if (!equipMap.has(key)) {
      equipMap.set(key, {
        key,
        isEnclosure: false,
        category: d.visualType === 'vfd' ? 'Частотный преобразователь' : (d.mountZone === 'plate' ? 'Монтажная панель' : 'Модульное'),
        brand: d.brand,
        model: d.model,
        article: d.article || '—',
        name: d.name,
        qty: 0,
        unit: 'шт',
        price: Number(d.price) || 0,
        deviceIds: []
      });
    }
    const row = equipMap.get(key);
    row.qty += 1;
    row.deviceIds.push(d.id);
  }

  for (const b of (project.busbars || [])) {
    const key = `bus|${b.brand}|${b.poles}|${b.pinType}|${b.modules}|${b.price}`;
    if (!equipMap.has(key)) {
      equipMap.set(key, {
        key,
        isEnclosure: false,
        category: 'Шина-гребёнка',
        brand: b.brand || 'Chint',
        model: b.model || `Шина ${b.poles}P ${b.pinType} ${b.ratedAmps || 63}A`,
        article: b.article || `BUS-${b.poles}P-${b.modules}M`,
        name: `Шина соединительная ${b.poles}P ${b.pinType || 'PIN'} ${b.ratedAmps || 63}А (${b.modules}M, ${b.side === 'bottom' ? 'снизу' : 'сверху'})`,
        qty: 0,
        unit: 'шт',
        price: Number(b.price) || 0,
        deviceIds: [],
        busbarIds: []
      });
    }
    const bRow = equipMap.get(key);
    bRow.qty += 1;
    bRow.busbarIds.push(b.id);
  }

  if ((project.busbars || []).length > 0) {
    equipMap.set('__busbar_caps__', {
      key: '__busbar_caps__',
      isEnclosure: false,
      category: 'Комплектующие',
      brand: 'Chint',
      model: 'Торцевая заглушка',
      article: 'BUS-CAP',
      name: 'Заглушка торцевая изоляционная для шины-гребёнки',
      qty: (project.busbars || []).length * 2,
      unit: 'шт',
      price: 25,
      deviceIds: []
    });
  }

  const equipRows = Array.from(equipMap.values()).map(r => ({
    ...r,
    sum: r.qty * r.price
  }));

  const usedModules = Math.round(
    project.devices
      .filter(d => (!d.mountZone || d.mountZone === 'rail') && d.visualType !== 'vfd')
      .reduce((s, d) => s + (Number(d.modules) || 0), 0) * 10
  ) / 10;
  const vfdCount = project.devices.filter(d => d.visualType === 'vfd').length;
  const wireEnds = project.wires.length * 2;

  const workRows = [
    { id: 'moduleInstall', name: 'Установка и расключение модулей на DIN-рейку', qty: usedModules, unit: 'мод.', rate: Number(rates.moduleInstall) || 0 },
    ...(vfdCount > 0 ? [
      { id: 'vfdInstall', name: 'Монтаж и подключение частотного преобразователя (ПЧ)', qty: vfdCount, unit: 'шт', rate: Number(rates.vfdInstall ?? DEFAULT_RATES.vfdInstall) || 0 },
      { id: 'vfdSetup', name: 'Настройка и параметрирование частотного преобразователя (ПЧ)', qty: vfdCount, unit: 'шт', rate: Number(rates.vfdSetup ?? DEFAULT_RATES.vfdSetup) || 0 }
    ] : []),
    { id: 'wireEnd', name: 'Разделка, опрессовка НШВИ и подключение концов проводов', qty: wireEnds, unit: 'конец', rate: Number(rates.wireEnd) || 0 },
    { id: 'panelPrep', name: 'Слесарная подготовка корпуса, маркировка и проверка', qty: 1, unit: 'щит', rate: Number(rates.panelPrep) || 0 }
  ].map(w => ({ ...w, sum: Math.round(w.qty * w.rate) }));

  const equipTotal = equipRows.reduce((s, r) => s + r.sum, 0);
  const consTotal =
    cons.wiresSummary.reduce((s, w) => s + w.totalPrice, 0) +
    cons.ferrules.reduce((s, f) => s + f.totalPrice, 0) +
    cons.dinRailPrice +
    cons.stopClampsPrice +
    (cons.perfDuctPrice || 0);
  const workTotal = workRows.reduce((s, r) => s + r.sum, 0);
  const subTotal = equipTotal + consTotal + workTotal;
  const markupPct = Number(rates.markupPct) || 0;
  const withMarkup = subTotal * (1 + markupPct / 100);
  const vatPct = Math.max(0, Number(settings?.vatPct) || 0);
  const vatAmount = withMarkup * (vatPct / 100);
  const grandTotal = withMarkup + vatAmount;

  return { routed, cons, equipRows, workRows, equipTotal, consTotal, workTotal, markupPct, vatPct, vatAmount, grandTotal, rates };
}

function buildExcelWorkbook(project, bom, settings) {
  const sym = getCurrencySymbol(settings);
  const moneyVal = (base) => toDisplayMoney(base, settings);
  const projTitle = project.name || 'Электрощит';
  const dateStr = new Date().toLocaleDateString('ru-RU');
  const subtitle = `${project.enclosure?.name || ''} • Сформировано: ${dateStr} • Валюта: ${sym}`;

  const c = (v, s = 0) => ({ v, s });
  const headerRow = (cols) => ({ height: 26, cells: cols.map(lbl => c(lbl, 3)) });

  // Sheet 1: Спецификация оборудования
  const specRows = [
    { height: 26, cells: [c(`Спецификация оборудования: ${projTitle}`, 1), c('', 1), c('', 1), c('', 1), c('', 1), c('', 1), c('', 1), c('', 1)] },
    { height: 18, cells: [c(subtitle, 2), c('', 2), c('', 2), c('', 2), c('', 2), c('', 2), c('', 2), c('', 2)] },
    headerRow(['№', 'Наименование', 'Бренд', 'Модель / Артикул', 'Кол-во', 'Ед.', `Цена, ${sym}`, `Сумма, ${sym}`]),
    ...bom.equipRows.map((r, i) => [
      c(i + 1, 4),
      c(r.name, 12),
      c(r.brand, 4),
      c(`${r.model}${r.article && r.article !== '—' ? ` (${r.article})` : ''}`, 12),
      c(r.qty, 5),
      c(r.unit, 4),
      c(moneyVal(r.price), 6),
      c(moneyVal(r.sum), 6)
    ]),
    {
      height: 22,
      cells: [
        c('', 7),
        c('Итого оборудование:', 7),
        c('', 7),
        c('', 7),
        c('', 7),
        c('', 7),
        c('', 7),
        c(moneyVal(bom.equipTotal), 9)
      ]
    }
  ];

  // Sheet 2: Расходные материалы
  const consRows = [
    { height: 26, cells: [c(`Кабельно-проводниковая продукция и расходники: ${projTitle}`, 1), c('', 1), c('', 1), c('', 1), c('', 1), c('', 1)] },
    { height: 18, cells: [c(subtitle, 2), c('', 2), c('', 2), c('', 2), c('', 2), c('', 2)] },
    headerRow(['Позиция', 'Детали / Цепь', 'Кол-во', 'Ед.', `Цена, ${sym}`, `Сумма, ${sym}`]),
    ...bom.cons.wiresSummary.map(w => [
      c(`${w.grade} ${w.section} мм²`, 12),
      c(`${w.netLabel} (${w.count} отр., +${bom.cons.wireReservePct}% запас)`, 12),
      c(w.withReserveM, 5),
      c('м', 4),
      c(moneyVal(w.pricePerM), 6),
      c(moneyVal(w.totalPrice), 6)
    ]),
    ...bom.cons.ferrules.map(f => [
      c(`Наконечник втулочный ${f.type}`, 12),
      c(`Под сечение ${f.section} мм²`, 12),
      c(f.qty, 5),
      c('шт', 4),
      c(moneyVal(f.unitPrice), 6),
      c(moneyVal(f.totalPrice), 6)
    ]),
    [
      c('DIN-рейка перфорированная 35×7.5', 12),
      c(`Оцинкованная сталь (${bom.cons.dinRailCount} шт.)`, 12),
      c(bom.cons.dinRailM, 5),
      c('м', 4),
      c(moneyVal(260), 6),
      c(moneyVal(bom.cons.dinRailPrice), 6)
    ],
    [
      c('Стопор-ограничитель на DIN-рейку', 12),
      c('Фиксация модулей (по 2 шт./рейка)', 12),
      c(bom.cons.stopClampsQty, 5),
      c('шт', 4),
      c(moneyVal(45), 6),
      c(moneyVal(bom.cons.stopClampsPrice), 6)
    ],
    ...(bom.cons.perfDuctGroups || []).map(g => [
      c(`Перфокороб ${g.brand} ${g.model} (${g.widthMm}×${g.depthMm} мм)`, 12),
      c(`${g.segments} отр. на монтажной панели ЩМП`, 12),
      c(g.lengthM, 5),
      c('м', 4),
      c(moneyVal(g.pricePerM), 6),
      c(moneyVal(g.totalPrice), 6)
    ]),
    {
      height: 22,
      cells: [
        c('Итого расходные материалы:', 7),
        c('', 7),
        c('', 7),
        c('', 7),
        c('', 7),
        c(moneyVal(bom.consTotal), 9)
      ]
    }
  ];

  // Sheet 3: Сборочные работы и сводный итог
  const workSheetRows = [
    { height: 26, cells: [c(`Сборочные работы и сводная смета: ${projTitle}`, 1), c('', 1), c('', 1), c('', 1), c('', 1)] },
    { height: 18, cells: [c(subtitle, 2), c('', 2), c('', 2), c('', 2), c('', 2)] },
    headerRow(['Вид работ / Раздел сметы', 'Объём', 'Ед.', `Тариф, ${sym}`, `Сумма, ${sym}`]),
    ...bom.workRows.map(w => [
      c(w.name, 12),
      c(w.qty, 5),
      c(w.unit, 4),
      c(moneyVal(w.rate), 6),
      c(moneyVal(w.sum), 6)
    ]),
    {
      height: 22,
      cells: [
        c('Итого сборочные работы:', 7),
        c('', 7),
        c('', 7),
        c('', 7),
        c(moneyVal(bom.workTotal), 9)
      ]
    },
    { height: 12, cells: [] },
    [c('Оборудование и корпус', 12), c('', 0), c('', 0), c('', 0), c(moneyVal(bom.equipTotal), 6)],
    [c('Провода и расходные материалы', 12), c('', 0), c('', 0), c('', 0), c(moneyVal(bom.consTotal), 6)],
    [c('Сборочные работы', 12), c('', 0), c('', 0), c('', 0), c(moneyVal(bom.workTotal), 6)],
    ...(bom.markupPct > 0 ? [[
      c(`Наценка / коэффициент (${bom.markupPct}%)`, 12),
      c(bom.markupPct, 5),
      c('%', 4),
      c('', 0),
      c(moneyVal((bom.equipTotal + bom.consTotal + bom.workTotal) * (bom.markupPct / 100)), 6)
    ]] : []),
    ...(bom.vatPct > 0 ? [[
      c(`НДС (${bom.vatPct}%)`, 12),
      c(bom.vatPct, 5),
      c('%', 4),
      c('', 0),
      c(moneyVal(bom.vatAmount), 6)
    ]] : []),
    {
      height: 24,
      cells: [
        c('ИТОГО ПО ПРОЕКТУ:', 10),
        c('', 10),
        c('', 10),
        c('', 10),
        c(moneyVal(bom.grandTotal), 11)
      ]
    }
  ];

  // Sheet 4: Кабельный журнал
  const devMap = new Map(project.devices.map(d => [d.id, d]));
  const journalRows = [
    { height: 26, cells: [c(`Кабельный журнал соединений: ${projTitle}`, 1), c('', 1), c('', 1), c('', 1), c('', 1), c('', 1), c('', 1)] },
    { height: 18, cells: [c(subtitle, 2), c('', 2), c('', 2), c('', 2), c('', 2), c('', 2), c('', 2)] },
    headerRow(['Бирка', 'Цепь', 'Откуда', 'Куда', 'Марка провода', 'Сечение, мм²', 'Длина, мм']),
    ...bom.routed.map(rw => {
      const f = devMap.get(rw.wire.fromDeviceId);
      const t = devMap.get(rw.wire.toDeviceId);
      return [
        c(rw.wire.mark, 4),
        c(rw.netInfo.label, 12),
        c(`${f?.designation || '?'} : ${rw.from.terminal.label}`, 12),
        c(`${t?.designation || '?'} : ${rw.to.terminal.label}`, 12),
        c(rw.wire.grade || 'ПуГВ (ПВ-3)', 12),
        c(Number(rw.wire.section), 5),
        c(rw.lengthMm, 5)
      ];
    })
  ];

  return buildXlsxBlob([
    {
      name: 'Спецификация',
      colWidths: [6, 44, 15, 28, 10, 8, 15, 16],
      merges: ['A1:H1', 'A2:H2'],
      freezeRows: 3,
      rows: specRows
    },
    {
      name: 'Расходники',
      colWidths: [34, 30, 12, 8, 15, 16],
      merges: ['A1:F1', 'A2:F2'],
      freezeRows: 3,
      rows: consRows
    },
    {
      name: 'Работы и итог',
      colWidths: [58, 12, 10, 16, 18],
      merges: ['A1:E1', 'A2:E2'],
      freezeRows: 3,
      rows: workSheetRows
    },
    {
      name: 'Кабельный журнал',
      colWidths: [10, 16, 20, 20, 22, 14, 14],
      merges: ['A1:G1', 'A2:G2'],
      freezeRows: 3,
      rows: journalRows
    }
  ]);
}

export function renderBomView(containerEl) {
  const { project, settings } = store.state;
  const bom = buildBomData(project, settings);
  const sym = getCurrencySymbol(settings);
  const fm = (base) => formatMoney(base, settings);
  const dm = (base) => toDisplayMoney(base, settings);

  containerEl.innerHTML = `
    <div class="doc-page">
      <div class="doc-header">
        <div>
          <h2>Спецификация и смета проекта: ${escXml(project.name)}</h2>
          <p class="muted">Автоматический расчёт оборудования, проводов (+${bom.cons.wireReservePct}% запас), наконечников НШВИ / НШВИ(2) и стоимости сборки (${escXml(sym)}).</p>
        </div>
        <div class="doc-actions">
          <button class="btn btn-primary" id="btn-export-xls">Скачать Excel (.xlsx)</button>
          <button class="btn btn-secondary" id="btn-export-csv">Скачать CSV</button>
          <button class="btn btn-secondary" id="btn-print-bom">Печать / PDF</button>
        </div>
      </div>

      <div class="summary-cards">
        <div class="sum-card"><span>Оборудование и корпус</span><strong>${fm(bom.equipTotal)}</strong></div>
        <div class="sum-card"><span>Провода и расходники</span><strong>${fm(bom.consTotal)}</strong></div>
        <div class="sum-card"><span>Сборочные работы</span><strong>${fm(bom.workTotal)}</strong></div>
        <div class="sum-card accent"><span>Итого по смете${bom.vatPct > 0 ? ` (вкл. НДС ${bom.vatPct}%)` : ''}</span><strong>${fm(bom.grandTotal)}</strong></div>
      </div>

      <div class="doc-card">
        <h3>1. Оборудование и корпус</h3>
        <table class="doc-table">
          <thead>
            <tr><th>№</th><th>Наименование</th><th>Бренд / Модель</th><th>Артикул</th><th>Кол-во</th><th>Цена, ${escXml(sym)}</th><th>Сумма, ${escXml(sym)}</th></tr>
          </thead>
          <tbody>
            ${bom.equipRows.map((r, i) => `
              <tr>
                <td>${i + 1}</td>
                <td>${escXml(r.name)}</td>
                <td>${escXml(r.brand)} — ${escXml(r.model)}</td>
                <td><code>${escXml(r.article)}</code></td>
                <td>${r.qty} ${r.unit}</td>
                <td><input class="inline-num" type="number" min="0" step="any" data-bom-price="${escXml(r.key)}" value="${dm(r.price)}"></td>
                <td><strong>${fm(r.sum)}</strong></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <div class="doc-card">
        <h3>2. Кабельно-проводниковая продукция и расходные материалы</h3>
        <table class="doc-table">
          <thead>
            <tr><th>Материал</th><th>Цепь / Параметр</th><th>Расчёт</th><th>С запасом / Кол-во</th><th>Цена, ${escXml(sym)}</th><th>Сумма, ${escXml(sym)}</th></tr>
          </thead>
          <tbody>
            ${bom.cons.wiresSummary.map(w => `
              <tr>
                <td><span class="net-dot" style="background:${w.color}"></span> ${escXml(w.grade)} <strong>${w.section} мм²</strong></td>
                <td>${escXml(w.netLabel)} (${w.count} отр.)</td>
                <td>${w.rawM} м</td>
                <td><strong>${w.withReserveM} м</strong> (+${bom.cons.wireReservePct}%)</td>
                <td>${fm(w.pricePerM)}/м</td>
                <td><strong>${fm(w.totalPrice)}</strong></td>
              </tr>
            `).join('')}
            ${bom.cons.ferrules.map(f => `
              <tr>
                <td>Наконечник втулочный <strong>${escXml(f.type)}</strong></td>
                <td>Под сечение ${f.section} мм²</td>
                <td>—</td>
                <td><strong>${f.qty} шт</strong></td>
                <td>${fm(f.unitPrice)}</td>
                <td><strong>${fm(f.totalPrice)}</strong></td>
              </tr>
            `).join('')}
            <tr>
              <td>DIN-рейка 35×7.5 перфорированная</td>
              <td>${project.enclosure.rows} рядов × ${project.enclosure.modulesPerRow}M${(project.dinRails || []).length > 0 ? ` + ${(project.dinRails || []).length} на панели` : ''} (${bom.cons.dinRailCount} шт.)</td>
              <td>—</td>
              <td><strong>${bom.cons.dinRailM} м</strong></td>
              <td>${fm(260)}/м</td>
              <td><strong>${fm(bom.cons.dinRailPrice)}</strong></td>
            </tr>
            <tr>
              <td>Стопор-ограничитель на DIN-рейку</td>
              <td>По 2 шт. на каждую рейку</td>
              <td>—</td>
              <td><strong>${bom.cons.stopClampsQty} шт</strong></td>
              <td>${fm(45)}</td>
              <td><strong>${fm(bom.cons.stopClampsPrice)}</strong></td>
            </tr>
            ${(bom.cons.perfDuctGroups || []).map(g => `
            <tr>
              <td>Перфокороб <strong>${escXml(g.brand)} ${escXml(g.model)}</strong> (${g.widthMm}×${g.depthMm} мм)</td>
              <td>${g.segments} отр. на монтажной панели ЩМП</td>
              <td>—</td>
              <td><strong>${g.lengthM} м</strong></td>
              <td>${fm(g.pricePerM)}/м</td>
              <td><strong>${fm(g.totalPrice)}</strong></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>

      <div class="doc-card">
        <h3>3. Сборочные работы и наценка</h3>
        <table class="doc-table">
          <thead>
            <tr><th>Вид работ</th><th>Объём</th><th>Тариф, ${escXml(sym)}</th><th>Сумма, ${escXml(sym)}</th></tr>
          </thead>
          <tbody>
            ${bom.workRows.map(w => `
              <tr>
                <td>${escXml(w.name)}</td>
                <td>${w.qty} ${w.unit}</td>
                <td><input class="inline-num" type="number" min="0" step="any" data-rate-key="${w.id}" value="${dm(w.rate)}"></td>
                <td><strong>${fm(w.sum)}</strong></td>
              </tr>
            `).join('')}
            <tr>
              <td colspan="2">Дополнительная наценка / коэффициент (%)</td>
              <td><input class="inline-num" type="number" min="0" max="200" step="1" data-rate-key="markupPct" value="${bom.markupPct}"> %</td>
              <td>${bom.vatPct > 0 ? `НДС (${bom.vatPct}%): ${fm(bom.vatAmount)}<br>` : ''}<strong>${fm(bom.grandTotal)} итого</strong></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  containerEl.querySelectorAll('[data-bom-price]').forEach(inp => {
    inp.addEventListener('change', () => {
      const price = Math.max(0, fromDisplayMoney(Number(inp.value) || 0, settings));
      const row = bom.equipRows.find(r => r.key === inp.dataset.bomPrice);
      if (!row) return;
      if (row.isEnclosure) {
        store.updateEnclosure({ enclosurePrice: price });
      } else if (row.busbarIds?.length) {
        for (const id of row.busbarIds) store.updateBusbar(id, { price });
      } else {
        for (const id of row.deviceIds) store.updateDevice(id, { price });
      }
    });
  });

  containerEl.querySelectorAll('[data-rate-key]').forEach(inp => {
    inp.addEventListener('change', () => {
      const k = inp.dataset.rateKey;
      const raw = Math.max(0, Number(inp.value) || 0);
      const val = k === 'markupPct' ? raw : fromDisplayMoney(raw, settings);
      store.updateRates({ [k]: val });
    });
  });

  containerEl.querySelector('#btn-export-xls').addEventListener('click', () => {
    const blob = buildExcelWorkbook(project, bom, settings);
    downloadBlob(`${project.name || 'shield'}_spec.xlsx`, blob);
  });

  containerEl.querySelector('#btn-export-csv').addEventListener('click', () => {
    const lines = [`№;Наименование;Бренд;Модель;Артикул;Кол-во;Ед.;Цена (${sym});Сумма (${sym})`];
    bom.equipRows.forEach((r, i) => {
      lines.push(`${i + 1};"${r.name}";"${r.brand}";"${r.model}";"${r.article}";${r.qty};${r.unit};${dm(r.price)};${dm(r.sum)}`);
    });
    downloadBlob(`${project.name || 'shield'}_spec.csv`, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  });

  containerEl.querySelector('#btn-print-bom').addEventListener('click', () => window.print());
}

export function renderJournalView(containerEl, onJumpToWire) {
  const { project } = store.state;
  const routed = routeAllWires(project);
  const devMap = new Map(project.devices.map(d => [d.id, d]));

  containerEl.innerHTML = `
    <div class="doc-page">
      <div class="doc-header">
        <div>
          <h2>Кабельный журнал соединений (${routed.length})</h2>
          <p class="muted">Кликните по строке, чтобы выделить провод на схеме щита.</p>
        </div>
        <div class="doc-actions">
          <input class="input" id="journal-search" placeholder="Фильтр по марке, цепи, аппарату..." style="width:240px;">
          <button class="btn btn-secondary" id="btn-export-journal-csv">Экспорт CSV</button>
        </div>
      </div>

      <div class="doc-card">
        <table class="doc-table" id="journal-table">
          <thead>
            <tr><th>Бирка</th><th>Цепь</th><th>Откуда</th><th>Куда</th><th>Марка провода</th><th>Сечение</th><th>Длина (с раскл.)</th></tr>
          </thead>
          <tbody>
            ${routed.length === 0 ? '<tr><td colspan="7" class="muted">Проводов пока нет.</td></tr>' : routed.map(rw => {
              const f = devMap.get(rw.wire.fromDeviceId);
              const t = devMap.get(rw.wire.toDeviceId);
              return `
                <tr class="clickable-row" data-wire-id="${rw.wire.id}">
                  <td><strong>${escXml(rw.wire.mark)}</strong></td>
                  <td><span class="net-dot" style="background:${rw.netInfo.color}"></span> ${escXml(rw.netInfo.label)}</td>
                  <td><strong>${escXml(f?.designation || '?')}</strong> : ${escXml(rw.from.terminal.label)}</td>
                  <td><strong>${escXml(t?.designation || '?')}</strong> : ${escXml(rw.to.terminal.label)}</td>
                  <td>${escXml(rw.wire.grade || 'ПуГВ (ПВ-3)')}</td>
                  <td>${rw.wire.section} мм²</td>
                  <td>${rw.lengthMm} мм</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const searchInp = containerEl.querySelector('#journal-search');
  searchInp.addEventListener('input', () => {
    const q = searchInp.value.trim().toLowerCase();
    containerEl.querySelectorAll('#journal-table tbody tr').forEach(tr => {
      tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
  });

  containerEl.querySelectorAll('.clickable-row').forEach(tr => {
    tr.addEventListener('click', () => {
      onJumpToWire(tr.dataset.wireId);
    });
  });

  containerEl.querySelector('#btn-export-journal-csv').addEventListener('click', () => {
    const lines = ['Бирка;Цепь;Откуда;Куда;Марка;Сечение мм2;Длина мм'];
    for (const rw of routed) {
      const f = devMap.get(rw.wire.fromDeviceId);
      const t = devMap.get(rw.wire.toDeviceId);
      lines.push(`${rw.wire.mark};${rw.netInfo.label};"${f?.designation}:${rw.from.terminal.label}";"${t?.designation}:${rw.to.terminal.label}";"${rw.wire.grade}";${rw.wire.section};${rw.lengthMm}`);
    }
    downloadBlob(`${project.name || 'shield'}_journal.csv`, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  });
}

export function renderStickersView(containerEl, canvasController) {
  const { project } = store.state;
  const enc = project.enclosure;
  const routed = routeAllWires(project);
  const devMap = new Map(project.devices.map(d => [d.id, d]));

  const rowStrips = [];
  for (let r = 0; r < enc.rows; r++) {
    const devs = project.devices
      .filter(d => (!d.mountZone || d.mountZone === 'rail') && d.row === r)
      .sort((a, b) => a.slot - b.slot);
    if (devs.length === 0) continue;

    // Build contiguous 1:1 mm strip including empty gaps
    const cells = [];
    let cursor = 0;
    for (const d of devs) {
      if (d.slot > cursor) {
        const gapM = d.slot - cursor;
        cells.push(`<div class="sticker-cell empty" style="width:${gapM * 17.5}mm"></div>`);
      }
      const netColor = WIRE_NETS.find(n => n.id === d.phase)?.color || '#2563eb';
      cells.push(`
        <div class="sticker-cell" style="width:${d.modules * 17.5}mm; border-top: 3px solid ${netColor};">
          <div class="st-des">${escXml(d.designation)}</div>
          <div class="st-lbl">${escXml(d.label || d.shortLabel)}</div>
          <div class="st-rat">${escXml(d.rating || '')}</div>
        </div>
      `);
      cursor = d.slot + d.modules;
    }

    rowStrips.push(`
      <div class="sticker-row-block">
        <div class="sticker-row-title">Ряд ${r + 1} (Масштаб 1:1 — 1 модуль = 17.5 мм)</div>
        <div class="sticker-strip">${cells.join('')}</div>
      </div>
    `);
  }

  // Printable SVG schematic preview for PDF / Print
  const layout = getEnclosureLayout(enc);
  const svgMarkup = canvasController.getFullSvgMarkup();

  containerEl.innerHTML = `
    <div class="doc-page print-area">
      <div class="doc-header no-print">
        <div>
          <h2>Маркировка щита, бирки и печать чертежа</h2>
          <p class="muted">Наклейки на пластрон отформатированы в реальном масштабе (17.5 мм/модуль). При печати выберите масштаб 100%.</p>
        </div>
        <div class="doc-actions">
          <button class="btn btn-primary" id="btn-print-stickers">Печать / Сохранить PDF</button>
          <button class="btn btn-secondary" id="btn-dl-svg">Скачать чертёж .SVG</button>
        </div>
      </div>

      <div class="doc-card">
        <h3>1. Наклейки на DIN-рейки (1:1 мм)</h3>
        ${rowStrips.length === 0 ? '<p class="muted">На рейках нет аппаратов.</p>' : rowStrips.join('')}
      </div>

      <div class="doc-card">
        <h3>2. Бирки маркировки проводов (термоусадка)</h3>
        <div class="wire-tags-grid">
          ${routed.length === 0 ? '<p class="muted">Нет проводов.</p>' : routed.map(rw => {
            const f = devMap.get(rw.wire.fromDeviceId);
            const t = devMap.get(rw.wire.toDeviceId);
            return `
              <div class="wire-tag" style="border-left:4px solid ${rw.netInfo.color}">
                <strong>${escXml(rw.wire.mark)}</strong>
                <span>${escXml(f?.designation)}:${escXml(rw.from.terminal.label)} → ${escXml(t?.designation)}:${escXml(rw.to.terminal.label)}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="doc-card">
        <h3>3. Компоновочный чертёж щита</h3>
        <div class="print-title-block">
          <div><strong>Проект:</strong> ${escXml(project.name)}</div>
          <div><strong>Корпус:</strong> ${escXml(enc.name)} (${escXml(enc.ip)})${enc.enclosureType === 'shmp' ? ` • ${enc.heightMm || 650}×${enc.widthMm || 500}×${enc.depthMm || 220} мм` : ''}</div>
          <div><strong>Модулей:</strong> ${project.devices.filter(d => !d.mountZone || d.mountZone === 'rail').reduce((s, d) => s + d.modules, 0)} / ${enc.rows * enc.modulesPerRow}M</div>
          <div><strong>Дата:</strong> ${new Date().toLocaleDateString('ru-RU')}</div>
          ${store.state.settings?.companyName ? `<div><strong>Организация:</strong> ${escXml(store.state.settings.companyName)}</div>` : ''}
          ${store.state.settings?.engineerName ? `<div><strong>Инженер:</strong> ${escXml(store.state.settings.engineerName)}</div>` : ''}
          ${store.state.settings?.companyContact ? `<div><strong>Контакты:</strong> ${escXml(store.state.settings.companyContact)}</div>` : ''}
        </div>
        <div class="print-svg-preview" style="max-width:100%; overflow:auto;">
          ${svgMarkup.replace(/^<\?xml[^>]*\?>/, '').replace(/width="[^"]*" height="[^"]*"/, `style="width:100%; max-height:620px; height:auto;"`)}
        </div>
      </div>
    </div>
  `;

  containerEl.querySelector('#btn-print-stickers').addEventListener('click', () => window.print());
  containerEl.querySelector('#btn-dl-svg').addEventListener('click', () => {
    downloadBlob(`${project.name || 'shield'}_layout.svg`, svgMarkup, 'image/svg+xml;charset=utf-8');
  });
}
