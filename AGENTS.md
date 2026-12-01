
## Property transfer
- Accepting a transfer calls `create_sold_copy` first: the seller gets a cloned `properties` row (`ownership_status='sold'`, `source_property_id`) with all child rows remapped; why: sellers need their history after handover.
- Sold copies reuse the original storage paths (files live under the uploader's folder); why: avoids copying files, and the seller keeps read access.
