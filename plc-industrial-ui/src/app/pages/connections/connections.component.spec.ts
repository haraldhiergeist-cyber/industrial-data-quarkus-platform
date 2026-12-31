import { TestBed } from '@angular/core/testing';
import { signal, ViewContainerRef } from '@angular/core';
import { By } from '@angular/platform-browser';
import { NgModel } from '@angular/forms';
import { firstValueFrom, Observable, of, timeout } from 'rxjs';
import { Dialog } from 'primeng/dialog';
import { AuthService } from '@/app/core/auth/auth.service';
import { TranslationService } from '@/app/core/i18n/translation.service';
import { ConnectionApiService } from './connection-api.service';
import { ConnectionsComponent } from './connections.component';
import { emptyConnection } from './connection.models';

describe('ConnectionsComponent', () => {
  const input = {
    ...emptyConnection(), name: 'plc', source: 'line', resourceVersion: '17',
    connectionString: 's7://plc?controller-type=S7_1500&vendor=a%26b',
    tags: [{ name: 'speed', address: '%DB90.DBW0:INT', javaDataType: 'Short' }]
  };

  async function setup(write: boolean) {
    const api = {
      create: jasmine.createSpy().and.returnValue(of(input)),
      list: jasmine.createSpy().and.returnValue(of([input])),
      status: jasmine.createSpy().and.returnValue(of([{ name: 'plc', state: 'DISCONNECTED' }])),
      update: jasmine.createSpy().and.returnValue(of(input))
    };
    const language = signal('de');
    const authenticated = signal(write);
    TestBed.configureTestingModule({
      imports: [ConnectionsComponent],
      providers: [
        { provide: ConnectionApiService, useValue: api },
        { provide: AuthService, useValue: {
          authenticated, hasRole: (role: string) => role === 'plc-connections-write'
        } },
        { provide: TranslationService, useValue: {
          currentLanguage: language, translate: (key: string) => language() + '.' + key
        } }
      ]
    });
    const fixture = TestBed.createComponent(ConnectionsComponent);
    const page = fixture.componentInstance;
    const root: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    await fixture.whenStable();
    page.edit(input);
    fixture.detectChanges();
    await fixture.whenStable();
    async function change(name: string, value: string) {
      const control = fixture.debugElement.queryAll(By.directive(NgModel))
        .find(el => el.injector.get(NgModel).name === name);
      if (!control) throw new Error('Missing control ' + name);
      const field: HTMLInputElement | HTMLSelectElement = control.nativeElement;
      if (field.matches('p-select')) {
        const combo = field.querySelector<HTMLElement>('[role="combobox"]')!;
        combo.click();
        await fixture.whenStable();
        const list = document.getElementById(combo.getAttribute('aria-controls')!);
        const option = Array.from(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
          .find(item => item.getAttribute('aria-label') === value);
        if (!option) throw new Error('Missing option ' + name + ' / ' + value);
        option.click();
        await fixture.whenStable();
        return;
      }
      field.value = value;
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input'));
      await fixture.whenStable();
    }
    // Angular can stabilize before PrimeNG finishes the leave animation.
    async function closeTag(action: () => void) {
      const dialog: Dialog = fixture.debugElement.query(By.directive(Dialog)).componentInstance;
      const hidden = firstValueFrom(dialog.onHide.pipe(timeout(2000)));
      action();
      await hidden;
      await fixture.whenStable();
    }
    async function click(selector: string) {
      const button = root.querySelector<HTMLButtonElement>(selector);
      if (!button) throw new Error('Missing button ' + selector);
      if (button.closest('p-dialog')) return closeTag(() => button.click());
      button.click();
      await fixture.whenStable();
    }
    return { page, fixture, root, api, change, language, click, authenticated, closeTag };
  }

  it('releases the body scroll lock after cancel, apply, the close button and Escape', async () => {
    const { page, root, click, change, api, closeTag } = await setup(true);
    const locked = () => document.body.classList.contains('p-overflow-hidden');
    const host = root.querySelector('p-dialog');
    expect(host).not.toBeNull();
    const initialOverflow = getComputedStyle(document.body).overflowY;
    expect(locked()).toBeFalse();
    for (const action of ['cancel', 'apply', 'close', 'escape']) {
      await click('.tag-table .secondary');
      expect(locked()).withContext(action + ' opened').toBeTrue();
      await change('tagName', action);
      switch (action) {
        case 'cancel': await click('.tag-dialog .secondary'); break;
        case 'apply': await click('.tag-dialog button[type=submit]'); break;
        case 'close': await click('.p-dialog-close-button'); break;
        case 'escape':
          await closeTag(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
          break;
      }
      expect(page.tagDialog).withContext(action).toBeNull();
      expect(root.querySelector('p-dialog')).toBe(host);
      expect(root.querySelector('[data-p-scrollblocker-active="true"]')).withContext(action).toBeNull();
      expect(locked()).withContext(action + ' closed').toBeFalse();
      expect(getComputedStyle(document.body).overflowY).toBe(initialOverflow);
      expect(page.editor.rows[0].tag.name).toBe(action === 'cancel' ? 'speed' : 'apply');
    }
    expect(api.update).not.toHaveBeenCalled();
  });

  it('keeps scrolling blocked until the last modal dialog closes', async () => {
    const { click, fixture } = await setup(true);
    const container = fixture.debugElement.query(By.directive(Dialog)).injector.get(ViewContainerRef);
    const other = container.createComponent(Dialog);
    other.setInput('modal', true);
    other.setInput('visible', true);
    fixture.detectChanges();
    await fixture.whenStable();

    await click('.tag-table .secondary');
    expect(document.querySelectorAll('[data-p-scrollblocker-active="true"]').length).toBe(2);
    await click('.tag-dialog .secondary');
    expect(document.body.classList.contains('p-overflow-hidden')).toBeTrue();

    const hidden = firstValueFrom(other.instance.onHide.pipe(timeout(2000)));
    other.setInput('visible', false);
    fixture.detectChanges();
    await hidden;
    await fixture.whenStable();
    expect(document.body.classList.contains('p-overflow-hidden')).toBeFalse();
  });

  it('shows live status separately from activation and fails closed on monitoring errors', async () => {
    const { page, fixture, root, api } = await setup(false);
    expect(api.status).toHaveBeenCalled();
    expect(page.statusFor(input)).toBe('DISCONNECTED');
    expect(root.textContent).toContain('de.connections.runtimeStatus.DISCONNECTED');
    api.status.and.returnValue(of([{ name: 'plc', state: 'CONNECTED' }]));
    await page.refreshStatus();
    fixture.detectChanges();
    expect(page.statusFor(input)).toBe('CONNECTED');
    expect(page.statusFor({ ...input, active: false })).toBe('DISABLED');
    api.status.and.returnValue(new Observable(observer => observer.error(new Error('Prometheus offline'))));
    await page.refreshStatus();
    fixture.detectChanges();
    expect(page.statusFor(input)).toBe('UNKNOWN');
  });

  it('keeps public reads and rejects edits without the write role', async () => {
    const { page, root, api } = await setup(false);
    expect(api.list).toHaveBeenCalled();
    expect(root.textContent).toContain(input.connectionString);
    expect(root.querySelector('form')).toBeNull();
    page.openTag();
    expect(page.tagDialog).toBeNull();
    await page.save();
    expect(api.update).not.toHaveBeenCalled();
  });

  it('blocks applying, deleting and creating tags when permission is lost', async () => {
    const { page, click, change, authenticated, fixture, api } = await setup(true);
    await click('.tag-table .secondary');
    await change('tagName', 'modified');
    authenticated.set(false);
    await fixture.whenStable();
    page.applyTag();
    expect(page.editor.payload()).toEqual(input);
    await click('.tag-dialog .secondary');
    const confirmation = spyOn(window, 'confirm').and.returnValue(true);
    page.deleteTag(page.editor.rows[0]);
    page.openTag();
    page.openTag(page.editor.rows[0]);
    expect(confirmation).not.toHaveBeenCalled();
    expect(page.tagDialog).toBeNull();
    expect(page.editor.payload()).toEqual(input);
    await page.save();
    expect(api.update).not.toHaveBeenCalled();
  });

  it('loads every existing DB and BOOL field in the dialog and restores it after cancel', async () => {
    const { page, root, fixture, click, change, api } = await setup(true);
    const original = {
      ...input, tags: [{ name: 'pump', address: '%DB90.DBX12.6:BOOL', javaDataType: 'Boolean' }]
    };
    page.edit(original);
    fixture.detectChanges();
    await fixture.whenStable();
    const table = root.querySelector('.tag-table')!;
    expect(table.querySelectorAll('input, select, p-select').length).toBe(0);
    expect(table.querySelector('.pi-pencil')).toBeTruthy();
    expect(table.querySelector('.pi-trash')).toBeTruthy();
    const field = (name: string) => root.querySelector<HTMLInputElement>('.tag-dialog input[name="' + name + '"]')!;
    function expectLoaded() {
      expect(root.querySelector('p-dialog [role="dialog"]')).toBeTruthy();
      expect(field('tagName').value).toBe('pump');
      expect(field('db').type).toBe('number');
      expect(field('db').value).toBe('90');
      expect(field('byte').type).toBe('number');
      expect(field('byte').value).toBe('12');
      expect(root.querySelector('#tag-area')?.textContent).toContain('connections.areas.DB');
      expect(root.querySelector('#tag-type')?.textContent).toContain('BOOL');
      expect(root.querySelector('#tag-bit')?.textContent).toContain('6');
      expect(root.querySelector('.tag-dialog')!.textContent).toContain('%DB90.DBX12.6:BOOL');
      expect(root.querySelector('.tag-dialog')!.textContent).toContain('Boolean');
    }
    await click('.tag-table .secondary');
    expectLoaded();
    await change('tagName', 'other');
    await change('db', '3');
    await change('byte', '4');
    await change('bit', '2');
    await change('area', 'M');
    expect(field('db')).toBeNull();
    await change('type', 'REAL');
    expect(root.querySelector('#tag-bit')).toBeNull();
    expect(root.querySelector('.tag-dialog')!.textContent).toContain('%MD4:REAL');
    expect(root.querySelector('.tag-dialog')!.textContent).toContain('Float');
    await click('.tag-dialog .secondary');
    expect(page.editor.payload()).toEqual(original);
    expect(table.textContent).toContain('%DB90.DBX12.6:BOOL');
    await click('.tag-table .secondary');
    expectLoaded();
    await click('.tag-dialog .secondary');
    expect(api.update).not.toHaveBeenCalled();
  });

  it('uses the controller choices and reopens locally applied values', async () => {
    const { page, root, change, click, api } = await setup(true);
    await change('controller', 'S7_300');
    await click('.tag-table .secondary');
    expect(page.tagDialog?.areas).toEqual(['DB', 'I', 'Q', 'M']);
    expect(page.tagDialog?.dataTypes).toEqual(['BOOL', 'INT', 'DINT', 'REAL']);
    expect(root.querySelector('.tag-dialog')!.textContent).toContain('Short');
    await change('area', 'I');
    await change('byte', '8');
    await change('type', 'REAL');
    await click('.tag-dialog button[type=submit]');
    expect(root.querySelector('.tag-table')!.textContent).toContain('%ID8:REAL');
    expect(page.editor.payload()?.tags[0].javaDataType).toBe('Float');
    await click('.tag-table .secondary');
    expect(root.querySelector('#tag-area')?.textContent).toContain('connections.areas.I');
    expect(root.querySelector('#tag-type')?.textContent).toContain('REAL');
    expect(root.querySelector('.tag-dialog input[name=db]')).toBeNull();
    await click('.tag-dialog .secondary');
    expect(api.update).not.toHaveBeenCalled();
  });

  it('updates previews and saves only the REST fields', async () => {
    const { page, root, api, change, language, fixture, click } = await setup(true);
    expect(root.querySelector('input[name="connectionString"]')).toBeNull();
    expect(root.querySelector('.tag-table input')).toBeNull();
    await change('cotp.remote-slot', '2');
    await click('.tag-table .secondary');
    expect(root.querySelectorAll('output')[1].textContent).toContain('%DB90.DBW0:INT');
    await change('type', 'BOOL');
    await change('bit', '7');
    expect(root.textContent).toContain('%DB90.DBX0.7:BOOL');
    expect(root.textContent).toContain('Boolean');
    language.set('en');
    await fixture.whenStable();
    expect(root.textContent).toContain('en.connections.setup.bit');
    expect(page.editor.payload()).toEqual({ ...input, connectionString: input.connectionString + '&cotp.remote-slot=2' });
    await click('.tag-dialog button[type=submit]');
    expect(root.querySelector('.tag-table')!.textContent).toContain('%DB90.DBX0.7:BOOL');
    expect(api.update).not.toHaveBeenCalled();
    await page.save();
    expect(api.update).toHaveBeenCalledWith({
      ...input, connectionString: input.connectionString + '&cotp.remote-slot=2',
      tags: [{ name: 'speed', address: '%DB90.DBX0.7:BOOL', javaDataType: 'Boolean' }]
    });
  });

  it('adds only a valid, uniquely named tag and appends it locally', async () => {
    const { page, root, api, click, change } = await setup(true);
    await click('.add-tag');
    const apply = root.querySelector<HTMLButtonElement>('.tag-dialog button[type=submit]')!;
    expect(apply.disabled).toBeTrue();
    await change('tagName', 'speed');
    expect(apply.disabled).toBeTrue();
    await change('tagName', 'load');
    await change('byte', '-1');
    expect(apply.disabled).toBeTrue();
    await change('byte', '4');
    expect(apply.disabled).toBeFalse();
    await click('.tag-dialog button[type=submit]');
    expect(page.editor.payload()?.tags).toEqual([...input.tags,
      { name: 'load', address: '%DB1.DBW4:INT', javaDataType: 'Short' }]);
    expect(api.update).not.toHaveBeenCalled();
  });

  it('discards name and address edits and cancels additions', async () => {
    const { page, click, change, api } = await setup(true);
    await click('.tag-table .secondary');
    await change('tagName', 'modified');
    await change('type', 'REAL');
    await click('.tag-dialog .secondary');
    await click('.add-tag');
    await change('tagName', 'extra');
    await click('.tag-dialog .secondary');
    expect(page.editor.payload()).toEqual(input);
    expect(api.update).not.toHaveBeenCalled();
  });

  it('deletes only after confirmation and makes no immediate request', async () => {
    const { page, click, api } = await setup(true);
    const confirmation = spyOn(window, 'confirm').and.returnValues(false, true);
    await click('.tag-table .danger');
    expect(page.editor.rows.length).toBe(1);
    await click('.tag-table .danger');
    expect(confirmation).toHaveBeenCalledTimes(2);
    expect(page.editor.rows.length).toBe(0);
    expect(api.update).not.toHaveBeenCalled();
  });

  it('keeps the advanced fields collapsed and submits their original values untouched', async () => {
    const { page, fixture, root, click, api } = await setup(true);
    const existing = {
      ...input, active: true, pollInterval: '230ms', readTimeout: '7s', vectorURL: 'https://other.example/collect',
      connectionString: input.connectionString + '&cotp.remote-rack=01&cotp.remote-slot=2&pdu-size=480'
    };
    page.edit(existing);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(root.querySelector('#advanced-settings')?.getClientRects().length).toBe(0);
    expect(root.querySelector('.advanced-toggle')?.getAttribute('aria-expanded')).toBe('false');
    const fields = root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('.editor > fieldset .form-grid :is(select, input)');
    expect(Array.from(fields, field => field.name)).toEqual(['', 'host', 'name', 'source']);
    expect(fields[0].tagName).toBe('SELECT');
    expect((fields[2] as HTMLInputElement).readOnly).toBeTrue();
    expect((fields[3] as HTMLInputElement).readOnly).toBeFalse();
    expect(root.querySelector('#advanced-settings :is([name=name], [name=source])')).toBeNull();
    await click('.editor button[type=submit]');
    expect(api.update).toHaveBeenCalledOnceWith(existing);
  });

  it('keeps edited settings and the connection string when toggling, and resets on the next edit', async () => {
    const { page, fixture, root, click, change, language } = await setup(true);
    const panel = root.querySelector<HTMLElement>('#advanced-settings')!;
    await click('.advanced-toggle');
    expect(panel.hidden).toBeFalse();
    await change('controller', 'S7_300');
    await change('cotp.remote-slot', '3');
    await change('pollInterval', '250ms');
    const expected = { ...input, pollInterval: '250ms',
      connectionString: 's7://plc?controller-type=S7_300&vendor=a%26b&cotp.remote-slot=3' };
    await click('.advanced-toggle');
    expect(panel.hidden).toBeTrue();
    expect(page.editor.payload()).toEqual(expected);
    language.set('en');
    await click('.advanced-toggle');
    expect(root.querySelector('.advanced-toggle')?.textContent).toContain('en.connections.setup.advanced');
    expect(panel.querySelector<HTMLInputElement>('[name=pollInterval]')?.value).toBe('250ms');
    expect(page.editor.payload()).toEqual(expected);
    page.edit(input);
    fixture.detectChanges();
    expect(panel.hidden).toBeTrue();
  });

  it('shows name and source errors in the main grid independently of technical errors', async () => {
    const { page, fixture, root, click, change, api } = await setup(true);
    page.create();
    fixture.detectChanges();
    await fixture.whenStable();
    const panel = root.querySelector<HTMLElement>('#advanced-settings')!;
    expect(panel.hidden).toBeTrue();
    await change('host', 'plc.example');
    const grid = root.querySelector('.editor > fieldset .form-grid')!;
    expect(grid.querySelector<HTMLInputElement>('[name=name]')?.readOnly).toBeFalse();
    await change('name', 'Invalid Name');
    await change('source', '   ');
    expect(grid.querySelector('#connection-name-help.invalid')?.textContent).toContain('connections.invalid.name');
    expect(grid.querySelector('#connection-source-help.invalid')?.textContent).toContain('connections.invalid.source');
    expect(root.querySelector<HTMLButtonElement>('.editor button[type=submit]')?.disabled).toBeTrue();
    await page.save();
    expect(panel.hidden).toBeTrue();
    expect(api.create).not.toHaveBeenCalled();
    await click('.advanced-toggle');
    await click('.advanced-toggle');
    expect(panel.hidden).toBeTrue();
    expect(grid.querySelectorAll('input[aria-invalid=true]').length).toBe(2);
    await change('name', 'new-plc');
    await change('source', 'production');
    expect(grid.querySelectorAll('.invalid').length).toBe(0);
    await click('.advanced-toggle');
    await change('readTimeout', '0s');
    await click('.advanced-toggle');
    expect(panel.hidden).toBeFalse();
    expect(panel.querySelector('[role=alert]')?.textContent).toContain('connections.invalid.timeout');
    await change('readTimeout', '2s');
    await click('.advanced-toggle');
    expect(panel.hidden).toBeTrue();
  });

  it('keeps the host visible and read-only for a preserved protocol', async () => {
    const { page, fixture, root, click } = await setup(true);
    const existing = { ...input, connectionString: 'modbus-tcp://plc.example:502' };
    page.edit(existing);
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    await fixture.whenStable();
    const host = root.querySelector<HTMLInputElement>('.editor > fieldset input[name=host]')!;
    expect(host.value).toBe('plc.example');
    expect(host.readOnly).toBeTrue();
    await click('.advanced-toggle');
    expect(root.querySelectorAll('.editor > fieldset .form-grid > label').length).toBe(4);
    expect(page.editor.payload()).toEqual(existing);
  });

  it('opens advanced settings on load for invalid timing, URLs and PLC parameters', async () => {
    const { page, fixture, root } = await setup(true);
    for (const invalid of [{ pollInterval: '5ms' }, { vectorURL: 'ftp://host' },
      { connectionString: input.connectionString + '&cotp.remote-slot=16' }]) {
      page.edit({ ...input, ...invalid });
      fixture.detectChanges();
      await fixture.whenStable();
      expect(root.querySelector('.advanced-toggle')?.getAttribute('aria-expanded')).toBe('true');
      expect(page.editor.payload()).toBeNull();
    }
  });

  it('scrolls 100 rows under a sticky header, filters by name or address and preserves order', async () => {
    const { page, root, fixture, click, change } = await setup(true);
    const tags = Array.from({length: 100}, (_, i) =>
      ({ name: 'motor-' + i, address: '%MW' + i + ':INT', javaDataType: 'Short' }));
    page.edit({ ...input, tags });
    fixture.detectChanges();
    await fixture.whenStable();
    const rows = () => root.querySelectorAll('.tag-table tbody tr');
    const list = root.querySelector<HTMLElement>('.tag-list')!;
    const header = list.querySelector('th')!;
    expect(rows().length).toBe(100);
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    expect(list.clientHeight).toBeLessThanOrEqual(rows()[0].clientHeight * 11 + header.clientHeight);
    expect(getComputedStyle(header).position).toBe('sticky');
    expect(list.querySelector('.add-tag, input, button[type=submit]')).toBeNull();
    const top = header.getBoundingClientRect().top;
    list.scrollTop = list.scrollHeight;
    expect(list.scrollTop).toBeGreaterThan(0);
    expect(Math.abs(header.getBoundingClientRect().top - top)).toBeLessThan(2);
    const search = root.querySelector<HTMLInputElement>('input[type=search]')!;
    for (const query of ['MOTOR-99', 'mw99:int']) {
      search.value = query;
      search.dispatchEvent(new Event('input'));
      await fixture.whenStable();
      expect(rows().length).toBe(1);
      expect(rows()[0].textContent).toContain('motor-99');
      expect(list.scrollTop).toBe(0);
      expect(list.clientHeight).toBeLessThan(rows()[0].clientHeight * 2 + header.clientHeight);
    }
    await click('.tag-table .secondary');
    await change('tagName', 'last');
    await click('.tag-dialog button[type=submit]');
    expect(page.editor.payload()?.tags).toEqual([...tags.slice(0, 99), { ...tags[99], name: 'last' }]);
    await click('.add-tag');
    await change('tagName', 'new-tag');
    await click('.tag-dialog button[type=submit]');
    expect(rows().length).toBe(101);
    expect(list.scrollTop).toBeGreaterThan(0);
    expect(rows()[100].getBoundingClientRect().bottom).toBeLessThanOrEqual(list.getBoundingClientRect().bottom + 1);
    expect(document.body.classList.contains('p-overflow-hidden')).toBeFalse();
  });

  it('preserves opaque addresses and their Java types when renaming', async () => {
    const { page, root, fixture, change, click } = await setup(true);
    const tag = { name: 'id', address: '%DB1.DBX0:STRING(20)', javaDataType: 'String' };
    page.edit({ ...input, tags: [tag] });
    fixture.detectChanges();
    await click('.tag-table .secondary');
    expect(root.querySelector('.tag-dialog select, .tag-dialog p-select')).toBeNull();
    await change('tagName', 'serial');
    await click('.tag-dialog button[type=submit]');
    expect(page.editor.payload()?.tags).toEqual([{ ...tag, name: 'serial' }]);
  });

  it('validates parameters added from the dropdown and preserves extensions', async () => {
    const { page, root, change, fixture } = await setup(true);
    const select = root.querySelector<HTMLOptionElement>('option[value="pdu-size"]')!.parentElement as HTMLSelectElement;
    select.value = 'pdu-size';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(page.editor.payload()).toBeNull();
    await change('pdu-size', '65536');
    expect(page.editor.payload()).toBeNull();
    await change('pdu-size', '480');
    expect(page.editor.preview).toBe(input.connectionString + '&pdu-size=480');
    page.removeParameter('pdu-size');
    expect(page.editor.preview).toBe(input.connectionString);
  });

  it('blocks incompatible selections without changing the address automatically', async () => {
    const { page, root, api, change, click } = await setup(true);
    await click('.tag-table .secondary');
    await change('type', 'LREAL');
    await click('.tag-dialog button[type=submit]');
    await change('controller', 'S7_300');
    expect(root.textContent).toContain('connections.invalid.type');
    expect(root.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBeTrue();
    await page.save();
    expect(api.update).not.toHaveBeenCalled();
    await change('controller', 'S7_1500');
    expect(root.textContent).toContain('%DB90.DBX0:LREAL');
  });
});
