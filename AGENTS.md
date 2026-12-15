
## Property transfer
- Accepting a transfer calls `create_sold_copy` first: the seller gets a cloned `properties` row (`ownership_status='sold'`, `source_property_id`) with all child rows remapped; why: sellers need their history after handover.
- Sold copies reuse the original storage paths (files live under the uploader's folder); why: avoids copying files, and the seller keeps read access.
- On accept (edge fn `accept-transfer`), every file on the home is copied into the buyer's folder (`<buyer>/from-previous-owner/...`) and buyer rows repointed; the Sold copy keeps the originals; why: buyer and seller must hold independent copies, never shared files. `can_read_home_file` remains for collaborators.
- `properties.archived_at` = "Sold archive" (hidden group in switcher); `property_transfers.accepted_at`/`sold_copy_property_id` record each handover; why: sellers need a clear, auditable split.

## Tax report
- Annual Tax Report PDF/zip lives in `src/lib/taxReport.ts`; tax math (basis, sale exclusion, 27.5-yr depreciation, reconcile) is pure in `src/lib/taxMath.ts` with tests; why: keeps rules testable apart from PDF layout.

## Maintenance log
- Selects in Add/Edit dialogs never fall back to the first option; unknown stored values show as "(legacy) <value>" via `withLegacyOption` in `src/lib/maintenanceRules.ts`; why: silent category overwrites.
- Completion dates are never guessed (no created_at/today fallback): pre-fill from scheduled date or require the user to pick; why: wrong dates corrupt cost basis.
- Splitting entries runs in the `split_maintenance_log` RPC (one transaction, copies document rows per new entry, deletes original last); why: original must survive any failure.
- Recurring entries come from `maintenance_recurring_series` + `generate_recurring_entries`/`catch_up_recurring_entries` (run on log page load, no cron); a DB check forbids capital_improvement on recurring rows; why: event-driven, and they count only as repairs.
- `paid_with_last4` stores the last 4 digits only (DB check); why: never store card numbers.
- New contacts default to not shared with the directory (DB default false); why: sharing must be opt-in.
- Overdue is decided only by `isLogOverdue`/`todayEastern` in `src/lib/logOverdue.ts` (tested), on every screen; why: the Overview count must equal the Log's Overdue tab.
- Session timeout fires `homelog:session-expiring`; open dialogs save drafts to sessionStorage (`src/lib/formDraft.ts`) and restore per property after sign-in.

## Buyer packet
- Every buyer-facing export (Buyer Packet PDF, buyer zip) picks files only through `selectBuyerFiles` and contacts through `isAllowedContact` in `src/lib/buyerSafe.ts` (tested); why: deed, appraisal, mortgage, insurance, tax and price data must never reach a buyer.
- PDF front is jsPDF, receipts appended with pdf-lib in `src/lib/buyerPacket.ts`; register numbers `#NN` come from `numberRegister` and are reused by the zip and CSV; why: PDF, file names and CSV must agree.
- Buyer exports never select `description`, `tax_notes`, `paid_with*`, contact `notes` or any price/valuation column; buyers see `maintenance_logs.buyer_note`; `include_in_buyer_packet` null = completed and not routine.
- Storage downloads for exports go through `downloadFile`, which falls back across buckets; why: some older attached files live in property-documents.

## Cost Basis Report
- Owner/tax-preparer report lives in `src/lib/basisReport.ts` (includes prices, paid-with, tax notes; never uses buyerSafe filters); basis = `expense_type='capital_improvement'`, else scope improvement/major_repair; why: one rule for basis vs. not-in-basis.
- Appraisals and inspections are never embedded in any appendix, only listed by name; why: they are not basis evidence.
- Receipt appendix machinery (loading, bands, two-pass pages, links, footer) is shared in `src/lib/pdfReceipts.ts` for every report PDF; why: buyer packet and basis report must behave the same.

## Photos
- Photos are `documents` rows (display_type photo or image/* file); helpers, cover choice and the shared delete live in `src/lib/photos.ts`; why: no separate photo table, one delete path with Documents.
- Cover photo is `properties.cover_photo_document_id`, set only via `set_property_cover_photo` RPC; a trigger requires the document to belong to that property; why: editors lack direct update on properties.

## Contacts
- Every place a contact is shown, picked, sorted or exported uses `contactPrimary`/`contactSecondary`/`contactLabel`/`compareContacts` from `src/lib/contactDisplay.ts` (business name first); `home_contacts.name` may be "" and is never filled from the company; why: most contacts are businesses.
