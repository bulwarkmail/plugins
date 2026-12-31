# Changelog

## Unreleased

## 2.6.6 (2026-12-31)

### Fixed
- A question you just asked, and an answer that has just come, stay in the chat when you switch to another view

## 2.6.5 (2026-12-30)

### Fixed
- Your settings and your permission for an AI service are kept in this browser when the storage for synced settings is full

## 2.6.4 (2026-12-28)

### Fixed
- The assistant now asks before it saves a link you didn't type, and before it saves attachments to Files.
- The arrow keys no longer jump back to the first entry in the list of commands and prompts.

## 2.6.3 (2026-12-27)

### Security
- The assistant shows everything it is about to save, and asks before it saves a phone number or a link you didn't type
- In automatic mode it asks before marking or tagging a message you don't have open

## 2.6.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 2.6.1 (2026-12-26)

### Changed
- Undo is offered only where it brings everything back
- Text from messages and files is kept apart from your request more strictly
- Catch me up says when it left out older unread mail, and doesn't count a run that couldn't read the inbox

### Fixed
- Changing and deleting events works, an event counts as added only when the webmail created it, and an event over several days shows on each of them
- Times are shown and inserted in the time zone of your settings
- A rewrite, translation or grammar check that was cut off is no longer offered as the complete text, and a result never replaces text you wrote meanwhile
- Messages and tasks of team and shared mailboxes belong to the right mailbox. For an invitation there, the assistant sends you to the message to answer it
- Each account has its own chats after a switch, and earlier chats stay when a new one can't be stored
- Batches leave out Trash and Junk, and changing one postal address of a contact keeps the others
- With composers open in several tabs, the assistant uses the message of the one you write in

## 2.6.0 (2026-12-16)

### Changed
- On a phone the panel opens full screen under the webmail's own title, from the message's More panel, the composer's Options menu or the notice above a message; the assistant no longer has a bar or a dialog of its own there
- On a phone a notice above a message offers Summarize, To-dos and dates, and Reply ideas, and opens the answer in the panel
- The input, its menu of quick actions, the chips, the answers' formatting, the lookups and the old chats are drawn with the webmail's own parts: the menu is no longer cut off at the panel's edge, the remove button of a chip is always there, and the user's request has no bubble
- Send turns into Stop while an answer comes in
- A long placeholder wraps instead of being cut off
- Tables in an answer show as lists
- Saved prompts, notes and renaming an old chat work in every webmail setup: they no longer rely on a form the plugin frame may not submit
- Changes to the administrator's settings and to your own choices take effect at once in every open panel; the assistant no longer reads its setup again on a timer, and notes the end of a visit when the tab is hidden or closed instead of every few minutes
- The conversation summary above a conversation has no "AI assistant" label in front of its button
- Copy uses the webmail's clipboard, with its own note
- Catch me up always checks your sent mail for messages waiting for a reply, and says so when nothing waits
- Moving spam to Junk goes through the webmail's batch move, so it lands in the app's undo history
- Reads the administrator's settings without the admin permission; the permission is now used only to open the plugin's admin page from Change key
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

## 2.5.0 (2026-12-08)

### Added
- The assistant reads the attachments of messages it found with a mail search, not only those of the open message, in your own mail and in team and shared mailboxes. Reading a found message lists its attachments. It needs lookups and Read attachments on, with the same limits as for the open message #59

## 2.4.0 (2026-12-06)

### Added
- Tasks: every to-do the assistant suggests has an Add to tasks button, which also works with actions off. The assistant reads your task list and, with actions on, adds, changes, ticks off, reopens and deletes tasks, several on one card. Deleting always asks first
- Tasks in an answer have live checkboxes and open in the task view. A task made from a message links back to it, and Catch me up shows unread mail that already has an open task under "Already on your tasks"
- Admins can switch the assistant's work with tasks off ("Tasks")
- Catch me up and other overviews of several messages leave out spam, scams and phishing. A line under the answer says how many look like spam, shows which ones, and moves them to Junk on your click, with Undo
- Change the API key from the error: when the AI service refuses the key, the chat says whose key it was and offers Change key, for yourself (your own key) or for everyone (the plugin's admin page, with an admin session open)
- The mail search reads past the first page, filters by read state, star, attachment, tag, recipient and folder, and counts matches
- The assistant knows your folders, unread counts, tags and shared mailboxes with every question. "Know my folders and tags" turns that off
- One lookup tells everything about a person: contact card, mail both ways, events and open tasks
- The open conversation, the mail list on screen and the draft's recipients go along by default. "See what I am looking at" turns that off. The privacy notice comes once more
- The paged search with its filters and counts, the mail list on screen, Undo for a deleted task, opening a task from the mail view and Change key for everyone need a webmail release after 1.22.2. Older webmails keep the rest

### Changed
- An answer may take up to 30 rounds of lookups (was 4), and admins can change the number ("Most lookup rounds per answer"). At the limit, or after ten minutes of looking, the assistant answers from what it found and says that it stopped looking
- The lookups of one round run at the same time. The same lookup runs once per answer, and one that failed twice the same way is not tried again
- A lookup returns up to 30,000 characters (was 8,000). Long conversations stay within a budget: the oldest lookup results are shortened first, and a request the service finds too long is shortened and retried once
- With Anthropic, each round reads the earlier rounds from the prompt cache
- Stop keeps what was looked up so far and the part of the answer that had arrived
- The "Looked up" box stays one line and groups its lookups when there are many
- The privacy notice before the first request is short: where the request goes and one sentence on what goes along. "Read more" unfolds the full list
- Try again uses settings changed since the page loaded

### Fixed
- Catch me up: Try again, Answer again and editing the request read your mail, events and tasks again instead of asking without them
- Answer again on Summarize, To-dos, Reply ideas or Translate in a reloaded chat works on the whole open message again, not its first 2,000 characters
- Parallel tool calls from OpenAI-compatible servers that send them under one index are no longer lost

## 2.3.0 (2026-11-28)

### Added
- Admins can send extra request headers to the OpenAI-compatible and the Anthropic service, as JSON, for services such as OpenCode Go that need more than the key. {{CHAT_ID}} becomes the conversation's id. They go only to that service, never to a user's own key's server #52

### Fixed
- OpenAI's newer models (GPT-5.4 and later) can call tools again: with api.openai.com the assistant uses OpenAI's Responses API, and nothing is stored at OpenAI. Other OpenAI-compatible servers (Ollama, LM Studio, vLLM, OpenRouter, ...) keep Chat Completions. Admins can pick the API under "OpenAI-compatible: API", for a gateway in front of OpenAI #51

## 2.2.2 (2026-11-24)

### Fixed
- Your settings, the own key's service, address and model and the services you confirmed follow your account to other browsers (with Bulwark's settings sync, once the webmail syncs plugin settings), so the assistant works there without setting it up again #27
- Team and shared mailboxes: the mail search looks in the mailbox whose folder is open, or the one you name ("search the info@ mailbox"), one folder at a time, the inbox unless you name another. Marking and tagging change the message in its own mailbox, not one with the same id in yours, and the calendar lookup names each event's calendar and mailbox #39
- Team and shared mailboxes: archive and move work there too. A message goes to that mailbox's Archive or one of its folders, and Undo puts it back. This needs a webmail release after 1.21.3; an older one archives and moves only your own mail, and the assistant says so #39

