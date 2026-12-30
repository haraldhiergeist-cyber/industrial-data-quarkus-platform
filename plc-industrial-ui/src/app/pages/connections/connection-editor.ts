import { emptyConnection, PlcConnection, PlcTag } from './connection.models';
import {
  Address, addressString, connectionString, newAddress, newS7, parseAddress, parseConnection,
  integer, parameterNames, S7Connection, types, validParameter
} from './s7-config';

export interface TagRow {
  tag: PlcTag;
  fields: Address | null;
  original: string | null;
  malformed: boolean;
}

const units: Record<string, number> = {
  h: 3600000, m: 60000, s: 1000, ms: 1, us: .001, 'µs': .001, 'μs': .001, ns: .000001
};

function milliseconds(value: string): number {
  const pattern = /(\d+(?:\.\d*)?|\.\d+)(ms|us|µs|μs|ns|s|m|h)/gy;
  let total = 0;
  let end = 0;
  for (const match of value.matchAll(pattern)) {
    total += Math.floor(Number(match[1]) * units[match[2]] * 1e6);
    end += match[0].length;
  }
  return end === value.length && total < 2 ** 63 ? total / 1e6 : 0;
}

export class ConnectionEditor {
  readonly draft: PlcConnection;
  readonly config: S7Connection | null;
  readonly rows: TagRow[];
  readonly protocol: string;

  constructor(connection?: PlcConnection) {
    this.draft = connection ? structuredClone(connection) : emptyConnection();
    this.config = connection ? parseConnection(connection.connectionString) : newS7();
    this.protocol = connection ? connection.connectionString.split(':')[0] : 's7';
    this.rows = this.draft.tags.map(tag => {
      const fields = this.config ? parseAddress(tag.address) : null;
      return {
        tag, fields,
        original: fields ? addressString(fields, 'S7_1500') : null,
        // Distinguish invalid scalar input from opaque extensions (arrays, strings, etc.).
        malformed: !!this.config && !fields && /^%(DB|[IQM])[^[]*:(BOOL|INT|DINT|REAL|LREAL)$/.test(tag.address)
      };
    });
  }

  get locked(): boolean {
    return !this.config || this.rows.some(row => !row.fields && !row.malformed);
  }

  newTag(): TagRow {
    return { tag: { name: '', address: '' }, fields: newAddress(), original: null, malformed: false };
  }

  javaType(row: TagRow): string | undefined {
    return row.fields ? types[row.fields.type].java : row.tag.javaDataType;
  }

  tagNameValid(row: TagRow, original: TagRow | null): boolean {
    return !!row.tag.name.trim() && !this.rows.some(other => other !== original && other.tag.name === row.tag.name);
  }

  get preview(): string | null {
    return this.config ? connectionString(this.config) : this.draft.connectionString;
  }

  address(row: TagRow): string | null {
    if (!row.fields || !this.config) return row.tag.address;
    const generated = addressString(row.fields, this.config.controller);
    return generated && generated === row.original ? row.tag.address : generated;
  }

  get readOnlyHost(): string {
    const raw = this.draft.connectionString;
    return URL.canParse(raw) ? new URL(raw).hostname : '';
  }

  get nameValid(): boolean {
    const name = this.draft.name;
    return name.length <= 63 && /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name);
  }

  get sourceValid(): boolean {
    return !!this.draft.source.trim();
  }

  get advancedError(): string | null {
    const d = this.draft;
    if (this.config) {
      const { port, options } = this.config;
      if (port && !integer(port, 1, 65535)) return 'connections.invalid.connection';
      for (const key of parameterNames) {
        const value = options[key];
        if (value !== undefined && !validParameter(key, value)) return 'connections.invalid.connection';
      }
    }
    if (milliseconds(d.pollInterval) < 50) return 'connections.invalid.poll';
    if (!milliseconds(d.readTimeout)) return 'connections.invalid.timeout';
    if (!/^https?:\/\/[^\s/]/.test(d.vectorURL) || !URL.canParse(d.vectorURL)) return 'connections.invalid.vector';
    return null;
  }

  get error(): string | null {
    if (!this.nameValid) return 'connections.invalid.name';
    if (!this.sourceValid) return 'connections.invalid.source';
    const advanced = this.advancedError;
    if (advanced) return advanced;
    if (!this.preview) return 'connections.invalid.connection';
    if (!this.rows.length) return 'connections.invalid.empty';
    const names = new Set<string>();
    for (const row of this.rows) {
      if (!row.tag.name.trim() || names.has(row.tag.name)) return 'connections.invalid.tag';
      names.add(row.tag.name);
      if (row.malformed || !this.address(row)?.trim()) return 'connections.invalid.address';
    }
    return null;
  }

  payload(): PlcConnection | null {
    if (this.error) return null;
    return {
      ...this.draft,
      connectionString: this.preview!,
      tags: this.rows.map(row => row.fields
        ? { ...row.tag, address: this.address(row)!, javaDataType: this.javaType(row) }
        : { ...row.tag })
    };
  }
}
