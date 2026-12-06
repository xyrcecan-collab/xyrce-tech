import { CATALOG, DEFAULT_RATES } from './catalog.js';

function cloneCatalogProps(catalogId) {
  const item = CATALOG.find(c => c.id === catalogId);
  if (!item) {
    throw new Error(`Unknown catalogId in template: ${catalogId}`);
  }
  return {
    catalogId: item.id,
    brand: item.brand,
    model: item.model,
    article: item.article || '',
    name: item.name,
    shortLabel: item.shortLabel || item.name,
    modules: item.modules,
    widthMm: item.widthMm || null,
    heightMm: item.heightMm,
    depthMm: item.depthMm || null,
    visualType: item.visualType,
    clampType: item.clampType || null,
    sectionMm2: item.sectionMm2 || null,
    bodyColor: item.bodyColor || null,
    poleColors: item.poleColors || null,
    rating: item.rating,
    ratedAmps: item.ratedAmps,
    poles: item.poles,
    price: item.price,
    terminals: JSON.parse(JSON.stringify(item.terminals))
  };
}

function plateDev(id, catalogId, xMm, yMm, designation, label, loadKw = 0, phase = 'L1') {
  return {
    id,
    ...cloneCatalogProps(catalogId),
    mountZone: 'plate',
    row: -99,
    slot: 0,
    xMm,
    yMm,
    designation,
    label,
    loadKw,
    phase
  };
}

function cabDev(id, catalogId, mountZone, slot, totalRows, designation, label) {
  const props = cloneCatalogProps(catalogId);
  const termSide = mountZone === 'top' ? 'bottom' : 'top';
  props.terminals = props.terminals.map(t => ({ ...t, side: termSide }));
  return {
    id,
    ...props,
    mountZone,
    holes: props.terminals.length,
    poleType: mountZone === 'top' ? 'N' : 'PE',
    row: mountZone === 'top' ? -1 : totalRows,
    slot,
    designation,
    label,
    loadKw: 0,
    phase: mountZone === 'top' ? 'N' : 'PE'
  };
}

function dev(id, catalogId, row, slot, designation, label, loadKw = 0, phase = 'L') {
  return {
    id,
    ...cloneCatalogProps(catalogId),
    row,
    slot,
    designation,
    label,
    loadKw,
    phase
  };
}

function wire(id, mark, fromDeviceId, fromTerminalId, toDeviceId, toTerminalId, net, section = 4, grade = 'ПуГВ (ПВ-3)', ductSide = 'auto', offset = 0) {
  return {
    id,
    mark,
    fromDeviceId,
    fromTerminalId,
    toDeviceId,
    toTerminalId,
    net,
    section,
    grade,
    ductSide,
    offset
  };
}

