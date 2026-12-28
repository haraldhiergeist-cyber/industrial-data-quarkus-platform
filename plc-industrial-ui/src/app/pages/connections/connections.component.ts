import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ConnectionApiService } from './connection-api.service';
import { AuthService } from '@/app/core/auth/auth.service';
import { PlcConnection, PlcTag, emptyConnection } from './connection.models';
import { TranslatePipe } from '@/app/core/i18n/translate.pipe';
import { TranslationService } from '@/app/core/i18n/translation.service';

interface ConnectionNotice {
  key: string;
  name?: string;
  status?: number;
}

@Component({
  selector: 'app-connections',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslatePipe],
  templateUrl: './connections.component.html',
  styleUrl: './connections.component.scss'
})
export class ConnectionsComponent implements OnInit {
  private readonly translations = inject(TranslationService);
  private readonly api = inject(ConnectionApiService);
  private readonly auth = inject(AuthService);
  // Public browsing remains available. The API independently enforces the write role.
  readonly canWrite = computed(() =>
    this.auth.authenticated() && this.auth.hasRole('plc-connections-write')
  );
  readonly connections = signal<PlcConnection[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<ConnectionNotice | null>(null);
  readonly message = signal<ConnectionNotice | null>(null);
  readonly editing = signal(false);
  readonly isNew = signal(false);
  draft: PlcConnection = emptyConnection();

  ngOnInit(): void {
    void this.reload();
  }

  async reload(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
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
    this.error.set(null);
    this.message.set(null);
  }

  edit(connection: PlcConnection): void {
    if (!this.canWrite()) return;
    this.draft = structuredClone(connection);
    this.isNew.set(false);
    this.editing.set(true);
    this.error.set(null);
    this.message.set(null);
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
    this.error.set(null);
    this.message.set(null);
    try {
      const current = this.isNew()
        ? await firstValueFrom(this.api.create(this.draft))
        : await firstValueFrom(this.api.update(this.draft));
      this.editing.set(false);
      this.message.set({ key: 'connections.success.saved', name: current.name });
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
    if (next && !confirm(this.translateNotice({ key: 'connections.confirm.activate', name: connection.name }))) {
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.message.set(null);
    try {
      await firstValueFrom(this.api.setActive(connection, next));
      this.message.set({
        key: next ? 'connections.success.activated' : 'connections.success.deactivated',
        name: connection.name
      });
      await this.reload();
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async remove(connection: PlcConnection): Promise<void> {
    if (!this.canWrite()) return;
    if (!confirm(this.translateNotice({ key: 'connections.confirm.delete', name: connection.name }))) {
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.delete(connection));
      this.editing.set(false);
      this.message.set({ key: 'connections.success.deleted', name: connection.name });
      await this.reload();
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  translateNotice({ key, name, status }: ConnectionNotice): string {
    return this.translations.translate(key).replace(/\{(name|status)\}/g, (_, field) =>
      field === 'name' ? name ?? '' : String(status)
    );
  }

  private errorMessage(error: unknown): ConnectionNotice {
    if (typeof error === 'object' && error && 'status' in error && typeof error.status === 'number') {
      const { status } = error;
      if (status === 409) return { key: 'connections.errors.conflict', status };
      if (status === 401 || status === 403) return { key: 'connections.errors.forbidden', status };
      return { key: 'connections.errors.http', status };
    }
    return { key: 'connections.errors.unknown' };
  }
}
