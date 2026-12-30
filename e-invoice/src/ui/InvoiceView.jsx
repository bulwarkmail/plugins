import { useEffect, useMemo, useState } from 'react';
import {
  Badge, DetailHeading, DetailList, DetailRow, DialogButtons, LinkButton, Row, Stack, Table, Text,
} from '@plugin-host/ui';
import { getApi, i18n } from './host.js';
import { present, formatName } from '../lib/present.js';
import { checkInvoice } from '../lib/check.js';
import { printHtml } from '../lib/print.js';
import { currentAddress, forwardToAccounting, forwardedInfo } from '../lib/forward.js';

function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function Party({ title, party, narrow }) {
  if (!party) return null;
  return (
    <Stack gap={2}>
      <Stack gap={1}>
        <DetailHeading>{title}</DetailHeading>
        <Text weight="medium">{party.name}</Text>
        {party.lines.map((line, i) => <Text key={i} tone="muted">{line}</Text>)}
      </Stack>
      {narrow ? party.details.map((d) => (
        <Row key={d.label} gap={1} align="baseline" justify="between">
          <Text tone="muted" size="xs" className="min-w-0">{d.label}</Text>
          <Text className="min-w-0">{d.value}</Text>
        </Row>
      )) : party.details.length > 0 && (
        <DetailList>
          {party.details.map((d) => <DetailRow key={d.label} label={d.label}>{d.value}</DetailRow>)}
        </DetailList>
      )}
    </Stack>
  );
}

/** A message from the checks, in the user's language. */
function checkText(t, c, fmt) {
  const vars = { ...c.vars };
  if (Array.isArray(vars.fields)) vars.fields = vars.fields.map((f) => t(`field.${f}`)).join(', ');
  if (typeof vars.expected === 'number') vars.expected = fmt(vars.expected, vars.currency);
  if (typeof vars.actual === 'number') vars.actual = fmt(vars.actual, vars.currency);
  return t(`check.${c.id}`, vars);
}

/**
 * The readable invoice, in the plugin's dialog. `email` is { id, accountId,
 * subject }; `invoice` and `source` come from detect.findInvoice.
 */
