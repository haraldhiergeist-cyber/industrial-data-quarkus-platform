import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ConnectionApiService } from './connection-api.service';
import { AuthService } from '@/app/core/auth/auth.service';
import { PlcConnection, PlcTag, emptyConnection } from './connection.models';

@Component({
  selector: 'app-connections',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './connections.component.html',
  styleUrl: './connections.component.scss'
})
export class ConnectionsComponent implements OnInit {
  private readonly api = inject(ConnectionApiService);
  private readonly auth = inject(AuthService);
  // Public browsing remains available. The API independently enforces the write role.
  readonly canWrite = computed(() =>
    this.auth.authenticated() && this.auth.hasRole('plc-connections-write')
  );
  readonly connections = signal<PlcConnection[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly editing = signal(false);
  readonly isNew = signal(false);
  draft: PlcConnection = emptyConnection();

  ngOnInit(): void {
    void this.reload();
  }

  async reload(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      this.connections.set(await firstValueFrom(this.api.list()));
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  create(): void {
    if (!this.canWrite()) return;
    this.draft = emptyConnection();
    this.isNew.set(true);
    this.editing.set(true);
    this.error.set('');
    this.message.set('');
  }

  edit(connection: PlcConnection): void {
    if (!this.canWrite()) return;
    this.draft = structuredClone(connection);
    this.isNew.set(false);
    this.editing.set(true);
    this.error.set('');
    this.message.set('');
  }

  cancel(): void {
    this.editing.set(false);
  }

  addTag(): void {
    this.draft.tags.push({ name: '', address: '', javaDataType: '' });
  }

  removeTag(index: number): void {
    this.draft.tags.splice(index, 1);
  }

  trackTag(index: number, _tag: PlcTag): number {
    return index;
  }

  async save(): Promise<void> {
    if (!this.canWrite()) return;
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      const current = this.isNew()
        ? await firstValueFrom(this.api.create(this.draft))
        : await firstValueFrom(this.api.update(this.draft));
      this.editing.set(false);
      this.message.set('Verbindung ' + current.name + ' gespeichert.');
      await this.reload();
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async toggleActive(connection: PlcConnection): Promise<void> {
    if (!this.canWrite()) return;
    const next = !connection.active;
    if (next && !confirm('SPS-Verbindung ' + connection.name + ' wirklich aktivieren?')) {
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await firstValueFrom(this.api.setActive(connection, next));
      this.message.set(connection.name + (next ? ' aktiviert.' : ' deaktiviert.'));
      await this.reload();
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async remove(connection: PlcConnection): Promise<void> {
    if (!this.canWrite()) return;
    if (!confirm('PLCConnection ' + connection.name + ' wirklich löschen? Der Operator entfernt ihre Collector-Ressourcen.')) {
      return;
    }
    this.saving.set(true);
    this.error.set('');
    try {
      await firstValueFrom(this.api.delete(connection));
      this.editing.set(false);
      this.message.set(connection.name + ' gelöscht.');
      await this.reload();
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  private errorMessage(error: unknown): string {
    if (typeof error === 'object' && error && 'status' in error) {
      const status = (error as { status: number }).status;
      if (status === 409) return 'Konflikt: Die Verbindung wurde zwischenzeitlich geändert. Bitte neu laden.';
      if (status === 401 || status === 403) return 'Keine Berechtigung. Änderungen erfordern die Rolle plc-connections-write.';
      return 'Connection Manager nicht erreichbar oder Fehler (HTTP ' + status + ').';
    }
    return 'Unbekannter Fehler beim Aufruf des Connection Managers.';
  }
}