export const TEMPLATES = [
  {
    id: 'tpl-apt-24',
    title: 'Квартирный щит 1Ф (24M)',
    subtitle: '2×12M • Ввод C40, РКН, 2 УЗО, дифавтомат, 6 линий, шины N/PE',
    create() {
      const now = new Date().toISOString();
      return {
        id: 'apt-24-demo',
        name: 'Квартирный щит 1Ф (24M)',
        description: 'Типовой 1-фазный квартирный щит с защитой от перенапряжения, двумя групповыми УЗО и дифзащитой санузла.',
        createdAt: now,
        updatedAt: now,
        enclosure: {
          name: 'ЩРН-24 (2×12M)',
          ip: 'IP41',
          rows: 2,
          modulesPerRow: 12,
          railPitchMm: 155,
          sideChannelMm: 55,
          topMarginMm: 52,
          bottomMarginMm: 52,
          plastronMode: false,
          showDoorFrame: true,
          enclosurePrice: 3800
        },
        rates: { ...DEFAULT_RATES },
        devices: [
          // Row 0 (12M total: 2+2+2+1+1+1+1 = 10M, 2M free)
          dev('d1', 'mcb-2p-c40',   0, 0,  'QF1',  'Ввод 40А',        0,   'L'),
          dev('d2', 'rkn-1p-63',    0, 2,  'KV1',  'Реле напряж.',    0,   'L'),
          dev('d3', 'rcd-2p-40-30', 0, 4,  'QFD1', 'УЗО Группа 1',    0,   'L'),
          dev('d4', 'mcb-1p-b10',   0, 6,  'QF2',  'Свет комнаты',    0.6, 'L'),
          dev('d5', 'mcb-1p-b10',   0, 7,  'QF3',  'Свет кухня',      0.5, 'L'),
          dev('d6', 'mcb-1p-c16',   0, 8,  'QF4',  'Розетки спальня', 2.2, 'L'),
          dev('d7', 'mcb-1p-c16',   0, 9,  'QF5',  'Розетки гостин.', 2.5, 'L'),

          // Row 1 (2+1+1+2+3+3 = 12M)
          dev('d8',  'rcd-2p-40-30',   1, 0, 'QFD2', 'УЗО Кухня',     0,   'L'),
          dev('d9',  'mcb-1p-c16',     1, 2, 'QF6',  'Посудомойка',   2.1, 'L'),
          dev('d10', 'mcb-1p-c32',     1, 3, 'QF7',  'Варочная пан.', 6.5, 'L'),
          dev('d11', 'rcbo-2p-c16-10', 1, 4, 'QFD3', 'Санузел 10мА',  2.0, 'L'),
          dev('d12', 'bus-n-8',        1, 6, 'XN1',  'Главная N',     0,   'N'),
          dev('d13', 'bus-pe-8',       1, 9, 'XPE1', 'Шина PE',       0,   'PE')
        ],
        wires: [
          // Ввод QF1 -> KV1
          wire('w1',  'W01', 'd1', 'b1', 'd2', 't1', 'L', 6),
          wire('w2',  'W02', 'd1', 'b2', 'd2', 't2', 'N', 6),
          // KV1 -> Главная шина N
          wire('w3',  'W03', 'd2', 'b2', 'd12', 't1', 'N', 6),
          // KV1 -> QFD1 (УЗО 1)
          wire('w4',  'W04', 'd2', 'b1', 'd3', 't1', 'L', 6),
          wire('w5',  'W05', 'd12', 't2', 'd3', 't2', 'N', 6),
          // KV1 -> QFD2 (УЗО 2)
          wire('w6',  'W06', 'd2', 'b1', 'd8', 't1', 'L', 6),
          wire('w7',  'W07', 'd12', 't3', 'd8', 't2', 'N', 6),
          // KV1 -> QFD3 (Дифавтомат)
          wire('w8',  'W08', 'd2', 'b1', 'd11', 't1', 'L', 6),
          wire('w9',  'W09', 'd12', 't4', 'd11', 't2', 'N', 6),
          // QFD1 -> Автоматы ряда 1 (гребенка/перемычки сверху)
          wire('w10', 'W10', 'd3', 'b1', 'd4', 't1', 'L', 4),
          wire('w11', 'W11', 'd4', 't1', 'd5', 't1', 'L', 4),
          wire('w12', 'W12', 'd5', 't1', 'd6', 't1', 'L', 4),
          wire('w13', 'W13', 'd6', 't1', 'd7', 't1', 'L', 4),
          // QFD2 -> Автоматы ряда 2
          wire('w14', 'W14', 'd8', 'b1', 'd9', 't1', 'L', 6),
          wire('w15', 'W15', 'd9', 't1', 'd10', 't1', 'L', 6)
        ],
        annotations: [
          { id: 'an1', x: 50, y: 18, text: 'ВВОД 230В 40А (До 8.8 кВт)' }
        ]
      };
    }
  },
  {
    id: 'tpl-house-54',
    title: 'Загородный дом 3Ф (54M)',
    subtitle: '3×18M • Ввод 3P C32, 3 РКН, кросс-модуль 4×7, мастер-контактор, распределение L1/L2/L3',
    create() {
      const now = new Date().toISOString();
      return {
        id: 'house-54-demo',
        name: 'Загородный дом 3Ф (54M)',
        description: 'Трёхфазный щит коттеджа (380В) с тремя реле напряжения, кросс-модулем 4×7 и мастер-выключателем света.',
        createdAt: now,
        updatedAt: now,
        enclosure: {
          name: 'ЩРН-54 (3×18M)',
          ip: 'IP41',
          rows: 3,
          modulesPerRow: 18,
          railPitchMm: 155,
          sideChannelMm: 65,
          topMarginMm: 52,
          bottomMarginMm: 52,
          plastronMode: false,
          showDoorFrame: true,
          enclosurePrice: 8900
        },
        rates: { ...DEFAULT_RATES },
        devices: [
          // Row 0 (3+2+2+2+4+3 = 16M)
          dev('h1', 'mcb-3p-c32',    0, 0,  'QF1', 'Ввод 3Ф 32А',    0,   'L1'),
          dev('h2', 'rkn-1p-63',     0, 3,  'KV1', 'РКН Фаза L1',    0,   'L1'),
          dev('h3', 'rkn-1p-63',     0, 5,  'KV2', 'РКН Фаза L2',    0,   'L2'),
          dev('h4', 'rkn-1p-63',     0, 7,  'KV3', 'РКН Фаза L3',    0,   'L3'),
          dev('h5', 'cross-4x7',     0, 9,  'X1',  'Кросс L1/L2/L3/N',0,  'L1'),
          dev('h6', 'contactor-4p-40',0,13, 'KM1', 'Мастер-выкл.',   0,   'L1'),

          // Row 1 (2+1+1+1 + 2+1+1+1 + 2+1+1+1 = 15M)
          dev('h7',  'rcd-2p-40-30', 1, 0,  'QFD1', 'УЗО Фаза L1',   0,   'L1'),
          dev('h8',  'mcb-1p-b10',   1, 2,  'QF2',  'Свет 1 этаж',   0.8, 'L1'),
          dev('h9',  'mcb-1p-c16',   1, 3,  'QF3',  'Розетки зал',   2.4, 'L1'),
          dev('h10', 'mcb-1p-c16',   1, 4,  'QF4',  'Холодильник',   0.6, 'L1'),
          dev('h11', 'rcd-2p-40-30', 1, 6,  'QFD2', 'УЗО Фаза L2',   0,   'L2'),
          dev('h12', 'mcb-1p-b10',   1, 8,  'QF5',  'Свет 2 этаж',   0.7, 'L2'),
          dev('h13', 'mcb-1p-c16',   1, 9,  'QF6',  'Розетки спал.', 2.1, 'L2'),
          dev('h14', 'mcb-1p-c16',   1, 10, 'QF7',  'Скважина насос',1.5, 'L2'),
          dev('h15', 'rcd-2p-40-30', 1, 12, 'QFD3', 'УЗО Фаза L3',   0,   'L3'),
          dev('h16', 'mcb-1p-c16',   1, 14, 'QF8',  'Посудомойка',   2.2, 'L3'),
          dev('h17', 'mcb-1p-c16',   1, 15, 'QF9',  'Духовка',       2.8, 'L3'),

          // Row 2 (3+2+3+3+3 = 14M)
          dev('h18', 'mcb-3p-c25',     2, 0,  'QF10', 'Электрокотёл 9кВт', 3.0, 'L1'),
          dev('h19', 'rcbo-2p-c16-10', 2, 3,  'QFD4', 'Санузел 10мА',      1.8, 'L3'),
          dev('h20', 'bus-n-8',        2, 7,  'XN1',  'Шина N главная',    0,   'N'),
          dev('h21', 'bus-pe-8',       2, 11, 'XPE1', 'Шина PE главная',   0,   'PE'),
          dev('h22', 'din-socket',     2, 15, 'XS1',  'Сервис. розетка',   0.2, 'L1')
        ],
        wires: [
          // QF1 -> KV1, KV2, KV3
          wire('hw1',  'W01', 'h1', 'b1', 'h2', 't1', 'L1', 6),
          wire('hw2',  'W02', 'h1', 'b2', 'h3', 't1', 'L2', 6),
          wire('hw3',  'W03', 'h1', 'b3', 'h4', 't1', 'L3', 6),
          // Шина N -> РКН
          wire('hw4',  'W04', 'h20', 't1', 'h2', 't2', 'N', 2.5),
          wire('hw5',  'W05', 'h20', 't2', 'h3', 't2', 'N', 2.5),
          wire('hw6',  'W06', 'h20', 't3', 'h4', 't2', 'N', 2.5),
          // KV1,2,3 -> Кросс-модуль X1
          wire('hw7',  'W07', 'h2', 'b1', 'h5', 't1', 'L1', 6),
          wire('hw8',  'W08', 'h3', 'b1', 'h5', 't2', 'L2', 6),
          wire('hw9',  'W09', 'h4', 'b1', 'h5', 't3', 'L3', 6),
          wire('hw10', 'W10', 'h20','t4', 'h5', 't4', 'N',  6),
          // X1 -> QFD1 (L1), QFD2 (L2), QFD3 (L3)
          wire('hw11', 'W11', 'h5', 'b1', 'h7',  't1', 'L1', 6),
          wire('hw12', 'W12', 'h5', 'b4', 'h7',  't2', 'N',  6),
          wire('hw13', 'W13', 'h5', 'b2', 'h11', 't1', 'L2', 6),
          wire('hw14', 'W14', 'h5', 'b4', 'h11', 't2', 'N',  6),
          wire('hw15', 'W15', 'h5', 'b3', 'h15', 't1', 'L3', 6),
          wire('hw16', 'W16', 'h5', 'b4', 'h15', 't2', 'N',  6),
          // QFD -> Автоматы
          wire('hw17', 'W17', 'h7',  'b1', 'h8',  't1', 'L1', 4),
          wire('hw18', 'W18', 'h8',  't1', 'h9',  't1', 'L1', 4),
          wire('hw19', 'W19', 'h9',  't1', 'h10', 't1', 'L1', 4),
          wire('hw20', 'W20', 'h11', 'b1', 'h12', 't1', 'L2', 4),
          wire('hw21', 'W21', 'h12', 't1', 'h13', 't1', 'L2', 4),
          wire('hw22', 'W22', 'h13', 't1', 'h14', 't1', 'L2', 4),
          wire('hw23', 'W23', 'h15', 'b1', 'h16', 't1', 'L3', 4),
          wire('hw24', 'W24', 'h16', 't1', 'h17', 't1', 'L3', 4),
          // X1 -> Котёл 3P
          wire('hw25', 'W25', 'h5', 'b5', 'h18', 't1', 'L1', 4),
          wire('hw26', 'W26', 'h5', 'b6', 'h18', 't2', 'L2', 4),
          wire('hw27', 'W27', 'h5', 'b7', 'h18', 't3', 'L3', 4)
        ],
        annotations: [
          { id: 'ha1', x: 50, y: 18, text: '3×400В 15 кВт • Балансировка фаз L1 / L2 / L3' }
        ]
      };
    }
  },
  {
    id: 'tpl-smart-72',
    title: 'Щит умного дома (72M)',
    subtitle: '4×18M • Wiren Board 7, 2× реле WB-MR6C, диммер WB-MDM3, БП 24V, клеммники 3-ур.',
    create() {
      const now = new Date().toISOString();
      const devs = [
        // Row 0: Ввод и питание
        dev('s1', 'mcb-2p-c40',   0, 0,  'QF1',  'Ввод 40А',        0,   'L'),
        dev('s2', 'rkn-1p-63',    0, 2,  'KV1',  'Реле напряж.',    0,   'L'),
        dev('s3', 'rcd-2p-63-30', 0, 4,  'QFD1', 'УЗО общее',       0,   'L'),
        dev('s4', 'mcb-1p-c10',   0, 6,  'QF2',  'Питание БП 24В',  0.1, 'L'),
        dev('s5', 'psu-24v-100w', 0, 7,  'G1',   'БП Автоматика',   0.1, 'L'),
        dev('s6', 'cross-2x7',    0, 12, 'X1',   'Кросс L / N',     0,   'L'),

        // Row 1: Контроллер и модули
        dev('s7',  'wb-plc-7',    1, 0,  'PLC1', 'Контроллер WB7',  0.05,'L'),
        dev('s8',  'wb-mr6c',     1, 9,  'A1',   'Реле Свет 1-6',   0,   'L'),
        dev('s9',  'wb-mr6c',     1, 12, 'A2',   'Реле Шторы/Нагр.',0,   'L'),
        dev('s10', 'wb-mdm3',     1, 15, 'A3',   'Диммер Гостиная', 0,   'L'),

        // Row 2: Силовые автоматы
        dev('s11', 'mcb-1p-b10',  2, 0,  'QF3',  'Группы света 1',  0.8, 'L'),
        dev('s12', 'mcb-1p-b10',  2, 1,  'QF4',  'Группы диммера',  0.6, 'L'),
        dev('s13', 'mcb-1p-c16',  2, 2,  'QF5',  'Розетки умные',   2.2, 'L'),
        dev('s14', 'mcb-1p-c16',  2, 3,  'QF6',  'Кухня розетки',   2.8, 'L'),
        dev('s15', 'mcb-1p-c25',  2, 4,  'QF7',  'Кондиционер',     2.5, 'L'),
        dev('s16', 'rcbo-2p-c16-10', 2, 6,'QFD2','Санузел / ТП',    1.6, 'L'),
        dev('s17', 'bus-n-8',     2, 10, 'XN1',  'Шина N',          0,   'N'),
        dev('s18', 'bus-pe-8',    2, 14, 'XPE1', 'Шина PE',         0,   'PE')
      ];

      // Row 3: 16x 3-level WAGO terminals (5.2mm each)
      const w3Step = Number((5.2 / 17.5).toFixed(4));
      for (let i = 0; i < 16; i++) {
        devs.push(dev(`xt${i + 1}`, 'term-3level', 3, Number((i * w3Step).toFixed(4)), `XT${i + 1}`, `Линия ${i + 1}`, 0, 'L'));
      }

      const wires = [
        wire('sw1',  'W01', 's1', 'b1', 's2', 't1', 'L', 6),
        wire('sw2',  'W02', 's1', 'b2', 's2', 't2', 'N', 6),
        wire('sw3',  'W03', 's2', 'b1', 's3', 't1', 'L', 6),
        wire('sw4',  'W04', 's2', 'b2', 's3', 't2', 'N', 6),
        wire('sw5',  'W05', 's3', 'b1', 's6', 'l_1', 'L', 6),
        wire('sw6',  'W06', 's3', 'b2', 's6', 'n_1', 'N', 6),
        wire('sw7',  'W07', 's6', 'l_2', 's4', 't1', 'L', 2.5),
        wire('sw8',  'W08', 's4', 'b1', 's5', 'ac_l', 'L', 1.5),
        wire('sw9',  'W09', 's6', 'n_2', 's5', 'ac_n', 'N', 1.5),
        // DC 24V bus
        wire('sw10', 'W10', 's5', 'dc_p', 's7',  'dc_p', 'DC24', 1.5),
        wire('sw11', 'W11', 's5', 'dc_m', 's7',  'dc_m', 'DC0',  1.5),
        wire('sw12', 'W12', 's7', 'dc_p', 's8',  'dc_p', 'DC24', 1.0),
        wire('sw13', 'W13', 's8', 'dc_p', 's9',  'dc_p', 'DC24', 1.0),
        wire('sw14', 'W14', 's9', 'dc_p', 's10', 'dc_p', 'DC24', 1.0),
        wire('sw15', 'W15', 's7', 'dc_m', 's8',  'dc_m', 'DC0',  1.0),
        wire('sw16', 'W16', 's8', 'dc_m', 's9',  'dc_m', 'DC0',  1.0),
        wire('sw17', 'W17', 's9', 'dc_m', 's10', 'dc_m', 'DC0',  1.0),
        // RS-485 bus
        wire('sw18', 'W18', 's7', 'rs1_a', 's8',  'rs', 'RS485', 0.75, 'КСПВ / Витая пара'),
        wire('sw19', 'W19', 's8', 'rs',    's9',  'rs', 'RS485', 0.75, 'КСПВ / Витая пара'),
        wire('sw20', 'W20', 's9', 'rs',    's10', 'rs', 'RS485', 0.75, 'КСПВ / Витая пара'),
        // Power to breakers and relay modules
        wire('sw21', 'W21', 's6',  'l_3', 's11', 't1', 'L', 4),
        wire('sw22', 'W22', 's11', 't1',  's12', 't1', 'L', 4),
        wire('sw23', 'W23', 's12', 't1',  's13', 't1', 'L', 4),
        wire('sw24', 'W24', 's13', 't1',  's14', 't1', 'L', 4),
        wire('sw25', 'W25', 's14', 't1',  's15', 't1', 'L', 4),
        wire('sw26', 'W26', 's11', 'b1',  's8',  'in_l', 'L', 1.5),
        wire('sw27', 'W27', 's12', 'b1',  's10', 'in_l', 'L', 1.5),
        // Relay outputs -> Terminal blocks XT1..XT4
        wire('sw28', 'W28', 's8',  'k1',  'xt1', 'l_in', 'L', 1.5),
        wire('sw29', 'W29', 's8',  'k2',  'xt2', 'l_in', 'L', 1.5),
        wire('sw30', 'W30', 's10', 'o1',  'xt3', 'l_in', 'L', 1.5),
        wire('sw31', 'W31', 's10', 'o2',  'xt4', 'l_in', 'L', 1.5)
      ];

      return {
        id: 'smart-72-demo',
        name: 'Щит умного дома (72M)',
        description: 'Щит автоматизации Wiren Board 7 с питанием 24V DC, шиной RS-485 и клеммником отходящих линий.',
        createdAt: now,
        updatedAt: now,
        enclosure: {
          name: 'ЩРН-72 (4×18M)',
          ip: 'IP41',
          rows: 4,
          modulesPerRow: 18,
          railPitchMm: 155,
          sideChannelMm: 70,
          topMarginMm: 52,
          bottomMarginMm: 52,
          plastronMode: false,
          showDoorFrame: true,
          enclosurePrice: 11800
        },
        rates: { ...DEFAULT_RATES },
        devices: devs,
        wires,
        annotations: [
          { id: 'sa1', x: 50, y: 18, text: 'АВТОМАТИКА WIREN BOARD + 24V DC + КЛЕММЫ XT1..XT16' }
        ]
      };
    }
  },
  {
    id: 'tpl-shmp-pump',
    title: 'Шкаф управления в ЩМП-3 (650×500×220)',
    subtitle: 'ЩМП-3 • NXM-125S 100A, контактор NXC-40, ПЧ NVF2G 2.2кВт, ОВЕН ПЛК110, перфокороба',
    create() {
      const now = new Date().toISOString();
      const devs = [
        // Верхняя и нижняя корпусные шины
        cabDev('sh_xn',  'cab-bus-n-12',  'top',    3, 2, 'XN1',  'Главная N'),
        cabDev('sh_xpe', 'cab-bus-pe-12', 'bottom', 3, 2, 'XPE1', 'Шина PE'),

        // DIN-рейка 1 (управление и автоматика)
        dev('sh_qf2',  'chint-1p-c10',   0, 0,  'QF2',  'Питание БП 24В', 0.1, 'L1'),
        dev('sh_qf3',  'chint-1p-c16',   0, 1,  'QF3',  'Цепи управл.',   0.2, 'L1'),
        dev('sh_kv1',  'chint-njyb3-4',  0, 3,  'KV1',  'Контроль фаз',   0,   'L1'),
        dev('sh_g1',   'psu-24v-60w',    0, 6,  'G1',   'БП ПЛК 24В',     0.1, 'L1'),
        dev('sh_plc1', 'owen-plc110',    0, 10, 'PLC1', 'Контроллер ПЛК', 0.05,'L1'),

        // DIN-рейка 2 (выходные клеммы 6.2мм)
        dev('sh_xt1', 'chint-jxb-4', 1, 0,                             'XT1', 'Двиг. U', 0, 'L1'),
        dev('sh_xt2', 'chint-jxb-4', 1, Number((6.2 / 17.5).toFixed(4)), 'XT2', 'Двиг. V', 0, 'L2'),
        dev('sh_xt3', 'chint-jxb-4', 1, Number((12.4 / 17.5).toFixed(4)), 'XT3', 'Двиг. W', 0, 'L3'),
        dev('sh_xt4', 'chint-jxb-4', 1, Number((18.6 / 17.5).toFixed(4)), 'XT4', 'Датчик 1',0, 'L1'),
        dev('sh_xt5', 'chint-jxb-4', 1, Number((24.8 / 17.5).toFixed(4)), 'XT5', 'Датчик 2',0, 'L1'),
        dev('sh_xt6', 'chint-jxb-4', 1, Number((31.0 / 17.5).toFixed(4)), 'XT6', 'Пуск/Стоп',0,'L1'),

        // Монтажная панель ЩМП (силовой ярус)
        plateDev('sh_qf1', 'chint-nxm-125',  70,  330, 'QF1', 'Ввод 3Ф 100А',    0,   'L1'),
        plateDev('sh_x1',  'iek-rbd-125',    175, 355, 'X1',  'Блок РБД-125',    0,   'L1'),
        plateDev('sh_km1', 'chint-nxc-40',   235, 340, 'KM1', 'Пуск ПЧ / Насос', 0,   'L1'),
        plateDev('sh_uz1', 'chint-nvf2g-22', 325, 325, 'UZ1', 'ПЧ Насос 2.2кВт', 2.2, 'L1')
      ];

      const wires = [
        wire('shw1',  'W01', 'sh_qf1', 'b1', 'sh_km1', 't1', 'L1', 16),
        wire('shw2',  'W02', 'sh_qf1', 'b2', 'sh_km1', 't2', 'L2', 16),
        wire('shw3',  'W03', 'sh_qf1', 'b3', 'sh_km1', 't3', 'L3', 16),
        wire('shw4',  'W04', 'sh_km1', 'b1', 'sh_uz1', 'r',  'L1', 4),
        wire('shw5',  'W05', 'sh_km1', 'b2', 'sh_uz1', 's',  'L2', 4),
        wire('shw6',  'W06', 'sh_km1', 'b3', 'sh_uz1', 't',  'L3', 4),
        wire('shw7',  'W07', 'sh_qf1', 'b1', 'sh_x1',  'in1','L1', 6),
        wire('shw8',  'W08', 'sh_x1',  'out1','sh_qf2','t1', 'L1', 2.5),
        wire('shw9',  'W09', 'sh_x1',  'out2','sh_qf3','t1', 'L1', 2.5),
        wire('shw10', 'W10', 'sh_qf2', 'b1', 'sh_g1',  'ac_l','L1',1.5),
        wire('shw11', 'W11', 'sh_xn',  't1', 'sh_g1',  'ac_n','N', 1.5),
        wire('shw12', 'W12', 'sh_g1',  'dc_p','sh_plc1','dc_p','DC24',1.0),
        wire('shw13', 'W13', 'sh_g1',  'dc_m','sh_plc1','dc_m','DC0', 1.0),
        wire('shw14', 'W14', 'sh_plc1','do1', 'sh_km1', 'a1', 'SIG', 0.75),
        wire('shw15', 'W15', 'sh_xn',  't2',  'sh_km1', 'a2', 'N',   1.0),
        wire('shw16', 'W16', 'sh_plc1','rs1', 'sh_uz1', 'rs', 'RS485',0.75,'КСПВ / Витая пара'),
        wire('shw17', 'W17', 'sh_uz1', 'pe',  'sh_xpe', 't1', 'PE',  4),
        wire('shw18', 'W18', 'sh_uz1', 'u',   'sh_xt1', 'b1', 'L1',  2.5),
        wire('shw19', 'W19', 'sh_uz1', 'v',   'sh_xt2', 'b1', 'L2',  2.5),
        wire('shw20', 'W20', 'sh_uz1', 'w',   'sh_xt3', 'b1', 'L3',  2.5)
      ];

      return {
        id: 'shmp-3-pump-demo',
        name: 'Шкаф управления в ЩМП-3',
        description: 'Промышленный шкаф управления насосом в корпусе ЩМП-3 (650×500×220) с монтажной панелью и перфокоробами.',
        createdAt: now,
        updatedAt: now,
        enclosure: {
          name: 'ЩМП-3 (650×500×220)',
          enclosureType: 'shmp',
          ip: 'IP54',
          widthMm: 500,
          heightMm: 650,
          depthMm: 220,
          rows: 2,
          modulesPerRow: 18,
          railPitchMm: 125,
          sideChannelMm: 65,
          topMarginMm: 67,
          bottomMarginMm: 52,
          ductWidthMm: 40,
          defaultDuctId: 'duct-40x40',
          showPerforatedDucts: true,
          plastronMode: false,
          showDoorFrame: true,
          enclosurePrice: 9200
        },
        rates: { ...DEFAULT_RATES },
        devices: devs,
        dinRails: [],
        cableDucts: [
          {
            id: 'sh_kk1',
            mark: 'КК1',
            catalogId: 'duct-40x40',
            brand: 'IEK',
            model: 'КМП 40×40',
            article: 'CKM40D-040-040-1-K03',
            widthMm: 40,
            depthMm: 40,
            pricePerM: 380,
            orientation: 'v',
            xMm: 15,
            yMm: 35,
            lengthMm: 540
          },
          {
            id: 'sh_kk2',
            mark: 'КК2',
            catalogId: 'duct-40x40',
            brand: 'IEK',
            model: 'КМП 40×40',
            article: 'CKM40D-040-040-1-K03',
            widthMm: 40,
            depthMm: 40,
            pricePerM: 380,
            orientation: 'v',
            xMm: 425,
            yMm: 35,
            lengthMm: 540
          },
          {
            id: 'sh_kk3',
            mark: 'КК3',
            catalogId: 'duct-40x40',
            brand: 'IEK',
            model: 'КМП 40×40',
            article: 'CKM40D-040-040-1-K03',
            widthMm: 40,
            depthMm: 40,
            pricePerM: 380,
            orientation: 'h',
            xMm: 60,
            yMm: 278,
            lengthMm: 360
          }
        ],
        busbars: [],
        wires,
        annotations: [
          { id: 'sha1', x: 180, y: 18, text: 'ШКАФ УПРАВЛЕНИЯ ЩМП-3 (650×500×220) • ОВЕН ПЛК110 + ЧИНТ ПЧ 2.2КВТ' }
        ]
      };
    }
  }
];
