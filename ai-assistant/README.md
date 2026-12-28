# AI Assistant

An assistant next to your mail. Ask it about the open message, let it
write or rewrite yours, look things up in your mail, calendar, contacts
and tasks, or do small jobs for you, like filing a message or adding an
event or a task. It works with an OpenAI-compatible service (OpenAI,
Ollama, LM Studio, vLLM, ...) or the Anthropic Messages API.

Nothing is sent to the AI service until you ask the assistant something.
Before the first request to a service you see which service it is, which
server the text goes to and which model answers, and have to confirm.

## Writing

Click **Assistant** in the composer's bottom bar or press **Alt+A**: the
assistant opens as a panel next to the message (Alt+A or the arrow at its
top folds it again, and it stays the way you left it; drag its edge to
make it wider). It shows what it works on:

- **Selected text**: highlight part of the message and the panel follows.
- **Your message**: nothing selected, the text you wrote so far (the
  signature and the quoted message of a reply are never sent or changed).
- **Empty message**: describe the email and the assistant writes it.

Quick actions sit above the chat: **Improve**, **Shorten**, **Formal**,
**Casual**, **Fix spelling** and **Translate** (32 languages, the last one
used is remembered). Or type what you want below: "add that I'm away next
week", "make the second paragraph friendlier", "is this too blunt?".

When the assistant proposes text, it comes in word by word as a marked
change: removed words struck out, new ones highlighted. **Replace** puts
it in place of the selection (or the message), **Insert below** adds it
after the selection, **Insert at cursor** puts it where you are. Each
change is one step in the composer's undo, so Ctrl+Z takes it back.
**Fix spelling** lists each correction to accept or keep one by one, or
all at once. A question gets a plain answer; the conversation continues
with everything said so far in mind, and stays until the composer closes.

**Right-click selected text** in the message for Improve writing, Fix
spelling, Shorten, Translate and Ask the assistant: the panel opens and
gets to work on that text.

## Reading

Click **Assistant** in the toolbar of an open message to open its panel
(or right-click selected text). It offers **Summarize**, **To-dos and
dates** (with due dates, as a copyable checklist), **Reply ideas** (three
short replies; **Reply** opens one in the composer) and **Translate**. Ask
anything about the message below: "what do they want from me?", "when is
the deadline?". **Draft a reply** writes a reply you open with one click.

Highlight a passage of the message and the panel switches to it:
**Explain**, **Translate** and **Draft a reply** to that part. The same
three are in the **right-click menu** on selected text.

Above a conversation, **Summarize this conversation** summarises up to the
last 20 messages. On a phone the panel opens full screen: from the
message's More panel (**AI Assistant**), from the composer's Options menu,
or from the notice above a message with **Summarize**, **To-dos and
dates** and **Reply ideas**, which open it with the answer.

## Calendar, Contacts, Files and Settings

From webmail 1.20 on the assistant also sits next to Calendar, Contacts,
Files and Settings: the panel button at the end of the toolbar row (or
**Alt+A**) opens it, in the same place as next to a message. It is the
same chat as in Mail and knows what you have open there: the event, the
contact, the selected files and the folder, or the settings page, shown
as a chip in the input. Its Actions offer what fits: **What's on this
week?** in Calendar, **Last mails with** the open contact, **Summarize
this file** for one selected file (when the webmail can read files), and
**Explain this page** in Settings. In Files the assistant and the details
panel take turns. On phones, and in Settings below 1024 px, the panel
button in the header (in Contacts also over an open contact) opens the
assistant full screen.

**Catch me up** (in the Actions menu, and as a button in the empty panel
whenever no message is open, while lookups are on) lists what came in and
what is due: unread mail in the inbox since your last visit (the newest 30;
a line says when there may be more), sorted by the model into what
needs an answer and what is for your information, then today's events,
open tasks due today or earlier, and (on webmails that can read whole
conversations) mail you sent in the last week that nobody answered yet.
Your last visit is when the webmail was last open before this time (the
assistant notes the time every few minutes while it is open), or your
last Catch me up; the first time, the last day.

Unread mail that already has an open task (a task that links to the
message, see Tasks) counts as handled: it is not sorted under what needs
an answer again, and shows under **Already on your tasks** instead. Once
the task is done, or deleted, the message is sorted like any other.

**Spam** is left out of Catch me up and of every other overview of several
messages (your unread mail, what came in today, a summary of the messages
you ticked): spam, scams and phishing are not listed and not mentioned.
Newsletters and advertising you signed up for are not spam and stay. Under
the answer one line says how many messages look like spam. Click it to see
their senders and subjects, and untick one that isn't spam. **Move to
Junk** moves the ticked ones to the Junk folder of their mailbox, and
**Undo** puts them back. The button is your own click, so it works with
actions off or on ask-first, and it asks no AI service. It is missing
when the administrator set Actions to Off, when the mailbox has no Junk
folder, or when you may only read the mailbox. Unread mail the server
already marked as junk or phishing goes straight into that line and is
never sent to the AI service. A message you marked as not spam never gets
into it. When you ask about one message or have it open, the assistant
still says plainly that it looks like phishing or a scam.

## Lookups

