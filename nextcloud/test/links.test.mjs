import { describe, expect, it } from 'vitest';
import { fileIcon, fileLink } from '../src/lib/links.js';
import { FILE_ICONS } from '../src/lib/pictures.js';
import { hooks } from '../src/index.js';
import manifest from '../manifest.json' with { type: 'json' };

const en = manifest.locales.en;
const t = (key, vars) => (en[key] ?? key).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));

const link = (over = {}) => ({ id: 'l1', name: 'Report 2026.pdf', size: 2048, url: 'https://c.example/s/abc', password: '', includePassword: false, expireDate: '', ...over });

describe('a share as a file link', () => {
  it('downloads at once, with size, expiry, and the password only when wanted', () => {
    expect(fileLink(t, link({ expireDate: '2026-11-01', password: 'pw1', includePassword: true }), 'en')).toEqual({
      name: 'Report 2026.pdf', url: 'https://c.example/s/abc/download', size: 2048, icon: FILE_ICONS['application-pdf'],
      until: 'available until November\u00a01,\u00a02026', note: 'Password: pw1',
    });
    expect(fileLink(t, link({ password: 'pw2' }), 'en')).not.toHaveProperty('note');
  });

  it('has only its icon for a folder that does not expire', () => {
    expect(fileLink(t, link({ name: 'Photos.2026', isFolder: true, size: 0, url: 'https://c.example/index.php/s/abc/' }), 'en'))
      .toEqual({ name: 'Photos.2026', url: 'https://c.example/index.php/s/abc/download', icon: FILE_ICONS.folder });
  });

  it("shows Nextcloud's icon by extension, then by type", () => {
    expect(fileIcon({ name: 'Plan.XLSX', type: 'application/octet-stream' })).toBe(FILE_ICONS['x-office-spreadsheet']);
    expect(fileIcon({ name: 'clip.mkv', type: '' })).toBe(FILE_ICONS.video);
    expect(fileIcon({ name: 'scan.xyz', type: 'image/x-xyz' })).toBe(FILE_ICONS.image);
    expect(fileIcon({ name: 'noextension' })).toBe(FILE_ICONS.file);
    expect(Object.values(FILE_ICONS).every((src) => src.startsWith('data:image/png;base64,'))).toBe(true);
  });
});

describe('the send', () => {
  it('is left alone: links are already in the body, nothing is added on send or kept for later', () => {
    expect(hooks.onTransformOutgoingEmail).toBeUndefined();
    expect(hooks.onComposerClose).toBeUndefined();
    expect(manifest.permissions).not.toContain('email:send');
  });
});