export function InvoiceView({ invoice, source, email, onResult }) {
  const api = getApi();
  const { t, has, locale } = i18n();
  const p = useMemo(() => present(invoice, { t, has, locale, source }), [invoice, source, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const checks = useMemo(() => checkInvoice(invoice), [invoice]);
  const phone = useMemo(() => window.matchMedia?.('(max-width: 639px)'), []);
  const [narrow, setNarrow] = useState(phone?.matches);
  useEffect(() => {
    const resize = () => setNarrow(phone.matches);
    phone?.addEventListener('change', resize);
    return () => phone?.removeEventListener('change', resize);
  }, [phone]);
  const Parties = narrow ? Stack : Row;
  const emptyColumn = narrow ? null : <div />;
  const [forwarded, setForwarded] = useState(null);
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState('');

  useEffect(() => {
    if (!email) return;
    void forwardedInfo(api.storage, email).then(setForwarded);
    void currentAddress(api).then(setAddress, () => setAddress(''));
  }, [email?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const forward = async () => {
    setBusy(true);
    try {
      const outcome = await forwardToAccounting(api, { email, invoice, source });
      if (outcome === 'sent') setForwarded(await forwardedInfo(api.storage, email));
      setAddress(await currentAddress(api).catch(() => ''));
    } finally {
      setBusy(false);
    }
  };

  const print = () => {
    void Promise.resolve(api.ui.print({
      title: `${p.title} ${p.number}`.trim(),
      html: printHtml(p, t, { generatedFrom: t('print.footer', { format: formatName(invoice, source), file: source?.embeddedName || source?.name || '' }) }),
    })).catch((err) => { api.log.warn('e-invoice: print failed', err); api.toast.error(t('print.failed')); });
  };

  const download = (a) => {
    void Promise.resolve(api.ui.downloadFile({ content: fromBase64(a.base64), filename: a.name, contentType: a.mimeType || 'application/octet-stream' }))
      .catch((err) => { api.log.warn('e-invoice: download failed', err); api.toast.error(t('attachment.download_failed')); });
  };

  const columns = [
    { key: 'position', label: t('col.pos'), hideNarrow: true, width: '3rem' },
    { key: 'item', label: t('col.item') },
    { key: 'quantity', label: t('col.quantity'), align: 'end', hideNarrow: true },
    { key: 'unitPrice', label: t('col.unit_price'), align: 'end', hideNarrow: true },
    { key: 'vat', label: t('col.vat'), align: 'end', hideNarrow: true },
    { key: 'net', label: t('col.net'), align: 'end' },
  ];
  const rows = p.lines.map((l) => ({
    key: l.key,
    position: l.position,
    item: (
      <Stack gap={0}>
        <Text>{l.name}</Text>
        {l.details.map((d, i) => <Text key={i} size="xs" tone="muted" preLine>{d}</Text>)}
      </Stack>
    ),
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    vat: l.vat,
    net: l.net,
  }));

  const warnings = checks.filter((c) => c.level === 'warning');
  const infos = checks.filter((c) => c.level === 'info');
  const ok = checks.some((c) => c.level === 'ok');
  const fmtMoney = (n, cur) => {
    try { return new Intl.NumberFormat(locale, cur ? { style: 'currency', currency: cur } : {}).format(n); } catch { return String(n); }
  };

  // The dialog's own close button closes it.
  const buttons = [
    { id: 'print', label: t('dialog.print'), variant: 'secondary' },
    ...(email ? [{ id: 'forward', label: forwarded ? t('dialog.forward_again') : t('dialog.forward'), variant: forwarded ? 'secondary' : 'primary', disabled: busy }] : []),
  ];
  const onButton = (id) => {
    if (id === 'print') print();
    else if (id === 'forward') void forward();
  };

  return (
    <Stack gap={4}>
      <Row gap={2} align="baseline">
        <Text size="base" weight="semibold">{p.title} {p.number}</Text>
        {invoice.isCreditNote && <Badge tone="info">{t('badge.credit_note')}</Badge>}
      </Row>

      {(warnings.length > 0 || infos.length > 0 || ok || forwarded) && (
        <Stack gap={1}>
          {warnings.map((c, i) => <Text key={`w${i}`} tone="warning">{checkText(t, c, fmtMoney)}</Text>)}
          {infos.map((c, i) => <Text key={`i${i}`}>{checkText(t, c, fmtMoney)}</Text>)}
          {forwarded && <Text tone="muted">{t('forward.already', { address: forwarded.to, date: api.i18n.formatDate(new Date(forwarded.at), { dateStyle: 'medium', timeStyle: 'short' }) })}</Text>}
          {ok && warnings.length === 0 && <Text tone="muted" size="xs">{t('check.sums_ok')} {t('check.not_validation')}</Text>}
        </Stack>
      )}

      <Parties fill gap={6} align="start">
        <Party narrow={narrow} title={t('section.seller')} party={p.seller} />
        <Party narrow={narrow} title={t('section.buyer')} party={p.buyer} />
      </Parties>
      {(p.payee || p.shipTo) && (
        <Parties fill gap={6} align="start">
          {p.payee ? <Party narrow={narrow} title={t('section.payee')} party={p.payee} /> : emptyColumn}
          {p.shipTo ? <Party narrow={narrow} title={t('section.ship_to')} party={p.shipTo} /> : emptyColumn}
        </Parties>
      )}

      <Stack gap={1}>
        <DetailHeading>{t('section.details')}</DetailHeading>
        <DetailList>
          {p.facts.map((f) => <DetailRow key={f.label} label={f.label}>{f.value}</DetailRow>)}
        </DetailList>
      </Stack>

      <Stack gap={1}>
        <DetailHeading>{t('section.items')}</DetailHeading>
        {p.noLines && <Text tone="muted" size="xs">{t('items.none')}</Text>}
        <Table label={t('section.items')} columns={columns} rows={rows} summary={p.summary} />
      </Stack>

      {p.vatRows.length > 1 || p.vatRows.some((v) => v.reason) ? (
        <Stack gap={1}>
          <DetailHeading>{t('section.vat')}</DetailHeading>
          <Table
            label={t('section.vat')}
            columns={[
              { key: 'category', label: t('col.category') },
              { key: 'rate', label: t('col.rate'), align: 'end' },
              { key: 'basis', label: t('col.basis'), align: 'end' },
              { key: 'amount', label: t('col.vat_amount'), align: 'end' },
            ]}
            rows={p.vatRows.map((v) => ({ ...v, category: v.reason ? <div><span>{v.category}</span><Text size="xs" tone="muted">{v.reason}</Text></div> : v.category }))}
          />
        </Stack>
      ) : null}

      {p.payment.length > 0 && (
        <Stack gap={1}>
          <DetailHeading>{t('section.payment')}</DetailHeading>
          <DetailList>
            {p.payment.map((d, i) => (
              <DetailRow key={`${d.label}${i}`} label={d.label} mono={d.label === t('pay.iban') || d.label === t('pay.bic')}>
                <Text preLine>{d.value}</Text>
              </DetailRow>
            ))}
          </DetailList>
        </Stack>
      )}

      {p.notes.length > 0 && (
        <Stack gap={1}>
          <DetailHeading>{t('section.notes')}</DetailHeading>
          {p.notes.map((n, i) => <Text key={i} preLine>{n}</Text>)}
        </Stack>
      )}

      {p.attachments.length > 0 && (
        <Stack gap={1}>
          <DetailHeading>{t('section.attachments')}</DetailHeading>
          {p.attachments.map((a) => (
            <Row key={a.key} gap={2} justify="between">
              <Stack gap={0}>
                <Text truncate>{a.name}</Text>
                {a.description ? <Text size="xs" tone="muted">{a.description}</Text> : null}
              </Stack>
              {a.base64 ? <LinkButton icon="download" onClick={() => download(a)}>{t('attachment.download')}</LinkButton> : <Text tone="muted" size="xs">{a.uri}</Text>}
            </Row>
          ))}
        </Stack>
      )}

      {email && address && <Text tone="muted" size="xs">{t('forward.goes_to', { address })}</Text>}
      <DialogButtons buttons={buttons} onClick={onButton} />
    </Stack>
  );
}
