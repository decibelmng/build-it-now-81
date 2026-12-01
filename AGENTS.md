
## Property transfer
- Accepting a transfer calls `create_sold_copy` first: the seller gets a cloned `properties` row (`ownership_status='sold'`, `source_property_id`) with all child rows remapped; why: sellers need their history after handover.
- Sold copies reuse the original storage paths (files live under the uploader's folder); why: avoids copying files, and the seller keeps read access.
- Buyers read inherited files through storage policy `can_read_home_file` (file referenced by a row on a home they can access); deletes are blocked while `home_file_used_by_others`; why: seller and buyer share the same storage objects.
- `properties.archived_at` = "Sold archive" (hidden group in switcher); `property_transfers.accepted_at`/`sold_copy_property_id` record each handover; why: sellers need a clear, auditable split.
