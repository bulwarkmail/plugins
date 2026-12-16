// What the model did inside an answer: its lookups (folded under one line)
// and its actions (a row each, waiting for the user's OK or done). Drawn
// with the kit: no boxes, the fold is a SectionHeader.

import { useState } from 'react';
import { Badge, Button, Icon, LinkButton, Row, SectionHeader, Spinner, Stack, Text } from '@plugin-host/ui';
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
    <div data-action={step.name} data-action-state={state} style={{ minWidth: 0 }}>
      <Stack gap={2}>
        <Row gap={2} wrap={false} align="start">
          <Icon name={TOOL_ACTION_ICONS[step.name] ?? areaAction(step.name)?.icon ?? 'bolt'} size="sm" />
          {/* Long addresses and links wrap at any width; the panel scrolls, the row doesn't. */}
          <div id={summaryId} data-action-summary style={{ minWidth: 0, flex: '1 1 auto' }}>
            <Text size="sm" preLine>{action.summary}</Text>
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
            <Icon name="check" size="sm" />
            <Text size="xs" tone="success">{t('action.done')}</Text>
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

/**
 * The lookups of one answer, folded under one line, whatever their number:
 * while the answer is being worked on, the count and the lookup under way;
 * afterwards "Looked up" and the kinds (Mail, Calendar, Message). Unfolded:
 * each lookup with the card of what it found, or from GROUP_FROM lookups on,
 * a group per kind with a line per distinct lookup, which opens to its cards.
 */
export function StepsGroup({ api, mode, replying, steps, running, onSend, onInsert }) {
  const t = api.i18n.t;
  const [open, setOpen] = useState(false);
  const groups = groupSteps(t, steps);
  // The lookup under way, else the one that came last: the line doesn't change between two rounds.
  const current = [...steps].reverse().find((s) => s.status === 'running') ?? steps[steps.length - 1];
  const chips = groups.slice(0, MAX_CHIPS);
  const title = (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
      {running && <Spinner size="sm" />}
      <span data-steps-title>{running ? t('panel.steps.step', { n: steps.length }) : t('panel.steps.title')}</span>
    </span>
  );
  const detail = running
    ? <span data-steps-current>{current ? stepLabel(t, current) : ''}</span>
    : (
      <span data-steps-chips style={{ display: 'inline-flex', gap: 8, whiteSpace: 'nowrap' }}>
        {chips.map((g) => (
          <span key={g.label}><Badge tone={worst(g.steps) === 'failed' ? 'danger' : 'neutral'}>{g.label}{g.steps.length > 1 ? ` ×${g.steps.length}` : ''}</Badge></span>
        ))}
        {groups.length > chips.length && <span><Badge tone="neutral">+{groups.length - chips.length}</Badge></span>}
      </span>
    );
  return (
    <div data-steps={steps.length} data-steps-open={open || undefined} data-steps-live={running || undefined} style={{ minWidth: 0 }}>
      <SectionHeader title={title} detail={detail} foldable open={open} onOpenChange={setOpen}>
        <Stack gap={2}>
          {steps.length < GROUP_FROM
            ? steps.map((step) => <StepRow key={step.id} api={api} mode={mode} replying={replying} step={step} onSend={onSend} onInsert={onInsert} />)
            : groups.map((group) => <StepKind key={group.label} api={api} mode={mode} replying={replying} group={group} onSend={onSend} onInsert={onInsert} />)}
        </Stack>
      </SectionHeader>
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
        : step.result && !step.widget && <Text size="xs" tone="muted" preLine>{step.result.slice(0, 1200)}</Text>}
    </>
  );
}

/** One lookup the model made, with a card of what it found. */
function StepRow({ api, mode, replying, step, onSend, onInsert }) {
  const t = api.i18n.t;
  const icon = step.status === 'running' ? 'loader-2' : step.status === 'failed' ? 'alert-circle' : iconOf(step);
  return (
    <div data-step={step.name} data-step-status={step.status}>
    <Stack gap={1}>
      <Row gap={1} wrap={false} align="start">
        <Icon name={icon} size="sm" />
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
    <div data-step-group={group.label} data-step-group-count={group.steps.length} style={{ minWidth: 0 }}>
      <Stack gap={1}>
        <Row gap={1} wrap={false} align="center">
          <Icon name={status === 'failed' ? 'alert-circle' : group.icon} size="sm" />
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
      {details ? (
        <LinkButton icon={open ? 'chevron-down' : 'chevron-right'} aria-expanded={open} title={line.text} onClick={() => setOpen((v) => !v)}>{text}</LinkButton>
      ) : (
        <Text size="xs" tone={status === 'failed' ? 'danger' : 'muted'}>{text}</Text>
      )}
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