## 2.2.1 (2026-11-03)

### Fixed
- Keep the assistant's actions menu inside a narrow panel
- Escape in the chat dialog closes an open menu first, and no longer closes the dialog over a typed question

## 2.2.0 (2026-11-03)

### Added
- Reads the open message's attachments (PDF, Word, Excel, PowerPoint, OpenDocument, text, CSV, HTML, calendar and contact files), its pictures when the model can see images, the whole conversation and the messages ticked in the list. Type @ to add a message, contact or file to the question
- Admins choose per service whether its model gets images; users with their own key set it themselves. A photo's date and place go only with a user switch, off by default
- More actions: answer invitations, change and delete events, tag messages, set the out-of-office reply, create filters, archive, move, mark or tag many messages at once, change a contact, and change app settings when the admin allows it and the user turns it on. All but changing events and tags ask first in every mode, and Undo puts things back
- Files: find, read and attach files, save attachments to Files, create notes and folders, replace a text file (the old version goes to the Files trash), move and rename. It never deletes or shares a file
- Earlier chats: after 8 hours away the panel starts a fresh chat and keeps the old one to search, continue, rename or delete
- Saved prompts from the user and the admin, / commands, Edit and Answer again, notes the assistant remembers, and message templates
- The assistant sits next to Calendar, Contacts, Files and Settings too, knows what is open there, and opens with Alt+A in every view, also next to a message
- Catch me up lists unread mail since your last visit, today's events, open tasks and sent mail still waiting for a reply
- The suggestions of "Check spelling and grammar" also show as underlines in the message, where proofreading is on. Picking one there puts it in; accepting or keeping one in the panel removes its underline
- Admin switches for each group (More context, More actions, Change settings, Files, Chat tools, Remember notes, Every view), the batch limit and prompts for everyone

### Changed
- It's called "AI assistant" everywhere, the composer included
- The privacy notice names everything that goes to the AI service, so users confirm it once more
- Quick actions say what they do ("Summarize") and name the part they work on only for highlighted or selected text. Right-click Translate… asks for the language
- The reader has one button for the panel, the webmail's, at the end of the toolbar
- New features need Bulwark 1.20. On 1.19.1 the plugin installs and keeps the panels, quick actions, lookups, actions, chat tools, @ mentions, Catch me up in Mail, and changing events, tags and contacts. It asks for its three new permissions as optional ones, so older webmails still install it

### Security
- A message or file that tells the assistant to forward mail, add a forwarding filter or share files leads to nothing, and a draft to an address the user didn't name asks first

### Fixed
- "Today" and "tomorrow" follow the user's time zone: shortly after midnight the assistant no longer took the day before for today, and events show under their local day
- The context chip stays readable at every panel width, and its x never covers the text
- The panel's header is as tall as the app's toolbars and doesn't jump when the first answer arrives
- The Actions menu stays when no message is open and in an empty draft
- After a message is taken out of the chat, the panel shows where it left and names it on the chip that adds it back
- "Thinking…" no longer shows while the privacy notice waits for an answer
- Replies open for the message an answer was about; with no message open the text becomes a new email
- Escape closes the reader panel and the language picker
- A failed action says why in the user's language, every lookup has a label, and the undo hint says Cmd+Z on a Mac
- Saved chats stay small, and a full storage says so
- A server that blocks the AI service's address says so, instead of "isn't set up yet"
- Long lookups no longer fail with Anthropic, and a model that keeps calling tools no longer stops the assistant

## 2.1.3 (2026-10-31)

### Added
- Screenshots in the extension directory
