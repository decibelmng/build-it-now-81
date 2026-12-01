
## Property transfer
- Accepting a transfer calls `create_sold_copy` first: the seller gets a cloned `properties` row (`ownership_status='sold'`, `source_property_id`) with all child rows remapped; why: sellers need their history after handover.
- Sold copies reuse the original storage paths (files live under the uploader's folder); why: avoids copying files, and the seller keeps read access.
- On accept (edge fn `accept-transfer`), every file on the home is copied into the buyer's folder (`<buyer>/from-previous-owner/...`) and buyer rows repointed; the Sold copy keeps the originals; why: buyer and seller must hold independent copies, never shared files. `can_read_home_file` remains for collaborators.
- `properties.archived_at` = "Sold archive" (hidden group in switcher); `property_transfers.accepted_at`/`sold_copy_property_id` record each handover; why: sellers need a clear, auditable split.

## Tax report
- Annual Tax Report PDF/zip lives in `src/lib/taxReport.ts`; tax math (basis, sale exclusion, 27.5-yr depreciation, reconcile) is pure in `src/lib/taxMath.ts` with tests; why: keeps rules testable apart from PDF layout.
