// Share links as the webmail's file links: a row per file with a Download
// button, in one block at the end of the message (api.composer.addFileLinks).

import { formatDay } from './format.js';
import { FILE_ICONS } from './pictures.js';

/** Nextcloud's address that downloads a share at once: a file as it is, a folder as a ZIP, after the password if it has one. */
export function downloadUrl(shareUrl) {
  return `${String(shareUrl).replace(/\/+$/, '')}/download`;
}

const BY_EXTENSION = {
  'application-pdf': 'pdf',
  'package-x-generic': 'zip rar 7z tar gz tgz bz2 xz zst deb rpm iso',
  'x-office-spreadsheet': 'xls xlsx xlsm ods csv numbers',
  'x-office-presentation': 'ppt pptx pptm pps ppsx odp key',
  'x-office-document': 'doc docx docm odt rtf pages',
  'text-calendar': 'ics',
  'text-vcard': 'vcf',
  'text-code': 'js ts jsx tsx json xml html css php py java c cpp h sh sql yml yaml go rs rb',
  application: 'exe msi apk dmg appimage',
  image: 'jpg jpeg png gif webp heic heif avif tif tiff bmp svg raw cr2 nef dng psd',
  video: 'mp4 m4v mov mkv avi webm wmv mpg mpeg mts',
  audio: 'mp3 m4a wav flac ogg opus aac',
  text: 'txt md log',
  font: 'ttf otf woff woff2',
};
const ICON_OF = Object.fromEntries(Object.entries(BY_EXTENSION).flatMap(([icon, list]) => list.split(' ').map((ext) => [ext, icon])));

/** The picture Nextcloud's file list has for it. The browser often knows no type for a picked file. */
export function fileIcon({ name = '', type = '', isFolder = false }) {
  if (isFolder) return FILE_ICONS.folder;
  const extension = /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '';
  const family = type.split('/')[0];
  return FILE_ICONS[ICON_OF[extension] ?? (['image', 'video', 'audio', 'text', 'font'].includes(family) ? family : 'file')];
}

/** A share as a file link, with expiry and (when wanted) the password in the sender's language. */
export function fileLink(t, link, locale) {
  const password = link.password && link.includePassword ? t('links.password', { password: link.password }) : '';
  return {
    name: link.name,
    url: downloadUrl(link.url),
    icon: fileIcon(link),
    ...(link.size ? { size: link.size } : {}),
    ...(link.expireDate ? { until: t('links.until', { date: formatDay(link.expireDate, locale).replace(/ /g, '\u00a0') }) } : {}),
    ...(password ? { note: password.charAt(0).toLocaleUpperCase(locale) + password.slice(1) } : {}),
  };
}
