-- Whether a transaction came from a CSV. An OFX that follows one can repeat its
-- rows under other ids, while two OFX rows with different ids are two
-- transactions. The id doesn't tell: a CSV may carry the bank's, and an OFX
-- with none gets one made from its content.
ALTER TABLE transactions ADD COLUMN from_csv INTEGER NOT NULL DEFAULT 0;

-- What can be known of earlier rows: ids made from the content were only for
-- CSV rows, and an account with no number was made from a CSV.
UPDATE transactions SET from_csv = 1
WHERE ofx_fitid LIKE 'csv:%'
   OR account_id IN (SELECT id FROM accounts WHERE ofx_acctid IS NULL);
