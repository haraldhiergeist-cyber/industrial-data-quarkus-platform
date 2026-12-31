export type PlcConnectionRuntimeState = 'CONNECTED' | 'DISCONNECTED' | 'CONNECTING' | 'DISABLED' | 'UNKNOWN';

export interface PlcConnectionRuntimeStatus {
  name: string;
  state: PlcConnectionRuntimeState;
}

export interface PlcTag {
  name: string;
  address: string;
  javaDataType?: string;
}

export interface PlcConnection {
  name: string;
  resourceVersion?: string;
  active: boolean;
  source: string;
  connectionString: string;
  pollInterval: string;
  readTimeout: string;
  vectorURL: string;
  tags: PlcTag[];
}

export function emptyConnection(): PlcConnection {
  return {
    name: '',
    active: false, // start safely; activate after verifying the PLC address
    source: '',
    connectionString: '',
    pollInterval: '1s',
    readTimeout: '5s',
    vectorURL: 'http://vector-local.industrial.svc.cluster.local:8080/',
    tags: []
  };
}
