# E-Invoices

Shows XRechnung and ZUGFeRD / Factur-X invoices in Bulwark as a readable invoice, and forwards them to your accounting address in one click.

Since 2025, businesses in Germany have to be able to receive e-invoices. An e-invoice is an XML file, either on its own (XRechnung) or inside a PDF (ZUGFeRD, Factur-X). The PDF of a ZUGFeRD invoice is only a picture; the XML is the invoice, and an XRechnung has no picture at all. This plugin reads the XML and shows what is in it.

## What it does

- **A notice above the message** when it holds an e-invoice: who it is from, the amount due and the due date, with **Show invoice** and **Forward to accounting**. It says when the invoice is overdue, when its figures don't add up, and when it was forwarded already. Bulwark draws it like its own notices, on phones too; the plugin remembers what it found, so the notice is there at once when you open the message again.
- **The invoice, readable.** Seller and buyer with VAT ID and tax number, invoice and delivery dates, buyer reference (Leitweg-ID), order and contract numbers, the items with quantity, unit price and VAT rate, discounts and surcharges, the VAT breakdown, the totals down to the amount due, the bank details (IBAN, BIC, reference), payment terms, notes, and the documents an XRechnung carries (download them from the dialog). Codes are shown as words: "SEPA credit transfer", "Reverse charge", "8 h".
- **Checks the sums.** Do the items add up to the total, the VAT amounts to the VAT total, net and VAT to the gross amount? Does the seller give a VAT ID or tax number, an XRechnung the buyer reference? Is the invoice overdue? It also says when an invoice uses the MINIMUM or BASIC WL profile, which don't count as e-invoices in Germany. This is a check of the amounts, not a validation against the XRechnung rules.
- **Print** the readable invoice, or save it as a PDF from the print dialog.
- **Forward to accounting** sends the message with its attachments (or only the invoice file, or files when it has several invoices) to the accounting address, with a line for the bookkeeper: "For accounting: Invoice RE-2026-117 from Musterlieferant GmbH, €846.00, due 11/28/2026". The copy lands in Sent and the message is marked as forwarded. The first time the plugin forwards to an address, Bulwark asks you to allow it.
- **"Show as invoice"** in the menu of any XML or PDF attachment.
- **E-invoices in the message list** get a badge and an "E-invoices" filter (Settings: "Mark e-invoices in the message list").
- **Automatic forwarding** of new e-invoices, if you turn it on. It runs while Bulwark is open and leaves out messages that are in Junk or Trash, marked as junk or phishing, or that the sender checks speak against (DMARC failed; or, with neither DMARC nor DKIM passing, SPF failed, or nothing passed and SPF softfails, a signature fails or the domain's policy refuses such mail). Those you can forward by hand. An invoice goes out once, also with Bulwark open in several tabs or browsers. Bulwark retries failed reads and waits out sending limits. It adds a reference to the accounting note so it can check Sent if the connection breaks during sending. If it cannot confirm delivery, it asks you to check Sent before forwarding again.

Formats: XRechnung (UBL and CII, any version), ZUGFeRD 1.0, ZUGFeRD 2.x and Factur-X in every profile, Peppol BIS Billing 3.0, and EN 16931 invoices in UBL or CII in general. Credit notes are shown as such.

The plugin was run against the 72 invoices of the KoSIT XRechnung test suite and the ZUGFeRD corpus (68 XML files, 126 PDFs). It read all of them except two PDFs in a draft format from before ZUGFeRD 1.0, and a PDF that holds no invoice. What it flagged there is really in the files: line amounts that include VAT, corrections whose amount due doesn't match the total, sellers without a tax number, and the MINIMUM and BASIC WL samples.

## Setting it up

The accounting address comes from, in this order:

1. the administrator's address, when "Use this address for everyone" is on (admin dashboard > Plugins > E-Invoices);
2. the user's own address in Settings > Add-ons > E-Invoices;
3. the administrator's address;
4. what the user typed when they first clicked "Forward to accounting" without an address.

Bookkeeping services with a receipt inbox, such as DATEV Unternehmen online, lexoffice or sevDesk, take e-invoices sent there.

## Permissions

| Permission | Why |
| --- | --- |
| `email:read` | Sees the open message and its attachment list; reads new mail when tagging or forwarding on its own. |
| `email:blob-read` | Reads the XML or PDF attachment to find the invoice. |
| `email:forward` | Forwards the message to the accounting address. Bulwark asks before the first forward to an address and lists allowed addresses in Settings > Add-ons, where you can remove them. |
| `email:write` | Marks e-invoices with the `$einvoice` keyword for the badge and the filter, and those the automatic forwarding took with `$einvoice-auto`, so no other browser forwards them too. |
| `ui:email-banner` | The notice above the message. |
| `ui:message-list` | The "E-invoices" filter in the list header. |
| `ui:download-file` | Saves documents an XRechnung carries. |

Needs Bulwark 1.24.0 or later (reader notices and keyword badges).

## How it reads the PDF

ZUGFeRD and Factur-X attach the XML to the PDF as an embedded file. The plugin finds the embedded file streams, inflates them (with its own inflate, because the browser's refuses the trailing bytes some PDFs have) and tries each as invoice XML. Encrypted PDFs can't be read.
