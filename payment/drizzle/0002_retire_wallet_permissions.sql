UPDATE permissions
SET enabled = false, deleted_at = now(), updated_at = now()
WHERE code IN ('merchant.wallet.view', 'merchant.wallet.write')
  AND deleted_at IS NULL;
