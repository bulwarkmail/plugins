// The offer for large attachments: upload them to Nextcloud and put Download
// buttons in the message instead. It only asks; lib/offload.js uploads once
// it is closed, so the user can go on writing. It comes back with the
// `problem` when that failed.

import { createElement as h, useState } from 'react';
import { Alert, DialogButtons, Heading, Row, Stack, Text } from '@plugin-host/ui';
import { NcError, errorText } from '../lib/errors.js';
import { formatSize } from '../lib/format.js';
import { ShareOptions, defaultShareOptions, passwordMissing } from './share-options.js';

/** `limit`: null when the files could be attached, else the mail server's limit in bytes (0 when unknown). */
export function OffloadDialog({ api, client, onResult, files, limit, problem, share: chosen }) {
  const t = api.i18n.t;
  const locale = api.i18n.getLocale();
  const [share, setShare] = useState(() => (chosen ? { ...chosen, passwordChosen: true } : defaultShareOptions(api.plugin.settings)));
  const attachable = limit === null || limit === undefined;
  const buttons = [
    attachable
      ? { id: 'attach', label: t('offload.attachNormally'), variant: 'secondary' }
      : { id: 'cancel', label: t('common.cancel'), variant: 'secondary' },
    { id: 'upload', label: problem ? t('offload.resume') : t('offload.upload'), variant: 'primary', disabled: passwordMissing(share) },
  ];
  const click = (id) => {
    if (id === 'upload' && !passwordMissing(share)) onResult({ action: 'upload', share });
    else if (id === 'attach') onResult({ action: 'attach' });
    else if (id === 'cancel') onResult(null);
  };
  return h(Stack, { gap: 4 },
    h(Stack, { gap: 1 }, ...files.map((file, i) => h(Row, { key: i, gap: 3, justify: 'between', wrap: false },
      h(Text, { truncate: true }, file.name),
      h(Text, { tone: 'muted' }, formatSize(file.size, locale))))),
    problem
      ? h(Alert, { tone: 'danger', icon: 'alert-triangle' }, errorText(t, new NcError(problem.code, problem)))
      : h(Text, null, limit ? t('offload.askTooLarge', { limit: formatSize(limit, locale) }) : t('offload.ask')),
    h(Stack, { gap: 3 }, h(Heading, { level: 4 }, t('share.options')), h(ShareOptions, { api, client, value: share, onChange: setShare })),
    h(DialogButtons, { buttons, onClick: click }),
  );
}
