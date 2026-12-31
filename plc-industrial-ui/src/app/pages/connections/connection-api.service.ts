import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { PlcConnection, PlcConnectionRuntimeStatus } from './connection.models';

@Injectable({ providedIn: 'root' })
export class ConnectionApiService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.connectionManagerBasePath + '/api/connections';

  list() {
    return this.http.get<PlcConnection[]>(this.url);
  }

  status() {
    return this.http.get<PlcConnectionRuntimeStatus[]>(this.url + '/status');
  }

  create(connection: PlcConnection) {
    return this.http.post<PlcConnection>(this.url, connection);
  }

  update(connection: PlcConnection) {
    return this.http.put<PlcConnection>(
      this.url + '/' + encodeURIComponent(connection.name), connection
    );
  }

  setActive(connection: PlcConnection, active: boolean) {
    return this.http.patch<PlcConnection>(
      this.url + '/' + encodeURIComponent(connection.name) + '/active',
      { active, resourceVersion: connection.resourceVersion }
    );
  }

  delete(connection: PlcConnection) {
    return this.http.delete<void>(
      this.url + '/' + encodeURIComponent(connection.name)
    );
  }
}
