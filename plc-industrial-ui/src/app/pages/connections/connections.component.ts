import { CommonModule } from '@angular/common';
import { Component, DestroyRef, ElementRef, Injector, OnInit, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom, interval } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ConnectionApiService } from './connection-api.service';
import { AuthService } from '@/app/core/auth/auth.service';
import { PlcConnection, PlcConnectionRuntimeState } from './connection.models';
import { TranslatePipe } from '@/app/core/i18n/translate.pipe';
import { TranslationService } from '@/app/core/i18n/translation.service';
import { DialogModule } from 'primeng/dialog';
import { SelectModule } from 'primeng/select';
import { ConnectionEditor, TagRow } from './connection-editor';
import {
  addressError, allowedAreas, allowedTypes, controllers, integer, maxDB, Parameter,
  parameterNames, parameters, types, validHost, validParameter
} from './s7-config';

interface ConnectionNotice {
  key: string;
  name?: string;
  status?: number;
}

@Component({
  selector: 'app-connections',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslatePipe, DialogModule, SelectModule],
  templateUrl: './connections.component.html',
  styleUrl: './connections.component.scss'
})
export class ConnectionsComponent implements OnInit {
  private readonly translations = inject(TranslationService);
  private readonly api = inject(ConnectionApiService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  // Public browsing remains available. The API independently enforces the write role.
  readonly canWrite = computed(() =>
    this.auth.authenticated() && this.auth.hasRole('plc-connections-write')
  );
  readonly connections = signal<PlcConnection[]>([]);
  readonly connectionStates = signal<Record<string, PlcConnectionRuntimeState>>({});
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<ConnectionNotice | null>(null);
  readonly message = signal<ConnectionNotice | null>(null);
  readonly editing = signal(false);
  readonly isNew = signal(false);
  editor = new ConnectionEditor();
  readonly controllers = controllers;
  readonly remoteParameters = ['cotp.remote-rack', 'cotp.remote-slot'] as const;
  readonly parameterNames = parameterNames.filter(key => !key.startsWith('cotp.remote-'));
  readonly parameters = parameters;
  readonly types = types;
  readonly validHost = validHost;
  readonly validParameter = validParameter;
  readonly integer = integer;
  readonly bitOptions = ['0', '1', '2', '3', '4', '5', '6', '7'];
  readonly maxDB = maxDB;
  readonly addressError = addressError;

  tagSearch = '';
  readonly advancedOpen = signal(false);
  private readonly injector = inject(Injector);
  private readonly tagList = viewChild<ElementRef<HTMLElement>>('tagList');
  tagDialog: {
    original: TagRow | null;
    row: TagRow;
    areas: string[];
    dataTypes: string[];
  } | null = null;

  get matchingTags(): TagRow[] {
    const query = this.tagSearch.trim().toLowerCase();
    if (!query) return this.editor.rows;
    return this.editor.rows.filter(row => row.tag.name.toLowerCase().includes(query)
      || (this.editor.address(row) ?? '').toLowerCase().includes(query));
  }

  filterTags(query: string): void {
    this.tagSearch = query;
    const list = this.tagList()?.nativeElement;
    if (list) list.scrollTop = 0;
  }

  openTag(original: TagRow | null = null): void {
    if (!this.canWrite() || !this.editing() || this.saving() || this.tagDialog) return;
    if (original ? !this.editor.rows.includes(original) : !this.editor.config) return;
    const config = this.editor.config;
    this.tagDialog = {
      original,
      row: original ? structuredClone(original) : this.editor.newTag(),
      areas: config ? [...allowedAreas(config.controller)] : [],
      dataTypes: config ? allowedTypes(config.controller) : []
    };
  }

  get tagValid(): boolean {
    if (!this.tagDialog) return false;
    const { row, original } = this.tagDialog;
    return this.editor.tagNameValid(row, original) && !row.malformed && !!this.editor.address(row)?.trim();
  }

  applyTag(): void {
    if (!this.canWrite() || !this.editing() || this.saving() || !this.tagDialog || !this.tagValid) return;
    const { row, original } = this.tagDialog;
    const rows = this.editor.rows;
    if (original) {
      const index = rows.indexOf(original);
      if (index < 0) return;
      rows[index] = row;
    } else {
      rows.push(row);
    }
    this.tagDialog = null;
    // Keep the affected row visible even if the new name or address no longer matches.
    const resetFilter = !this.matchingTags.includes(row);
    if (resetFilter) this.filterTags('');
    if (!original || resetFilter) {
      afterNextRender(() => {
        const list = this.tagList()?.nativeElement;
        const index = this.matchingTags.indexOf(row);
        const target = list?.querySelector('tbody')?.rows[index];
        if (list && target) list.scrollTop = target.offsetTop - list.clientHeight / 2;
      }, { injector: this.injector });
    }
  }

  deleteTag(row: TagRow): void {
    if (!this.canWrite() || !this.editing() || this.saving() || this.tagDialog) return;
    const index = this.editor.rows.indexOf(row);
    if (index < 0 || !confirm(this.translateNotice({ key: 'connections.tagTable.confirmDelete', name: row.tag.name }))) return;
    this.editor.rows.splice(index, 1);
  }

  setRemote(key: Parameter, value: string): void {
    if (!this.editor.config) return;
    if (value === '') this.removeParameter(key);
    else this.editor.config.options[key] = value;
  }

  addParameter(select: HTMLSelectElement): void {
    const key = select.value as Parameter;
    const config = this.editor.config;
    if (config && parameterNames.includes(key)) config.options[key] = '';
    select.value = '';
  }

  removeParameter(key: Parameter): void {
    if (this.editor.config) delete this.editor.config.options[key];
  }

  ngOnInit(): void {
    void this.reload();
    interval(30_000).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => void this.refreshStatus());
  }

