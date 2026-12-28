// PLC4Go 059f93be02d2: internal/s7/{Configuration,TsapIdEncoder,TagHandler}.go
// and protocols/s7/readwrite/model/TransportSize.go.
export const controllers = ['ANY', 'S7_200', 'S7_300', 'S7_400', 'S7_1200', 'S7_1500', 'LOGO'] as const;
export type Controller = typeof controllers[number];

export const parameters = {
  'cotp.remote-rack': [0, 15],
  'cotp.remote-slot': [0, 15],
  'cotp.local-rack': [0, 15],
  'cotp.local-slot': [0, 15],
  'pdu-size': [1, 65535],
  'max-amq-caller': [1, 65535],
  'max-amq-callee': [1, 65535]
} as const;
export type Parameter = keyof typeof parameters;
export const parameterNames = Object.keys(parameters) as Parameter[];

export function integer(value: string, min: number, max: number): boolean {
  return /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
}

export function validHost(host: string): boolean {
  if (/^\[[a-fA-F0-9:.]+\]$/.test(host)) return URL.canParse('http://' + host);
  if (/^[\d.]+$/.test(host)) {
    const parts = host.split('.');
    return parts.length === 4 && parts.every(p => integer(p, 0, 255) && String(Number(p)) === p);
  }
  return host.length <= 253 && host.split('.').every(p => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(p));
}

export interface S7Connection {
  scheme: 's7' | 's7:tcp';
  trailingSlash: boolean;
  host: string;
  port: string;
  controller: Controller;
  options: Partial<Record<Parameter, string>>;
  unknown: string[];
  // Keep the original query tokens, including escaping, order and repeated extensions.
  tokens: { raw: string; key: string; value: string }[];
}

export function newS7(): S7Connection {
  return { scheme: 's7', trailingSlash: false, host: '', port: '', controller: 'ANY', options: {}, unknown: [], tokens: [] };
}

export function parseConnection(raw: string): S7Connection | null {
  const match = /^s7(?::tcp)?:\/\/(\[[^\]]+\]|[^:/?#\s]+)(?::(\d+))?(\/)?(?:\?([^#\s]+))?$/.exec(raw);
  if (!match) return null;
  const result = newS7();
  result.scheme = raw.startsWith('s7:tcp:') ? 's7:tcp' : 's7';
  result.trailingSlash = !!match[3];
  result.host = match[1];
  result.port = match[2] ?? '';
  const seen = new Set<string>();
  for (const token of match[4]?.split('&') ?? []) {
    const [key, value] = new URLSearchParams(token).entries().next().value ?? ['', ''];
    if (key === 'controller-type' || Object.hasOwn(parameters, key)) {
      if (seen.has(key)) return null;
      seen.add(key);
      if (key === 'controller-type') {
        const controller = controllers.find(c => c === value);
        if (!controller) return null;
        result.controller = controller;
      } else {
        result.options[key as Parameter] = value;
      }
    } else {
      result.unknown.push(token);
    }
    result.tokens.push({ raw: token, key, value });
  }
  return result;
}

export function validParameter(key: Parameter, value: string): boolean {
  const [min, max] = parameters[key];
  return integer(value, min, max);
}

export function connectionString(config: S7Connection): string | null {
  const { host, port, controller, options, tokens } = config;
  if (!validHost(host) || (port && !integer(port, 1, 65535)) || !controllers.includes(controller)) return null;
  const pending = new Map<string, string>();
  if (controller !== 'ANY' || tokens.some(t => t.key === 'controller-type')) pending.set('controller-type', controller);
  for (const key of parameterNames) {
    const value = options[key];
    if (value === undefined) continue;
    if (!validParameter(key, value)) return null;
    pending.set(key, value);
  }
  const query: string[] = [];
  for (const { raw, key, value } of tokens) {
    if (key !== 'controller-type' && !Object.hasOwn(parameters, key)) {
      query.push(raw);
      continue;
    }
    const next = pending.get(key);
    if (next !== undefined) query.push(next === value ? raw : key + '=' + next);
    pending.delete(key);
  }
  for (const [key, value] of pending) query.push(key + '=' + value);
  const endpoint = config.scheme + '://' + host + (port ? ':' + port : '') + (config.trailingSlash ? '/' : '');
  return endpoint + (query.length ? '?' + query.join('&') : '');
}

// Java names follow plc-collector-go/internal/plcreader/reader.go, decodeValue.
export const types = {
  BOOL: { code: 'X', java: 'Boolean', bytes: 1 },
  INT: { code: 'W', java: 'Short', bytes: 2 },
  DINT: { code: 'D', java: 'Integer', bytes: 4 },
  REAL: { code: 'D', java: 'Float', bytes: 4 },
  LREAL: { code: 'X', java: 'Double', bytes: 8 }
} as const;
export type PlcType = keyof typeof types;
const areas = ['DB', 'I', 'Q', 'M'] as const;
type Area = typeof areas[number];

export function allowedAreas(controller: Controller): readonly Area[] {
  // For LOGO expose only the VM mapping via DB1.
  return controller === 'LOGO' ? ['DB'] : areas;
}

export function allowedTypes(controller: Controller): PlcType[] {
  return (Object.keys(types) as PlcType[]).filter(t =>
    t !== 'LREAL' || controller === 'S7_1200' || controller === 'S7_1500');
}

export function maxDB(controller: Controller): number {
  return controller === 'S7_200' || controller === 'LOGO' ? 1 : 64000;
}

export interface Address {
  area: Area;
  db: string;
  byte: string;
  bit: string;
  type: PlcType;
}

export function newAddress(): Address {
  return { area: 'DB', db: '1', byte: '0', bit: '0', type: 'INT' };
}

export function addressError(a: Address, controller: Controller): string | null {
  if (!allowedAreas(controller).includes(a.area)) return 'connections.invalid.area';
  if (!allowedTypes(controller).includes(a.type)) return 'connections.invalid.type';
  if (a.area === 'DB' && !integer(a.db, 1, maxDB(controller))) return 'connections.invalid.db';
  if (!integer(a.byte, 0, 65536 - types[a.type].bytes)) return 'connections.invalid.byte';
  if (a.type === 'BOOL' && !integer(a.bit, 0, 7)) return 'connections.invalid.bit';
  return null;
}

export function addressString(a: Address, controller: Controller): string | null {
  if (addressError(a, controller)) return null;
  const prefix = a.area === 'DB' ? 'DB' + Number(a.db) + '.DB' : a.area;
  const bit = a.type === 'BOOL' ? '.' + Number(a.bit) : '';
  return '%' + prefix + types[a.type].code + Number(a.byte) + bit + ':' + a.type;
}

export function parseAddress(raw: string): Address | null {
  const match = /^%(?:DB(\d{1,5})(?:\.DB([XWD]?)|:)|([IQM])([XWD]?))(\d{1,7})(?:\.([0-7]))?:(BOOL|INT|DINT|REAL|LREAL)$/.exec(raw);
  if (!match) return null;
  const [, db, dbCode, area, areaCode, byte, bit, name] = match;
  const type = name as PlcType;
  const code = dbCode || areaCode;
  if (code && code !== types[type].code) return null;
  if (type === 'BOOL' ? bit === undefined : bit !== undefined && bit !== '0') return null;
  const address = { area: (area || 'DB') as Area, db: db || '1', byte, bit: bit ?? '0', type };
  return addressError(address, 'S7_1500') ? null : address;
}
