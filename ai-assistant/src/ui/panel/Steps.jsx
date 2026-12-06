// What the model did inside an answer: its lookups (folded into one box)
// and its actions (a card each, waiting for the user's OK or done).

import { useState } from 'react';
import { Badge, Button, Icon, LinkButton, Row, Spinner, Stack, Text } from '@plugin-host/ui';
import { Widget } from '../Widgets.jsx';
import { areaAction, areaTool } from '../../lib/areas/index.js';

/** One lookup the model made. */
const STEP_ICONS = { check_calendar: 'calendar', find_contact: 'address-book', search_mail: 'search', read_message: 'mail-opened', read_original_message: 'mail', find_setting: 'settings', read_my_settings: 'adjustments' };

function stepLabel(t, step) {
  const args = step.args ?? {};
  switch (step.name) {
    case 'check_calendar': return t('panel.step.check_calendar', { from: args.from ?? '', to: args.to ?? args.from ?? '' });
    case 'find_contact': return t('panel.step.find_contact', { query: args.query ?? '' });
    case 'read_original_message': return t('panel.step.read_original_message');
    case 'search_mail': return t('panel.step.search_mail', { query: [args.text, args.from, args.subject, args.after, args.before].filter(Boolean).join(' ') });
    case 'read_message': return t('panel.step.read_message');
    case 'find_setting': return t('panel.step.find_setting', { query: args.query ?? '' });
    case 'read_my_settings': return t('panel.step.read_my_settings');
    // A lookup of a 2.2 area says itself what it did; one without words never shows its code name.
    default: return areaTool(step.name)?.label?.(t, args) ?? t('panel.step.generic');
  }
}

/** Why a step failed, for the user: a reason of actions.js, or an area's own locale key (one with a dot, such as do.refuse.trash). */
const reasonText = (t, reason) => t(reason && reason.includes('.') ? reason : `action.reason.${reason ?? 'other'}`);

const TOOL_ACTION_ICONS = {
  archive_message: 'archive', move_message: 'folder-symlink', mark_message: 'mail-check', create_event: 'calendar-plus',
  create_task: 'checkbox', create_contact: 'user-plus', draft_reply: 'arrow-back-up', draft_email: 'mail-forward',
};

/**
 * Something the assistant does for the user, as a card in the chat: what it
 * is, and its state. Waiting for the user's OK it offers Do it and Skip;
 * done, Undo where the action can be taken back.
 */
export function ActionCard({ api, step, onAnswer, onUndo }) {
  const t = api.i18n.t;
  const action = step.action ?? { summary: step.result, state: 'failed' };
  const state = step.status === 'failed' && action.state !== 'skipped' ? 'failed' : action.state;
  const [busy, setBusy] = useState(false);
  const summaryId = `action-summary-${step.id}`;
  return (
    <div data-action={step.name} data-action-state={state} style={{ border: '1px solid var(--color-border)', borderRadius: 8, padding: '8px 10px', minWidth: 0 }}>
      <Stack gap={2}>
        <Row gap={2} wrap={false} align="start">
          <Icon name={TOOL_ACTION_ICONS[step.name] ?? areaAction(step.name)?.icon ?? 'bolt'} size="sm" className="text-primary" />
          {/* Long addresses and links wrap at any width; a long text scrolls (keyboard too) instead of growing the card. */}
          <div id={summaryId} tabIndex={0} data-action-summary style={{ minWidth: 0, flex: '1 1 auto', overflowWrap: 'anywhere', wordBreak: 'break-word', maxHeight: '16rem', overflowY: 'auto' }}>
            <Text size="sm" className="whitespace-pre-wrap">{action.summary}</Text>
          </div>
        </Row>
        {/* A screen reader hears that an action waits for the OK, and what it is. */}
        <div role="status" aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>
          {state === 'waiting' ? `${t('action.waiting')}: ${action.summary}` : ''}
        </div>
        {state === 'waiting' && (
          <Row gap={1} justify="end">
            <Text size="xs" tone="muted">{t('action.waiting')}</Text>
            <span style={{ flex: 1 }} />
            <Button variant="ghost" size="sm" aria-describedby={summaryId} onClick={() => onAnswer(false)}>{t('action.skip')}</Button>
            <Button size="sm" aria-describedby={summaryId} onClick={() => onAnswer(true)}>{t('action.approve')}</Button>
          </Row>
        )}
        {state === 'running' && <Spinner size="sm" />}
        {state === 'done' && (
          <Row gap={1} wrap={false}>
            <Icon name="check" size="sm" className="text-success" />
            <Text size="xs" tone="muted">{t('action.done')}</Text>
            {action.undo && (
              <>
                <span style={{ flex: 1 }} />
                <LinkButton icon="arrow-back-up" disabled={busy} onClick={async () => { setBusy(true); await onUndo(); setBusy(false); }}>{t('action.undo')}</LinkButton>
              </>
            )}
          </Row>
        )}
        {state === 'skipped' && <Text size="xs" tone="muted">{t('action.skipped')}</Text>}
        {state === 'undone' && <Text size="xs" tone="muted">{t('action.undone')}</Text>}
        {/* The model's error text stays for the model; the user reads why in their language. */}
        {state === 'failed' && <Text size="xs" tone="danger">{reasonText(t, step.reason)}</Text>}
      </Stack>
    </div>
  );
}

