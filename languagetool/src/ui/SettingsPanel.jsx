// The plugin's section in Settings: where text goes, language, native
// language, picky mode, the send warning, the personal dictionary and the
// rules the user turned off. Whether proofreading runs at all is the
// webmail's own setting (Settings > Composing), not this plugin's.
//
// Nothing is drawn until the stored choices are read (a few milliseconds);
// the host keeps the section's height meanwhile (placeholderHeight, then
// the height it remembers). Changes from the background (a word added from
// a suggestion) and from the administrator arrive through the change events.

import { useCallback, useEffect, useState } from 'react';
import { Link, List, ListRow, RowAction, Section, SectionHeader, Select, SettingRow, Stack, Switch, TagInput, Text } from '@plugin-host/ui';
import { effectiveLevel, endpointFor, readAdmin } from '../lib/config.js';
import { PICKER_LANGUAGES, VARIANT_DEFAULTS, VARIANTS, baseOf, normalizeTag, pickerCode } from '../lib/languages.js';
import { KEYS, enableRule, loadAll, savePrefs, setDictionary } from '../lib/prefs.js';
import { MAX_WORD_LENGTH, cleanWord } from '../lib/words.js';

const host = () => require('@plugin-host');
const useApi = (props) => props?.api ?? host();

/** A language's name in the user's language, or its code. */
export function languageName(code, locale) {
  try {
    return new Intl.DisplayNames([locale || 'en'], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
}

/** The variant shown for a language: the user's, else the admin's, else the default. */
export function variantFor(base, prefs, admin) {
  const own = admin.userMayChange ? prefs.variants.find((v) => baseOf(v) === base) : undefined;
  return own ?? admin.variants.find((v) => baseOf(v) === base) ?? VARIANT_DEFAULTS[base];
}

const VARIANT_LANGUAGES = ['en', 'de', 'pt'];

export function SettingsPanel(props) {
  const api = useApi(props);
  const t = api.i18n.t;
  const locale = api.i18n.locale;
  const [state, setState] = useState(null);

  const reload = useCallback(async (config) => {
    const [raw, stored] = await Promise.all([
      config ?? Promise.resolve().then(() => api.config.get()).catch(() => ({})),
      loadAll(api),
    ]);
    setState({ admin: readAdmin(raw ?? {}), ...stored });
  }, [api]);

  useEffect(() => {
    void reload();
    const offStorage = api.storage.onChange?.(({ key }) => {
      if (key === KEYS.prefs || key === KEYS.dictionary) void reload();
    });
    const offConfig = api.config.onChange?.((config) => { void reload(config); });
    return () => { offStorage?.(); offConfig?.(); };
  }, [api, reload]);

  if (!state) return null;

  const { admin, prefs, dictionary } = state;
  const locked = !admin.userMayChange;
  const endpoint = endpointFor(admin, { noThirdPartyTraffic: api.host?.features?.noThirdPartyTraffic === true });
  // The writes reach this section again through storage.onChange.
  const save = (patch) => { void savePrefs(api, patch); };

  const status = endpoint.off === 'third_party'
    ? t('settings.status_third_party')
    : endpoint.off
      ? t('settings.status_not_set_up')
      : endpoint.isPublic
        ? t('settings.status_public', { host: endpoint.host })
        : t('settings.status_server', { host: endpoint.host });

  // Language: the user's choice, or the admin's when locked.
  const language = locked
    ? (admin.language === 'auto' ? 'follow' : admin.language)
    : prefs.language;
  const byName = (codes) => codes.map((code) => ({ value: code, label: languageName(code, locale) }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
  const languageOptions = [{ value: 'follow', label: t('settings.language_follow') }, ...byName(PICKER_LANGUAGES)];
  if (!languageOptions.some((o) => o.value === language)) languageOptions.push({ value: language, label: languageName(language, locale) });
  const following = language === 'follow';
  const languageBase = following ? null : baseOf(normalizeTag(language));
  const variantRows = following ? VARIANT_LANGUAGES : VARIANT_LANGUAGES.filter((b) => b === languageBase);

  const setVariant = (base, value) => {
    const current = VARIANT_LANGUAGES.map((b) => variantFor(b, prefs, admin)).filter((v) => baseOf(v) !== base);
    save({ variants: [...current, value] });
  };
  const variantRow = (base) => (
    <SettingRow key={base} label={t('settings.variant', { language: languageName(base, locale) })} htmlFor={`lt-variant-${base}`}>
      <Select
        id={`lt-variant-${base}`}
        aria-label={t('settings.variant', { language: languageName(base, locale) })}
        value={variantFor(base, prefs, admin)}
        disabled={locked}
        options={VARIANTS[base].map((code) => ({ value: code, label: languageName(code, locale) }))}
        onChange={(value) => setVariant(base, value)}
      />
    </SettingRow>
  );

  const picky = effectiveLevel(admin, prefs) === 'picky';
  const orgRules = admin.disabledRules.length + admin.disabledCategories.length;

  return (
    <Stack gap={6}>
      <Stack gap={1}>
        <Text>
          <span data-testid="lt-status">{status}</span>
          {endpoint.isPublic && <> {t('settings.public_credit')} <Link href="https://languagetool.org">languagetool.org</Link></>}
        </Text>
        {/* What is sent and when is the plugin's description, right above. */}
        <Text tone="muted" size="sm">{t('settings.switch_hint')}</Text>
        {locked && <Text tone="muted" size="sm">{t('settings.locked')}</Text>}
      </Stack>

      <Stack gap={0}>
        <SettingRow label={t('settings.language')} description={t('settings.language_hint')} htmlFor="lt-language">
          <Select
            id="lt-language"
            aria-label={t('settings.language')}
            value={language}
            disabled={locked}
            options={languageOptions}
            onChange={(value) => save({ language: value })}
          />
        </SettingRow>
        {!following && variantRows.map(variantRow)}
        <SettingRow label={t('settings.mother_tongue')} description={t('settings.mother_tongue_hint')} htmlFor="lt-mother-tongue">
          <Select
            id="lt-mother-tongue"
            aria-label={t('settings.mother_tongue')}
            value={pickerCode(prefs.motherTongue)}
            options={[{ value: '', label: t('settings.mother_tongue_none') }, ...byName(PICKER_LANGUAGES)]}
            onChange={(value) => save({ motherTongue: value })}
          />
        </SettingRow>
        <SettingRow label={t('settings.picky')} description={t('settings.picky_hint')} htmlFor="lt-picky">
          <Switch id="lt-picky" label={t('settings.picky')} checked={picky} disabled={locked} onChange={(on) => save({ picky: on })} />
        </SettingRow>
        <SettingRow label={t('settings.warn')} description={t('settings.warn_hint')} htmlFor="lt-warn">
          <Switch id="lt-warn" label={t('settings.warn')} checked={prefs.warnBeforeSend} onChange={(on) => save({ warnBeforeSend: on })} />
        </SettingRow>
      </Stack>

      {/* Following the writing language, each of these languages keeps its own spelling: rarely changed, so folded. */}
      {following && (
        <SectionHeader
          title={t('settings.variants')}
          detail={variantRows.map((b) => languageName(variantFor(b, prefs, admin), locale)).join(', ')}
          foldable
          defaultOpen={false}
        >
          <Stack gap={0}>{variantRows.map(variantRow)}</Stack>
        </SectionHeader>
      )}

      <Section title={t('settings.dictionary')} description={t('settings.dictionary_hint')}>
        <Stack gap={2}>
          <TagInput
            value={dictionary}
            label={t('settings.dictionary')}
            placeholder={t('settings.dictionary_placeholder')}
            normalize={(value) => value.replace(/[\r\n\t]+/g, ' ').trim()}
            validate={(value) => (cleanWord(value) ? null : t('settings.dictionary_too_long', { max: MAX_WORD_LENGTH }))}
            onChange={(next) => void setDictionary(api, next)}
          />
          {admin.words.length > 0 && <Text tone="muted" size="sm">{t('settings.dictionary_org', { count: admin.words.length })}</Text>}
        </Stack>
      </Section>

      <Section title={t('settings.rules')} description={t('settings.rules_hint')}>
        <Stack gap={2}>
          {locked && prefs.disabledRules.length > 0 && <Text tone="muted" size="sm">{t('settings.rules_locked')}</Text>}
          {prefs.disabledRules.length ? (
            <List label={t('settings.rules')}>
              {prefs.disabledRules.map((r) => (
                <ListRow
                  key={r.id}
                  title={r.label || r.id}
                  subtitle={r.label ? r.id : undefined}
                  actions={locked ? undefined : (
                    <RowAction icon="x" label={t('settings.rule_remove', { rule: r.label || r.id })} onClick={() => void enableRule(api, r.id)} />
                  )}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted" size="sm">{t('settings.rules_empty')}</Text>
          )}
          {orgRules > 0 && <Text tone="muted" size="sm">{t('settings.rules_admin', { count: orgRules })}</Text>}
        </Stack>
      </Section>
    </Stack>
  );
}