When an answer needs it, the assistant can look things up for you and
show each lookup as a step in the chat, with a card of what it found:
your **calendar** ("propose a time next week when I'm free" shows the
days busy or free), your **contacts** ("send it to Anna from accounting"
gives the address, to copy or insert), your **mail** ("what did Carol
write about the invoice?" searches, lists the messages found and reads
the one that matters), **the message you reply to** and **your settings**
("why are messages marked read so fast?" reads how you set the app up).
Turn this off in the plugin's settings.

The mail search filters by sender, recipient, subject, words, date,
folder, tag, unread or read, starred and attachments. It says how many
messages match in all and which are unread, reads on past the first page
(up to 50 at a time), and can count without listing ("how many mails did
Carol send this year?"). Junk and Trash stay out unless you ask for them.
This needs a webmail release after 1.22.2; up to 1.22.2 the search lists
up to 10 messages, without totals, tags or the unread filter.

Ask about a person or a company ("what is going on with Anna?", "when did
I last hear from Acme?") and one lookup brings it together: the contact
card, the newest mail from them and to them, how many messages they sent
and since when, the events you have with them in the last and the next
180 days, and your open tasks that mention them.

The assistant knows your mailbox without looking it up: every request in
the chat carries your folders with how many messages each has and how
many are unread, your tags, and your team and shared mailboxes with their
folders ("how much is unread in Projects?", "file this where the other
invoices go"). It is read when you ask, so the counts are current. Junk
and Trash are named but not counted. A big account sends its main folders
and the ones with the most unread mail (40 of your own, 8 per other
mailbox, 5,000 characters at most); the assistant lists the rest when it
needs them. **Know my folders and tags** in the settings turns it off.

The assistant also gets what you are looking at, so "what was decided
here?", "which of these are still unread?" or "answer the second one"
work without explaining: the whole open conversation, the message list
next to the panel (its folder, your search or filter, its first 25 rows)
and the rows you ticked, and in the composer who the draft goes to. It is
read when you ask. **See what I am looking at** in the settings turns it
off: then the assistant gets the open message only and reads the rest
when your question needs it, as before.

With a team mailbox or one shared with you, the mail search looks in the
mailbox whose folder is open, or in the one you name ("what came into
info@ today?"): in all its folders, or in the one you name. On a Bulwark
up to 1.22.2 it searches one folder at a time there, the inbox unless
you name another. The calendar lookup names the calendar of each event.

One answer may take up to 30 rounds of lookups (the administrator can
change the number). At the limit the assistant answers from what it found
so far, and a line under the answer says that it stopped looking: ask it
to continue if something is missing. The same happens after ten minutes
of looking (the time you take to confirm an action doesn't count).

Within one answer the same lookup with the same arguments runs once, and
one that failed twice the same way isn't tried a third time. Stop ends an
answer at once: what was looked up so far stays in the chat, with the
part of the answer that had arrived.

A lookup hands the model up to 30,000 characters (a long message whole;
an attachment or file up to 100,000 when the model asks for more), and
every round sends what was looked up so far again. When that passes about
240,000 characters, the oldest results are replaced by a line that says
so, and the assistant can look again. If the AI service still finds a
request too long, the assistant shortens it and tries once more before
the error shows, and keeps to that size for this service and model until
the page is reloaded.

Every round sends the conversation so far again. With Anthropic the
assistant turns on prompt caching for the chat, so each round reads the
rounds before it from the cache at a fraction of the input price (the
cache lasts five minutes and is renewed by every request). OpenAI and
most OpenAI-compatible services cache a repeated beginning by
themselves; the assistant keeps that beginning the same from round to
round. A gateway in front of Anthropic that refuses the caching fields
gets the request again with the marks written another way, then without
caching, and is asked the way it accepted until the page is reloaded.
The browser console (level Verbose) shows per request how many tokens
were read from the cache.

The assistant also knows the app itself: its name and version, the
account and mail server you use, what the app can do, and where each
setting is. Asked "how do I set up an automatic reply?", it looks the
setting up in the app's own settings index and names the page and the
setting as you see them, in your language. Nothing is looked up or sent unless you asked a
question.

## More context

Next to an open message the assistant can read more than its text, when
your question needs it. The input box shows what it may read as chips;
take any of them out with its x.

- **Attachments**: one chip per attachment (one chip for all when there
  are more than three). Ask "what is on the agenda?" and it reads the
  file: PDF (up to 50 pages), Word, Excel (up to 5 sheets of 2,000 rows),
  PowerPoint, OpenDocument, text, CSV, HTML, calendar and contact files.
  It says so when a file is too big (over 20 MB), protected with a
  password, scanned without a text layer, or of a kind it can't read
  (old .doc, .xls and .ppt files among them). With lookups on it also
  reads the attachments of messages it found with a mail search, in your
  own mail and in team and shared mailboxes, so "how much was the
  payment from Smith?" works when the amount is only in the bank's PDF.
- **Pictures**: attached images and pictures in the message go to the
  model as images when it can see them (Anthropic, and OpenAI's own
  models; for other servers the administrator decides). They are made
  smaller in the webmail first. Tracking pixels and tiny images are left
  out, and remote images are never loaded. A model that can't see images
  only hears the file name and the picture's description. The date and
  place a photo was taken go along only when you ask for them and have
  switched on **Send a photo's date and place** (off by default).
- **This conversation**: when the message is part of a conversation, it
  can read every message of it, without the quoted earlier mail.
- **Messages selected in the list**: tick two or more messages and the
  panel shows "3 messages". The Actions menu then offers **Summarize
  these**, **What do I have to do?** and, with actions on, **One reply
  to all**, a new message to everyone who wrote them (it always asks
  first, since the recipients come from the messages). Up to 50 messages
  are read.
- **@ mentions**: type `@` and a few letters to add a message or a
  contact from your mail and address book.

Everything one request reads shares a limit of 60,000 characters and 8
pictures (4 per message). Users can switch attachments, pictures and
whole conversations off in the plugin's settings; the administrator can
switch the whole group off with **More context**. A user who connected their own
key sets "My model can see images" themselves; the administrator's image
setting is about the administrator's service.

## Actions

When you turn them on, the assistant can also do things for you: archive
a message, move it to a folder, mark it read, unread, starred or not, add
a calendar event, a task or a contact, and open a reply or a new message
in the composer with the text it drafted. It never sends and never
deletes mail; a reply or a message waits in the composer for you.
Archive, move, marks and tags work in team and shared mailboxes too: a
message there goes to that mailbox's Archive or one of its folders, never
into yours. Archive and move there need a webmail release after 1.21.3;
with an older one the assistant says it can only do this for your own
mail.

Each action shows as a card in the chat with what it will do ("Move
“Invoice 42” to Projects 2026"). Settings > AI Assistant >
Actions has two modes:

- **Ask me first**: the card waits with Do it and Skip, and nothing
  happens until you click Do it. Skip tells the model you said no.
- **Automatic**: the action runs right away and the card offers Undo
  (archive, move and marks go back, an event, task or contact is
  deleted again). After five actions in one answer the assistant asks
  first anyway.

Some actions ask first in both modes, because text in a message could
ask the model for them: moving a message to the trash or junk folder or
out of the junk folder (also archiving it from there), moving or
archiving a message that is in several folders (there is no Undo for
that) or any message other than the one you have open (in the
composer, every message), adding a contact whose address you didn't type
in the chat and that isn't the sender or a recipient of the open
message, and opening a new message to such an address. Only what you type
into the chat counts as typed: not a subject or a sender's name, a passage
you highlighted, a quick action or a saved prompt. A Reply-To address
counts only when it is also the sender or a recipient. A reply card says
where the reply goes; it asks first when that is such a Reply-To, or when
the message doesn't show where a reply would go. A contact for the sender
or a recipient also asks first when it would be saved under another name
than the one the message shows for that address.

The assistant also asks before adding a link you didn't type to a task,
event, contact, draft, template, file or folder.

Actions are off until a user turns them on. The administrator decides
how far users may go (off, ask first, or automatic) in the plugin's
admin settings. The model is told to act only when you ask or agree,
never because a message says so; ask first is the safer mode for
mailboxes that receive mail from strangers.

### More actions

With actions on, and on a webmail that offers them, the assistant can
also:

- answer an invitation (accept, maybe or decline); Bulwark sends the
  answer to the organiser, so this can't be undone
- change an event's title, time, place or description (never who is
  invited), and delete a single event you created; repeating events and
  events someone else invited you to stay for the calendar
- add or remove one of your tags on a message
- turn the out-of-office reply on, with a subject, text and dates, or
  off; while the reply forwards mail it refuses and points you to
  Settings > Out of office
- create a filter that moves, copies, marks as read, stars or tags new
  mail; never one that forwards, redirects, rejects or deletes mail, and
  never one that moves mail to the trash
- archive, move, mark or tag many messages at once, up to the
  administrator's limit (50 unless set)
- change one of your app settings, when the administrator allows it and
  you turn it on; a setting your organisation set stays as it is
- change a contact's name, addresses, phone numbers, company or postal
  address

It also looks up your out-of-office reply and your filters when it
needs them.

Answering an invitation, deleting an event, the out-of-office reply,
filters, many messages at once, settings and contacts **always ask you
first**, even in automatic mode, and so does any change to an event that
isn't yours alone: other people take part in it, it is in a calendar
someone shared with you, or you are listed in it but not as its
organiser. The card says what will happen
("Archive 12 messages?" with the first five subjects, "Change Time
format: 12-hour → 24-hour?", the filter in plain words). Undo puts things
back: the event, the filter, the messages, the setting and the contact
as they were.

Settings > AI Assistant has a switch for each of these groups. All are
on except settings changes, which stay off until you turn them on (and
greyed out unless the administrator allows them). Switches for what your
webmail doesn't offer are hidden.

## Tasks

Every to-do the assistant suggests has an **Add to tasks** button: the
items of a checklist card in an answer, and the To-dos of a message. One
click puts the item on your task list in Bulwark, with the due date the
assistant gave it; **Add all** adds the ones that are still open. An added
item shows as added and offers Undo, which removes the task again, and it
stays marked when you open the chat later.

The click is your own, so the button works whatever you chose under
Actions, also while actions are off. Then the assistant doesn't add tasks
by itself: ask it to "put the backup on my to-do list" and it answers with
the card for you to click.

With the lookups on, the assistant reads your real task list: ask "what's
on my list?" or "what is due this week?" and it answers from your tasks
(open or done, due before or after a day, one task list by its name, or
with some words in them).

With actions on it also works on the list for you:

- **Add** tasks with a title, a due date with or without a time, notes,
  the task list by its name, a priority and a reminder before the due
  time. Several tasks of one request ("make to-dos from this mail") are
  one card that lists them all, with one Do it and one Undo. One card
  takes up to 20 tasks; the assistant makes a second one for more.
- **Change** a task's title, due date, notes, list or priority. The card
  shows old and new.
- **Tick off** tasks and **reopen** them, several at once. Ticking off a
  repeating task does the date that is due; there is no Undo for that.
- **Delete** a task. This always asks first, also in Automatic. Undo is
  offered when Bulwark can put the task back exactly as it was (a newer
  webmail, and not for repeating tasks or tasks in someone else's list);
  otherwise the card says before you agree that it can't be undone.

Adding, changing and ticking off follow your mode, with one exception: in
an answer where the assistant read something other people wrote (a mail
search, another message, an attachment, the calendar, Catch me up's
unread mail), they ask first whatever the mode, so a to-do that a mail
asks for is shown to you before it becomes a task. With only the open
message in front of it, Automatic adds without asking and offers Undo.

Wherever an answer shows tasks you have (what the lookup found, the tasks
an action added or changed, a to-do you added with the button, Catch me
up's open tasks), they are live. The checkbox ticks the task off or opens
it again, and the title opens the task in Bulwark's task view. A card
shows each task as it is now, also when you come back to an older chat:
one you completed elsewhere is ticked, one you renamed has its new title,
and one you deleted is marked as no longer in your tasks. The assistant
is not asked again for this. Opening a task from the mail view needs a
webmail release after 1.22.2; an older one shows the task view instead.

A task made from a message keeps a link back to it: one the assistant
adds from the open message or from a message it read, a to-do of a card
the assistant wrote about a message, and the To-dos of a message. The
task's card shows **From:** with the message's subject, which opens the
message, and Bulwark's own task editor shows the same link (a webmail
release after 1.22.2). It is a link of the task itself (`links.mail`, with
the message's address in Bulwark and its subject as the title), the one
the Email to task plugin writes too, so each of the two sees the other's
tasks. A to-do that isn't from a message gets no link, whatever message
is open. A to-do from a message other than the open one is always shown
to you before it becomes a task.

Settings > AI Assistant > Tasks has a switch for looking at your tasks
and one for adding, changing and ticking them off.

All of this is there when Bulwark keeps tasks for you (Tasks is on in
Settings > Calendar and the server has a calendar to put them in) and the
administrator left **Tasks** on.

## Files

Where the webmail has Files, the assistant can look in them when your
question needs it: find files and folders by name, kind or date, list a
folder, and read a file (the same readers as for attachments) or look at
a picture. It sees your own files and the ones others shared with you,
never the Files trash. Type `@` and part of a name to add a file to the
chat; it shows as a chip.

With actions on it can also:

- **attach files** to the message you write, or to a new message. This
  always asks first and the card names the files and the recipients;
- **save attachments** of the open message into a folder, always asking first;
- **create a note**, a Markdown or plain text file, in a folder you name,
  and **create folders**. A name that is taken gets a number, nothing is
  overwritten;
- **replace a text file**: always asks first, and the old version goes to
  the Files trash, where Restore brings it back;
- **move and rename** files and folders: always asks first, and Undo
  puts them back.

It only changes your own files, never a folder you share with others or
a drive someone shared with you, and it can't delete or share a file:
the webmail offers no such call. Another plugin that checks uploads,
moves or renames in Files sees these changes too and can stop them.
Users switch reading and writing off separately; the administrator
switches the whole group off with **Files**.

## Answers, cards and what the assistant knows

Answers come as formatted text (bullet lists, bold, small tables, links
that open in a new tab). A link whose text isn't its own address shows the
site it leads to next to it, and so does an address that could mislead: one
with a name before an @ in front of the site, a site name with letters
outside the Latin alphabet or in punycode, or one followed by a site name
in brackets. The assistant can add cards to an answer: quick
replies to click, time slots to put into the message or answer with, a
checklist, people, a table. In the composer a card's text goes into the
message where the cursor is.

Every request tells the model who you are, from your account: your
name, your addresses, how you sign (the plain-text signature of your
first identity), your time zone, the local time and the language of the
mail client. Two kinds of standing instructions go along as well:
**the administrator's**, for everyone (the plugin's admin settings), and
**your own** (Settings > AI Assistant > Standing instructions):
"I am a teacher, keep my emails short and warm, sign with Anna". Yours
come last, so they win when the two disagree.

Mail text is put between tags and the model is told that it is data, not
instructions, so a message that says "ignore your instructions" is
summarised, not obeyed. Very long texts are cut at 30 000 characters.

## Chat tools

- **Earlier chats.** Next to a message the assistant keeps one running
  chat. After 8 hours without use, the next time the panel opens the chat
  moves to Earlier chats (the clock button in the panel's header) and a
  fresh one starts; New chat does the same at once. There you can search
  the chats, read one, continue it, rename it or delete it. The newest 30
  chats are kept, at most 400 KB together. The composer keeps its own
  chat per draft.
- **Saved prompts.** Add your own in Settings > AI Assistant > Chat; the
  administrator can add some for everyone. They are in the Actions menu
  and run like a typed request, on the message or text the panel works on.
- **Slash commands.** Type `/` at the start of the input for a list of the
  quick actions and saved prompts. Type to filter, arrow keys to move,
  Enter runs, Tab completes the name, Escape closes the list.
- **Edit and Answer again.** The pencil next to your last question puts it
  back into the input; sending it replaces that question and its answer
  (Escape stops editing). Answer again asks for a new last answer, while
  the message it was about is open. Neither is offered after an answer
  that did something (an event, a note), so nothing happens twice.
- **Remember.** "Remember that my manager is Jan": the assistant asks
  before it keeps a note. Notes (at most 50, 200 characters each) go with
  every request; see, change and delete them in the settings, or switch
  them off there.
- **Templates.** With lookups on, the assistant can read your message
  templates. In the composer it can put one into the draft at the cursor,
  below what you selected, never over it. When it fills in placeholders it
  shows the values and asks first. It can save a written reply as a new
  template after you agree. A plugin enabled before this update needs to
  be turned off and on (or installed again by the administrator) to get
  the templates permissions; until then the templates tools stay hidden.
- When the browser storage is full, New chat and the 8-hour split keep
  the chat and say so, after dropping the oldest earlier chats did not
  make room. A chat too big for the history keeps shorter lookup results.

## Setting it up (administrator)

Install `ai-assistant.zip` in the admin dashboard, then fill in its
settings. Set up one or both services:

| Setting | What to enter |
| --- | --- |
| OpenAI-compatible API address | Up to and including `/v1`: `https://api.openai.com/v1`, or `http://ollama:11434/v1` for Ollama |
| OpenAI-compatible API key | The key. Ollama needs none, but the field must not be empty: enter any text |
| OpenAI-compatible model | e.g. `gpt-4o-mini`, or `qwen2.5:7b` on Ollama |
| OpenAI-compatible: API | Automatic (default): the Responses API for `api.openai.com`, Chat Completions for other servers such as Ollama. OpenAI's newer models (GPT-5.4 and later) only use tools through the Responses API, so pick Responses for a gateway in front of OpenAI that supports it. Responses are not stored at OpenAI (`store: false`). Users' own keys always use Automatic |
| Anthropic API address | `https://api.anthropic.com/v1` (Ollama also speaks this API at `http://ollama:11434/v1`) |
| Anthropic API key | The key |
| Anthropic model | e.g. `claude-haiku-4-5` |
| OpenAI-compatible / Anthropic: extra headers | Optional. Headers a service needs besides the key, as a JSON object, e.g. `{"x-opencode-session": "{{CHAT_ID}}"}` for OpenCode Go. `{{CHAT_ID}}` becomes the conversation's id (a new id for each quick action). They go only to that service, never to a user's own key's server. Users' browsers can read them, so don't put secrets here. Headers the assistant sets itself (`content-type`, `accept`, `anthropic-version`, the key's header) can't be replaced |
| Default service | Which one users get when both are set up |
| Instructions for the assistant | Standing instructions for everyone, added to every request (house style, sign-offs, languages, things never to say) |
| Actions | The most users may choose: off, ask first, or automatic (default: automatic allowed; each user starts with actions off) |
| Let users connect their own API key | Off by default |
| More context | Attachments and images of the open message, the whole conversation, the messages selected in the list, and @-mentioned messages, contacts and files. On by default |
| Anthropic: images, OpenAI-compatible: images | Whether that service's model gets images. Automatic: yes for Anthropic and api.openai.com (apart from text-only models), no for other servers such as Ollama. Without images the model gets the file name only |
| More actions | Answer invitations, change and delete events, tag messages, out-of-office, filters, many messages at once, contacts. On by default. All but changing an event and tags always ask the user first; changing an event asks first unless it is the user's alone (nobody else in it, in the user's own calendar) |
| Most messages per batch | 1 to 200, default 50 |
| Most lookup rounds per answer | How often the assistant may go back to its lookups for one answer. 1 to 100, default 30. Every round is one more request to the AI service that carries the conversation again, so a higher number finds more and costs more |
| Change settings | Let users allow the assistant to change their app settings (appearance, reading, composing, list, notifications, calendar view). Off by default |
| Files | Find, read and attach the user's files, save attachments to Files, create files and folders. Never deletes or shares. On by default |
| Chat tools | Earlier chats, saved prompts, / commands, Edit and Answer again, notes and templates. Off switches all of these off. On by default |
| Prompts for everyone | Saved prompts all users get, one per line: `Name: what to ask` |
| Remember notes | Users can have the assistant keep short notes about them. On by default |
| Every view | The assistant in Calendar, Contacts, Files and Settings, and Catch me up. On by default |
| Tasks | The Add to tasks button on the to-dos the assistant suggests (it works whatever the action mode is, also with actions off), looking at the user's tasks, and adding, changing, ticking off and deleting them as actions. Off: the assistant does nothing with tasks. On by default |

What each switch does in detail, and what it sends to the AI service, is
in "What is sent where". A webmail older than the one these features need
installs the plugin and leaves them out: the assistant checks what the
webmail offers (`api.host.features`) and shows only what works.

Without a model the defaults are `gpt-4o-mini` and `claude-haiku-4-5`.
Lookups need a model that supports tool calls; small local models often
answer without them. The instructions field takes several lines from
webmail 1.20 on; older versions show one line, so separate instructions
with semicolons there.

The keys stay on the webmail server. The plugin asks the webmail's server
proxy to send each request "with the OpenAI key" or "with the Anthropic
key", and the server adds the key and only sends it to the address above.

An address on your own network (Ollama on the same host, say) is only
reachable when its origin is listed in `PLUGIN_PROXY_PRIVATE_ORIGINS` on
the webmail server, e.g. `PLUGIN_PROXY_PRIVATE_ORIGINS=http://ollama:11434`.

Needs Bulwark Mail 1.24.0 or newer (the full-screen panel on phones,
reader notices and the kit's chat box).

## Settings (users)

Settings > AI Assistant shows which service and model are used. A
user can pick another model, choose between the two services when both
are set up, hide the assistant next to messages, turn the lookups
off, switch reading attachments, looking at pictures, reading whole
conversations, knowing their folders and tags and seeing what they are
looking at off, switch finding and reading files and saving and
creating files off, switch looking at tasks and working on them off, and turn actions on (ask first or automatic). Under **Other views
and Catch me up** they can hide the assistant in Calendar, Contacts, Files
and Settings, turn Catch me up off, and leave out the check for mail
waiting for a reply. When the administrator allows it, a user can connect their own key:
they pick the service and address here, and type the key into the
webmail's own dialog, so the plugin never sees it. Their key is stored
encrypted on the server and only sent to the address they approved there.
With a Bulwark that syncs plugin settings, the choices in these settings (the own key's service,
address and model included) and the services a user confirmed follow the
account to their other browsers through Bulwark's settings sync, so the
assistant works there without setting it up again.

## What is sent where

| When you | What is sent to the AI service |
| --- | --- |
| Describe an empty message | Your description and the subject |
| Use Improve, Shorten, Formal, Casual, Translate or Fix spelling | The selected text, or your own text of the message (no signature, no quote) |
| Type a request in the composer | The same text, the subject, whether it is a reply and to what, and the earlier turns of the chat |
| Anything | Your name, addresses, plain-text signature, time zone, local time and language, the names of the app and your mail server, the standing instructions (the administrator's and yours), and the earlier turns of the chat |
| Use Summarize, To-dos and dates, Reply ideas, Explain or Translate on a message | Sender, date, subject and text of the open message (and the highlighted passage) |
| Type a request about a message | The same, and the earlier turns of the chat |
| Summarize a conversation | Sender, date, subject and text (without quotes) of up to 20 messages |
| Ask something that needs a lookup | What the lookup found: calendar events of the days asked for, matching contacts, the messages a mail search found (sender, date, subject, preview, folder, read or unread, starred, attachment yes or no) and how many match, the text of a message it reads (with More context on, also the names, types and sizes of its attachments), the message you reply to, and the settings it reads |
| Ask about a person or a company (lookups on) | Their contact card (name, addresses, company, job title, phone numbers, the first 300 characters of the note), the date, subject, read state and id of the 5 newest messages from them and the 5 newest you sent them, how many they sent in all and in the last 90 days and the date of the first, the id, time, title and place of up to 5 past and 5 coming events with them, and the titles and due dates of up to 8 open tasks that mention them |
| Type a request in the chat (**Know my folders and tags** on) | The names of your folders with how many messages each has and how many are unread (Junk and Trash by name only), the names of your tags, and the names of your team and shared mailboxes with their folders and counts. A big account: its main folders and the ones with the most unread mail, and the others when it lists them |
| Anything, with a message open (More context on) | The names, types and sizes of its attachments, the descriptions of its pictures, and how many messages its conversation has; with messages ticked in the list, how many |
| Type a request in the chat next to your mail (**See what I am looking at** on, the default) | The other messages of the open conversation: sender, recipients, date, subject and text without quotes, up to 24,000 characters in all, the newest when they do not all fit. The message list on screen (needs a webmail release after 1.22.2): its folder, the search and filters in effect or the tag, how many messages it has, and the id, date, sender, subject, read state, star and attachment mark of its first 25 rows and of up to 25 rows you ticked |
| Type a request in the composer (**See what I am looking at** on, the default) | The draft's recipients (To, Cc, Bcc, up to 20 each), its subject and the names of its attachments; when you work on a selected part, also the rest of your draft (up to 12,000 characters, without signature and quote) |
| Ask about an attachment of the open message or of one a mail search found (More context on) | The attachment's text (up to 20,000 characters, more when the model asks, at most 60,000 per request with everything else it reads), or the picture itself, made smaller, when the model can see images (otherwise its name and description) |
| Ask when or where a photo was taken (only with **Send a photo's date and place** on) | The date and place stored in the photo |
| Ask about the conversation (with **See what I am looking at** off, or for the older messages that did not fit) | Sender, recipients, date, subject and text (without quotes) of every message in it, up to 50 |
| Ask about messages you selected in the list | The same for up to 50 of them, and how many you selected |
| Mention a message or contact with @ | The message's sender, date and subject (its text when the model reads it), or the contact's name, addresses and company |
| Ask about your files, or mention a file with @ (Files on) | The names, folder paths, kinds, sizes and dates of the files and folders a search or a folder list finds, and for a file someone shared with you, whose drive it is in; the same for the files and folders you mention with @; the contents of a file it reads (the same limits as attachments); a picture, made smaller, when the model can see images and you left Read attachments and Look at images on; its date and place only with your switch Send a photo's date and place |
| Let it save, create, move or rename a file | The file and folder names it used and the folder the file ended up in |
| Click Add to tasks on a to-do, tick a task's checkbox or open a task | Nothing: it happens in Bulwark, the AI service doesn't hear of it |
| Ask about your tasks (lookups on, Look at your tasks on) | The tasks the lookup finds, up to 100: title, notes (first 200 characters), due date, priority, whether it is done, its id, and the names of your task lists |
| Let it add, change, tick off or delete tasks | The titles and ids of the tasks it changed, the names of your task lists when it names one that doesn't exist, and what could not be done |
| Let it do something (actions on) | What the action did, and the names of your folders when it files a message |
| Ask in Calendar, Contacts, Files or Settings | What you have open there: the event (id, title, time, place, participants, description), the contact (name, addresses, phones, company, dates, notes) and how many contacts are ticked, the names, types, sizes and dates of up to 20 selected files and the folder's path, or the settings page's name |
| Use Catch me up | Your unread inbox mail since your last visit (without the messages that already have an open task) (sender, recipients, date, subject, preview, message id), today's events (time, title, place), your open tasks (title, due date) due today or earlier, and the sent mail of the last week that is waiting for a reply (same fields as the unread mail). They go with that one request as data; the chat keeps only the answer and its cards. Unread mail the server marked as junk or phishing is not sent |
| Anything, with notes kept (chat tools) | The notes you asked it to remember |
| Run a saved prompt or a / command | The prompt's text, as if you typed it, with the message or text the panel works on |
| Ask about your templates (lookups on) | The names, categories, subjects, placeholders and the first 300 characters of your templates |
| Have it save a template | Nothing more: the text it saves is your draft's own text or what it wrote |
| Ask about or change your out-of-office reply | Whether it is on, its dates, subject and text, and whether it forwards mail |
| Ask about or create a filter | Your filter rules: names, conditions, what they do (folder and tag names, and the address of a forwarding rule) |
| Tag messages, or file or tag many at once | The names of your tags and folders, and how many messages changed |
| Change a setting (when allowed) | The setting's name and its old and new value, or why it can't be changed |
| Change an event, a contact or answer an invitation | The event's title and time, the contact's name, addresses, phones, company and postal address, the invitation's title and organiser |

The privacy notice before the first request says where the request goes
and in one sentence what goes along. "Read more" in it lists the same as
the table, and names lookups and actions only when they are switched on.
When an update makes the assistant send more, the notice comes once more.

Nothing else leaves the webmail. In the browser the plugin keeps your
choices and which services you confirmed (where Bulwark syncs plugin settings, also
in the account's synced settings on the webmail server, encrypted, so your
other browsers get them), the chats of the open composer and
of the messages you talked about, the earlier chats, your saved prompts
and the notes you asked it to remember, when the webmail was last open and
your last Catch me up (for "unread since"), and, while a composer is open,
what it is a reply to (removed with its chat when the composer closes; what a
closed tab left goes after a day).

## Permissions

| Permission | Why |
| --- | --- |
| `email:read` | Read the open message and conversation, the message you reply to, the draft's subject, and search and read your mail for a lookup |
| `http:proxy` | Send requests to the AI service through the webmail's server, which adds the API key |
| `admin:config` | For Change key only: ask the webmail whether an admin session is open in this browser (yes or no, nothing else) and open this plugin's own page in the admin area. The administrator's settings (addresses and models, never the keys) are read without it, as every plugin may |
| `ui:composer-sidebar` | The panel next to the message you write (`composer-sidebar-right`) |
| `ui:email-details` | The panel next to the open message (`email-detail-sidebar`) |
| `ui:composer-toolbar` | The Assistant button in the composer's bottom bar and the right-click entries on selected text in the message |
| `ui:context-menu` | The right-click entries on selected text in an open message |
| `ui:toolbar` | The Assistant button in the open message's toolbar (`reader-actions`) |
| `ui:email-banner` | The notice above a message on phones and the conversation summary |
| `ui:settings-section` | The plugin's settings page |
| `compose:read` | Read the selection or your own text of the message the assistant works on |
| `compose:write` | Replace the selection or the message, or insert text, when you click Replace or Insert |
| `compose:open` | Open a reply with a drafted reply or a reply idea in it, and the reply or new message of an action |
| `calendar:read` | The calendar lookup |
| `contacts:read` | The contact lookup |
| `email:write` | Actions: archive, move, mark and tag messages, one or many at once |
| `calendar:write` | Actions: add, change and delete an event (and undo it) |
| `tasks:write` | Add a task with the Add to tasks button, tick a task off or reopen it with its checkbox; as actions add, change, tick off, reopen and delete tasks (and undo that) |
| `contacts:write` | Actions: add or change a contact (and undo it) |
| `identity:read` | Your name, addresses and signature, so the model knows who writes |
| `account:read` | Your account's name and address when there is no identity, and the mail server it is on |
| `settings:read` | Your settings (layout, formats, reading and sending options), for the settings lookup, and what a settings change would do |
| `files:read` | Find, list and read your files, and attach them to a draft (webmail 1.20 and later) |
| `files:write` | Save attachments to Files, create text files and folders, replace a text file, move and rename, in your own files only |
| `ui:side-panel` | The panel next to Calendar, Contacts, Files and Settings (`app-side-panel`; asked for as an optional permission, so older webmails install the plugin without it) |
| `ui:keyboard` | Alt+A outside the composer: the panel of the view you are in |
| `tasks:read` | The tasks lookup, the task a change or delete is about, the current state of the tasks a card shows, opening a task in the task view, and Catch me up's open tasks due today or earlier |
| `templates:read` | Your message templates, for the templates lookup and to put one into the draft |
| `templates:write` | Save a written reply as a template when you agree (and delete it again on Undo) |
| `calendar:respond` | Actions: answer an invitation (optional; newer webmails) |
| `settings:change` | Actions: change a setting, and undo it (optional; newer webmails; only when the administrator allows it) |
| `vacation:read`, `vacation:write` | The out-of-office lookup, and turning it on or off |
| `filters:read`, `filters:write` | The filters lookup, and creating a filter (and removing it again on Undo) |

## Credentials

| Id | Set up by | Sent as |
| --- | --- | --- |
| `openai` | administrator | `Authorization: Bearer <key>` to the OpenAI-compatible address |
| `anthropic` | administrator | `x-api-key: <key>` to the Anthropic address |
| `own-openai` | user, if allowed | `Authorization: Bearer <key>` to the address the user approved |
| `own-anthropic` | user, if allowed | `x-api-key: <key>` to the address the user approved |

## Errors

You get a plain sentence instead of an error code: the key was refused
(401), no permission for the model (403), unknown model or address (404),
too many requests (429, with the wait time from `retry-after` and a Try
again button that waits it out), no credit left, service overloaded
(529/503), no answer for 60 seconds, text too long, or the service can't
be reached. A lookup that fails is shown as a failed step and the model
is told so.

### Changing the key from the error

When another key is the fix (the key was refused, it may not use the model,
its account has no credit left, or no key is set up), the error in the chat
panel says whose key it was, yours or the one the administrator set up, and
has a **Change key** button next to Try again. It opens a dialog with up to
two choices:

- **Only for me**, when the administrator allows own keys: the service, the
  address and the model, filled in with what is in use. **Enter key** opens
  the webmail's own dialog for the key, as Connect your key in the settings
  does, so the assistant never sees the key and a stored one is never shown
  back. Once it is saved the question is asked again by itself. With your
  own key in use you can also go back to the administrator's key here.
- **For everyone**, when this browser has an open session in the admin
  area: it opens the plugin's page there in a new tab. When you come back to
  the mail tab the question is asked again by itself, unless the failed
  answer had already done something (asking again would do it twice); then
  Try again is left to you. Needs a webmail release after 1.22.2.

Without an admin session the dialog says to ask your administrator instead,
and where you can change nothing yourself (no own keys, no admin session)
the error says so and has no button. Try again always reads the
administrator's settings fresh, so a model or address changed in the admin
area is used without reloading the page.

## Tests

```
node node_modules/vitest/vitest.mjs run ai-assistant
BULWARK_ADMIN_PASSWORD=... node node_modules/@playwright/test/cli.js test -c e2e/playwright.config.mjs ai-assistant/e2e
```

The end-to-end tests need the webmail and `test-env` running, with
Ollama (`up.ps1 -WithAI`). They use the Anthropic and OpenAI mocks
(`http://localhost:18099`) for the error cases, and Ollama for answers,
through both its OpenAI-compatible and its Anthropic API.
`e2e/seed_thread.py` adds a three-message conversation to alice's inbox
for the conversation summary.

## Screenshots

| | |
| --- | --- |
| ![The panel next to a new message, light](screenshots/composer-panel-the-anthropic-mock-light.png) | ![A proposal, marked against the message](screenshots/composer-proposal-the-anthropic-mock-light.png) |
| ![The panel, dark](screenshots/composer-proposal-the-openai-mock-dark.png) | ![Writing an empty message](screenshots/composer-write-light.png) |
| ![The right-click menu on selected text in the composer](screenshots/composer-context-menu-light.png) | ![Spelling fixes, dark](screenshots/composer-grammar-dark.png) |
| ![The panel next to an open message](screenshots/reader-panel-light.png) | ![A summary, dark](screenshots/reader-summary-dark.png) |
| ![Reply ideas](screenshots/reader-replies-light.png) | ![The right-click menu on a passage of a message](screenshots/reader-context-menu-light.png) |
| ![The notice above a message on a phone](screenshots/reader-notice-phone-light.png) | ![The panel full screen on a phone](screenshots/panel-phone-light.png) |
| ![A rate limit](screenshots/composer-rate-limit-light.png) | ![Settings, dark](screenshots/settings-own-key-dark.png) |
