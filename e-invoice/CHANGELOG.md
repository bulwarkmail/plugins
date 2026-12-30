# Changelog

## Unreleased

## 1.1.5 (2026-12-30)

### Fixed
- An invoice is forwarded only once, also with Bulwark open in several tabs or browsers
- When it is not clear whether an invoice went out, Bulwark says so instead of sending it twice
- Automatic forwarding waits until an accounting address is set, and always uses the one your administrator has fixed
- Invoices in shared mailboxes are forwarded, too
- A new invoice that could not be read at first is tried again

## 1.1.4 (2026-12-28)

### Fixed
- In a narrow window, the invoice shows the addresses one below the other (#116)

## 1.1.3 (2026-12-27)

### Security
- An invoice whose sender checks failed is no longer forwarded on its own. You can still forward it yourself

## 1.1.2 (2026-12-27)

### Changed
- A new banner that shows the plugin itself

## 1.1.1 (2026-12-26)

### Fixed
- Automatic forwarding sends each invoice once, also with Bulwark open in several tabs, tries again after a failure and says when it gives up
- All invoices of a message are forwarded when only the invoice file is sent
- Nothing is forwarded from messages marked as junk or phishing
- An attachment that couldn't be downloaded is looked at again later
- Each account keeps its own invoice records after a switch
- Large PDF files are read quickly

## 1.1.0 (2026-12-16)

### Changed
- The invoice above the message is a notice like the reader's own, on phones too, without the small format line above it; it says when the invoice is overdue and when its figures don't add up
- A message whose invoice was found shows its notice at once when you open it again, also after a reload, without reading the attachment again
- The list badge is drawn by Bulwark from the message's keyword, without asking the plugin for every row
- The invoice dialog lists what the checks found as plain lines instead of boxes, drops the format line with its middle dot (the format is under Details) and the Close button next to the dialog's own
- Errors say what to do instead of showing the raw error
- The accounting address setting has an example and says when what you typed isn't an address
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

### Fixed
- Show as invoice in the attachment menu reads attachments of messages in team and shared mailboxes