/** From this many lookups on, the opened box groups them by what was looked up. */
export const GROUP_FROM = 5;
/** Lines of one group before "n more". */
export const GROUP_LINES = 5;
/** Chips in the folded box before "+n". */
const MAX_CHIPS = 3;

const kindOf = (t, step) => (step.name in STEP_ICONS ? t(`panel.steps.kind.${step.name}`) : areaTool(step.name)?.kind ? t(areaTool(step.name).kind) : t('panel.steps.kind.other'));
const iconOf = (step) => STEP_ICONS[step.name] ?? areaTool(step.name)?.icon ?? 'mail';
/** The state of several steps as one: failed before running before stopped before done. */
const worst = (steps) => ['failed', 'running', 'stopped'].find((status) => steps.some((s) => s.status === status)) ?? 'done';

/**
 * The lookups of one answer by what was looked up (Mail, Calendar, ...),
 * in the order each kind came first: [{ label, icon, steps, lines }], where
 * `lines` are the group's distinct step texts, each with the steps behind it.
 */
export function groupSteps(t, steps) {
  const groups = [];
  for (const step of steps) {
    const label = kindOf(t, step);
    let group = groups.find((g) => g.label === label);
    if (!group) groups.push(group = { label, icon: iconOf(step), steps: [], lines: [] });
    group.steps.push(step);
    const text = stepLabel(t, step);
    const line = group.lines.find((l) => l.text === text);
    if (line) line.steps.push(step);
    else group.lines.push({ text, steps: [step] });
  }
  return groups;
}

const ONE_LINE = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

/**
 * The lookups of one answer, in a box of their own. It is one line, whatever
 * the number of lookups: while the answer is being worked on, the count and
 * the lookup under way; afterwards "Looked up" and a chip per kind (Mail,
 * Calendar, Message). Clicking the box opens the details: each lookup with
 * the card of what it found, or from GROUP_FROM lookups on, a group per
 * kind with a line per distinct lookup, which opens to its cards.
 */
