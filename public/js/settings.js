// Global application settings, multi-currency conversion, and formatting helpers

export const CURRENCIES = {
  RUB:    { code: 'RUB',    name: 'Российский рубль (RUB)',  symbol: '₽',   defaultRate: 1,     decimals: 0 },
  KZT:    { code: 'KZT',    name: 'Казахстанский тенге (KZT)', symbol: '₸', defaultRate: 5.5,   decimals: 0 },
  KGS:    { code: 'KGS',    name: 'Кыргызский сом (KGS)',    symbol: 'сом', defaultRate: 0.95,  decimals: 0 },
  USD:    { code: 'USD',    name: 'Доллар США (USD)',        symbol: '$',   defaultRate: 0.011, decimals: 2 },
  EUR:    { code: 'EUR',    name: 'Евро (EUR)',              symbol: '€',   defaultRate: 0.010, decimals: 2 },
  BYN:    { code: 'BYN',    name: 'Белорусский рубль (BYN)', symbol: 'Br',  defaultRate: 0.035, decimals: 2 },
  UZS:    { code: 'UZS',    name: 'Узбекский сум (UZS)',     symbol: 'сум', defaultRate: 140,   decimals: 0 },
  CUSTOM: { code: 'CUSTOM', name: 'Своя валюта',             symbol: '¤',   defaultRate: 1,     decimals: 0 }
};

export const DEFAULT_SETTINGS = {
  currency: 'RUB',
  customCurrencySymbol: '¤',
  currencyRate: 1,
  autoConvertPrices: true,
  wireReservePct: 15,
  vatPct: 0,
  nominalVoltage: 230,
  minReservePct: 15,
  maxPhaseImbalancePct: 35,
  snapStep: 0.5,
  autoInferNet: true,
  autoSave: false,
  companyName: 'Xyrce Tech',
  engineerName: '',
  companyContact: ''
};

export function getCurrencyMeta(settings = DEFAULT_SETTINGS) {
  const code = settings?.currency || 'RUB';
  const base = CURRENCIES[code] || CURRENCIES.RUB;
  const symbol = code === 'CUSTOM'
    ? (settings?.customCurrencySymbol || '¤')
    : base.symbol;
  return { ...base, symbol };
}

export function getCurrencySymbol(settings = DEFAULT_SETTINGS) {
  return getCurrencyMeta(settings).symbol;
}

export function getEffectiveRate(settings = DEFAULT_SETTINGS) {
  if (settings && settings.autoConvertPrices === false) return 1;
  const r = Number(settings?.currencyRate);
  return r > 0 ? r : 1;
}

export function toDisplayMoney(baseRub, settings = DEFAULT_SETTINGS) {
  const meta = getCurrencyMeta(settings);
  const rate = getEffectiveRate(settings);
  const val = (Number(baseRub) || 0) * rate;
  const factor = Math.pow(10, meta.decimals);
  return Math.round(val * factor) / factor;
}

export function fromDisplayMoney(displayVal, settings = DEFAULT_SETTINGS) {
  const rate = getEffectiveRate(settings);
  const v = Number(displayVal) || 0;
  return Math.round((v / rate) * 100) / 100;
}

export function formatMoney(baseRub, settings = DEFAULT_SETTINGS) {
  const meta = getCurrencyMeta(settings);
  const val = toDisplayMoney(baseRub, settings);
  const formatted = val.toLocaleString('ru-RU', {
    minimumFractionDigits: meta.decimals,
    maximumFractionDigits: meta.decimals
  });
  return `${formatted} ${meta.symbol}`;
}
