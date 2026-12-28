import {
  addressString, allowedAreas, allowedTypes, connectionString, newAddress, newS7,
  parseAddress, parseConnection, types, validHost
} from './s7-config';
import { ConnectionEditor } from './connection-editor';
import { emptyConnection } from './connection.models';

const sample = 's7://192.0.2.10?controller-type=S7_300&cotp.remote-slot=2';

function existing() {
  return {
    ...emptyConnection(), name: 'plc-1', resourceVersion: '123', source: 'line', active: true,
    connectionString: sample, pollInterval: '1m30s', readTimeout: '250ms',
    tags: [{ name: 'speed', address: '%DB090:00:INT', javaDataType: 'Short' }]
  };
}

describe('S7 connection', () => {
  it('builds and parses the controller and remote slot', () => {
    const config = newS7();
    config.host = '192.0.2.10';
    config.controller = 'S7_300';
    config.options['cotp.remote-slot'] = '2';
    expect(connectionString(config)).toBe(sample);
    expect(parseConnection(sample)?.options).toEqual(config.options);
    expect(parseConnection(sample)?.controller).toBe('S7_300');
  });

  it('preserves port, ordering, escaping and unknown parameters after changes', () => {
    const raw = 's7://PLC.local:102?x=%26%2b&cotp.remote-rack=01&x=b+c&flag&controller-type=S7_400';
    const config = parseConnection(raw)!;
    expect(connectionString(config)).toBe(raw);
    expect(config.unknown).toEqual(['x=%26%2b', 'x=b+c', 'flag']);
    config.options['cotp.remote-rack'] = '3';
    expect(connectionString(config)).toBe(raw.replace('=01', '=3'));
    delete config.options['cotp.remote-rack'];
    expect(connectionString(config)).toBe(raw.replace('cotp.remote-rack=01&', ''));
  });

  it('keeps explicit TCP transports, IPv6 and optional slashes', () => {
    for (const raw of ['s7:tcp://plc:102/?controller-type=S7_300', 's7://[2001:db8::1]:102', 's7://host/']) {
      expect(connectionString(parseConnection(raw)!)).toBe(raw);
    }
  });

  it('rejects invalid endpoints and ambiguous parameters', () => {
    for (const host of ['', '-plc', 'plc-', 'two words', 'a..b', '256.0.0.1', '1.2.3', 'foo:102', 'host/path']) {
      expect(validHost(host)).withContext(host).toBeFalse();
    }
    for (const host of ['line-1.internal', '192.0.2.10', '[2001:db8::1]']) expect(validHost(host)).toBeTrue();
    expect(parseConnection(sample + '&cotp.remote-slot=3')).toBeNull();
    expect(parseConnection('s7://host?controller-type=other')).toBeNull();
    expect(connectionString(parseConnection('s7://host:65536')!)).toBeNull();
  });

  it('enforces the driver option ranges', () => {
    for (const option of ['cotp.local-rack=16','cotp.remote-slot=-1','cotp.local-slot=1.5','pdu-size=65536',
      'max-amq-caller=0','max-amq-callee=','cotp.remote-rack=abc']) {
      expect(connectionString(parseConnection('s7://plc?' + option)!)).withContext(option).toBeNull();
    }
  });
});