export function StepsGroup({ api, mode, replying, steps, running, onSend, onInsert }) {
  const t = api.i18n.t;
  const [open, setOpen] = useState(false);
  const failed = steps.some((s) => s.status === 'failed');
  const groups = groupSteps(t, steps);
  // The lookup under way, else the one that came last: the line doesn't change between two rounds.
  const current = [...steps].reverse().find((s) => s.status === 'running') ?? steps[steps.length - 1];
  const chips = groups.slice(0, MAX_CHIPS);
  return (
    <div data-steps={steps.length} data-steps-open={open || undefined} data-steps-live={running || undefined} style={{ border: '1px solid var(--color-border)', borderRadius: 8, minWidth: 0 }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={open ? t('panel.steps.hide') : t('panel.steps.show')}
        className="bk"
        style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', minHeight: 32, padding: '6px 8px', background: 'none', border: 0, font: 'inherit', color: 'inherit', textAlign: 'start', cursor: 'pointer', flexWrap: 'nowrap', overflow: 'hidden' }}
      >
        <span style={{ flex: 'none', display: 'inline-flex' }}>{running ? <Spinner size="sm" /> : <Icon name={failed ? 'alert-circle' : 'list-search'} size="sm" className="text-muted-foreground" />}</span>
        <span data-steps-title style={{ flex: 'none', whiteSpace: 'nowrap' }}><Text size="xs" tone="muted">{running ? t('panel.steps.step', { n: steps.length }) : t('panel.steps.title')}</Text></span>
        {running
          ? <span data-steps-current style={{ ...ONE_LINE, flex: '1 1 0' }}><Text size="xs" tone="muted" className="truncate">{current ? stepLabel(t, current) : ''}</Text></span>
          : (
            <span data-steps-chips style={{ flex: '1 1 0', minWidth: 0, display: 'flex', alignItems: 'center', gap: 4, overflow: 'hidden', whiteSpace: 'nowrap' }}>
              {chips.map((g) => {
                const status = worst(g.steps);
                return <span key={g.label} style={{ flex: 'none' }}><Badge tone={status === 'failed' ? 'danger' : 'neutral'}>{g.label}{g.steps.length > 1 ? ` ×${g.steps.length}` : ''}</Badge></span>;
              })}
              {groups.length > chips.length && <span style={{ flex: 'none' }}><Badge tone="neutral">+{groups.length - chips.length}</Badge></span>}
            </span>
          )}
        <span style={{ flex: 'none', marginInlineStart: 'auto', display: 'inline-flex' }}><Icon name={open ? 'chevron-up' : 'chevron-down'} size="sm" className="text-muted-foreground" /></span>
      </button>
      {open && (
        <div style={{ padding: '2px 8px 8px' }}>
          <Stack gap={2}>
            {steps.length < GROUP_FROM
              ? steps.map((step) => <StepRow key={step.id} api={api} mode={mode} replying={replying} step={step} onSend={onSend} onInsert={onInsert} />)
              : groups.map((group) => <StepKind key={group.label} api={api} mode={mode} replying={replying} group={group} onSend={onSend} onInsert={onInsert} />)}
          </Stack>
        </div>
      )}
    </div>
  );
}

/** What a step that did not finish says after its text. */
const stateNote = (t, status) => (status === 'failed' ? ` · ${t('panel.step.failed')}` : status === 'stopped' ? ` · ${t('panel.step.stopped')}` : '');

/** What one lookup found: its card, or its text; why it failed. */
function StepDetails({ api, mode, replying, step, onSend, onInsert }) {
  const t = api.i18n.t;
  return (
    <>
      {step.widget && <Widget api={api} mode={mode} replying={replying} widget={step.widget} onSend={onSend} onInsert={onInsert} />}
      {step.status === 'failed'
        ? <Text size="xs" tone="danger">{reasonText(t, step.reason)}</Text>
        : step.result && !step.widget && <Text size="xs" tone="muted" className="whitespace-pre-wrap">{step.result.slice(0, 1200)}</Text>}
    </>
  );
}

/** One lookup the model made, with a card of what it found. */
function StepRow({ api, mode, replying, step, onSend, onInsert }) {
  const t = api.i18n.t;
  const icon = step.status === 'running' ? 'loader-2' : step.status === 'failed' ? 'alert-circle' : iconOf(step);
  return (
    <div data-step={step.name} data-step-status={step.status} style={{ paddingTop: 6, borderTop: '1px solid var(--color-border)' }}>
    <Stack gap={1}>
      <Row gap={1} wrap={false} align="start">
        <Icon name={icon} size="sm" className="text-muted-foreground" />
        <Text size="xs" tone="muted">{stepLabel(t, step)}{stateNote(t, step.status)}</Text>
      </Row>
      <StepDetails api={api} mode={mode} replying={replying} step={step} onSend={onSend} onInsert={onInsert} />
    </Stack>
    </div>
  );
}

/** The lookups of one kind: its name and count, and a line per distinct lookup (the first GROUP_LINES, then "n more"). */
function StepKind({ api, mode, replying, group, onSend, onInsert }) {
  const t = api.i18n.t;
  const [all, setAll] = useState(false);
  const lines = all ? group.lines : group.lines.slice(0, GROUP_LINES);
  const status = worst(group.steps);
  return (
    <div data-step-group={group.label} data-step-group-count={group.steps.length} style={{ paddingTop: 6, borderTop: '1px solid var(--color-border)', minWidth: 0 }}>
      <Stack gap={1}>
        <Row gap={1} wrap={false} align="center">
          <Icon name={status === 'failed' ? 'alert-circle' : group.icon} size="sm" className="text-muted-foreground" />
          <Text size="xs">{group.label}{group.steps.length > 1 ? ` ×${group.steps.length}` : ''}</Text>
        </Row>
        {lines.map((line) => <StepLine key={line.text} api={api} mode={mode} replying={replying} line={line} onSend={onSend} onInsert={onInsert} />)}
        {group.lines.length > lines.length && (
          <Row><LinkButton data-steps-more onClick={() => setAll(true)}>{t('panel.steps.more', { count: group.lines.length - lines.length })}</LinkButton></Row>
        )}
      </Stack>
    </div>
  );
}

/** One line of a group: a lookup's text (with ×n when it ran several times); clicking it shows what it found. */
function StepLine({ api, mode, replying, line, onSend, onInsert }) {
  const t = api.i18n.t;
  const [open, setOpen] = useState(false);
  const status = worst(line.steps);
  const details = line.steps.some((s) => s.widget || s.result || s.status === 'failed');
  const text = `${line.text}${line.steps.length > 1 ? ` ×${line.steps.length}` : ''}${stateNote(t, status)}`;
  return (
    <div data-step={line.steps[0].name} data-step-status={status} data-step-count={line.steps.length} style={{ minWidth: 0 }}>
      <button
        type="button"
        disabled={!details}
        aria-expanded={details ? open : undefined}
        onClick={() => setOpen((v) => !v)}
        title={line.text}
        className="bk"
        style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%', minWidth: 0, padding: '1px 0', background: 'none', border: 0, font: 'inherit', color: 'inherit', textAlign: 'start', cursor: details ? 'pointer' : 'default' }}
      >
        <span style={{ flex: 'none', display: 'inline-flex' }}><Icon name={status === 'running' ? 'loader-2' : details ? (open ? 'chevron-down' : 'chevron-right') : 'point'} size="xs" className="text-muted-foreground" /></span>
        <span style={{ ...ONE_LINE, flex: '1 1 0' }}><Text size="xs" tone={status === 'failed' ? 'danger' : 'muted'} className="truncate">{text}</Text></span>
      </button>
      {open && (
        <div style={{ paddingInlineStart: 16, paddingTop: 4 }}>
          <Stack gap={2}>
            {line.steps.map((step) => <StepDetails key={step.id} api={api} mode={mode} replying={replying} step={step} onSend={onSend} onInsert={onInsert} />)}
          </Stack>
        </div>
      )}
    </div>
  );
}