  statusFor(connection: PlcConnection): PlcConnectionRuntimeState {
    return connection.active
      ? (this.connectionStates()[connection.name] ?? 'UNKNOWN')
      : 'DISABLED';
  }

  async refreshStatus(): Promise<void> {
    try {
      const results = await firstValueFrom(this.api.status());
      this.connectionStates.set(Object.fromEntries(
        results.map(result => [result.name, result.state])
      ));
    } catch {
      // A monitoring outage must not leave a stale green CONNECTED indicator.
      this.connectionStates.set({});
    }
  }

  async reload(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.connections.set(await firstValueFrom(this.api.list()));
      await this.refreshStatus();
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  create(): void {
    if (!this.canWrite()) return;
    this.tagDialog = null;
    this.filterTags('');
    this.editor = new ConnectionEditor();
    this.advancedOpen.set(false);
    this.isNew.set(true);
    this.editing.set(true);
    this.error.set(null);
    this.message.set(null);
  }

  edit(connection: PlcConnection): void {
    if (!this.canWrite()) return;
    this.tagDialog = null;
    this.filterTags('');
    this.editor = new ConnectionEditor(connection);
    this.advancedOpen.set(!!this.editor.advancedError);
    this.isNew.set(false);
    this.editing.set(true);
    this.error.set(null);
    this.message.set(null);
  }

  cancel(): void {
    this.tagDialog = null;
    this.editing.set(false);
  }

  async save(): Promise<void> {
    if (!this.canWrite()) return;
    if (this.saving() || this.tagDialog) return;
    if (this.editor.advancedError) {
      this.advancedOpen.set(true);
      return;
    }
    const payload = this.editor.payload();
    if (!payload) return;
    this.saving.set(true);
    this.error.set(null);
    this.message.set(null);
    try {
      const current = this.isNew()
        ? await firstValueFrom(this.api.create(payload))
        : await firstValueFrom(this.api.update(payload));
      this.editing.set(false);
      this.message.set({ key: 'connections.success.saved', name: current.name });
      await this.reload();
    }
    catch (error) {
      console.error('PLC connection save failed:', error);
      this.error.set(this.errorMessage(error));
    }
    finally {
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