describe('S7 scalar tags', () => {
  for (const [raw, java] of [
    ['%DB90.DBX2.0:BOOL', 'Boolean'], ['%DB90.DBW0:INT', 'Short'], ['%DB90.DBD4:DINT', 'Integer'],
    ['%DB90.DBD4:REAL', 'Float'], ['%DB1.DBX8:LREAL', 'Double'], ['%IX0.7:BOOL', 'Boolean'],
    ['%QW12:INT', 'Short'], ['%MD8:REAL', 'Float']
  ]) {
    it('round-trips ' + raw + ' and maps to ' + java, () => {
      const fields = parseAddress(raw)!;
      expect(addressString(fields, 'S7_1500')).toBe(raw);
      expect(types[fields.type].java).toBe(java);
    });
  }

  it('supports short forms and rejects mismatched codes or offsets', () => {
    expect(parseAddress('%DB90:2.0:BOOL')).toEqual(parseAddress('%DB90.DBX2.0:BOOL'));
    expect(parseAddress('%M8:REAL')).toEqual(parseAddress('%MD8:REAL'));
    for (const bad of ['%DB0.DBW0:INT','%DB64001.DBW1:INT','%IW65535:INT','%IX1:BOOL','%MX2.8:BOOL',
      '%MW0:DINT','%QW3.5:INT','%MD-1:REAL','%DB90.DBW0:INTjunk']) {
      expect(parseAddress(bad)).withContext(bad).toBeNull();
    }
    for (const byte of ['', '1.5', '-1', '1e2', '65536']) {
      expect(addressString({ ...newAddress(), byte }, 'S7_300')).toBeNull();
    }
  });

  it('restricts data types, areas and DB numbers by CPU', () => {
    const fields = parseAddress('%DB2.DBX0:LREAL')!;
    for (const c of ['ANY','S7_200','S7_300','S7_400','LOGO'] as const) {
      expect(allowedTypes(c)).not.toContain('LREAL');
      expect(addressString(fields, c)).toBeNull();
    }
    expect(addressString(fields, 'S7_1200')).toBe('%DB2.DBX0:LREAL');
    expect(allowedAreas('LOGO')).not.toContain('M');
    expect(addressString({ ...newAddress(), db: '2' }, 'S7_200')).toBeNull();
  });
});

describe('Connection editor payload', () => {
  it('preserves existing metadata and short notation without mutating the input', () => {
    const input = existing();
    const editor = new ConnectionEditor(input);
    expect(editor.payload()).toEqual(input);
    editor.rows[0].fields!.type = 'DINT';
    expect(editor.payload()?.tags[0]).toEqual({ name: 'speed', javaDataType: 'Integer', address: '%DB90.DBD0:DINT' });
    expect(input).toEqual(existing());
  });

  it('derives Short even if the old INT mapping was incorrect', () => {
    const input = existing();
    input.tags[0].javaDataType = 'Integer';
    expect(new ConnectionEditor(input).payload()?.tags[0].javaDataType).toBe('Short');
  });

  it('leaves other protocols and opaque tags untouched', () => {
    for (const connectionString of ['modbus-tcp://plc', 'eip://plc', 'logix://plc', sample]) {
      const input = { ...existing(), connectionString, tags: [{ name: 'a', address: '%DB1.DBX2:STRING(12)' }] };
      const editor = new ConnectionEditor(input);
      expect(editor.locked).toBeTrue();
      expect(editor.rows[0].fields).toBeNull();
      expect(editor.payload()).toEqual(input);
    }
  });

  it('blocks invalid existing addresses and incompatible controller changes', () => {
    const input = existing();
    input.tags[0].address = '%MX0.9:BOOL';
    expect(new ConnectionEditor(input).payload()).toBeNull();
    const editor = new ConnectionEditor(existing());
    editor.rows[0].fields!.type = 'LREAL';
    expect(editor.payload()).toBeNull();
    editor.config!.controller = 'S7_1500';
    expect(editor.payload()?.tags[0].javaDataType).toBe('Double');
  });

  it('keeps new connections inactive and validates collector constraints', () => {
    const editor = new ConnectionEditor();
    editor.draft.name = 'test';
    editor.draft.source = 'line';
    editor.config!.host = 'plc';
    expect(editor.payload()).toBeNull();
    editor.rows.push(editor.newTag());
    editor.rows[0].tag.name = 'speed';
    expect(editor.payload()?.active).toBeFalse();
    editor.draft.pollInterval = '49ms';
    expect(editor.payload()).toBeNull();
    editor.draft.pollInterval = '50ms';
    editor.rows.push(editor.newTag());
    editor.rows[1].tag.name = 'speed';
    expect(editor.payload()).toBeNull();
  });
});
