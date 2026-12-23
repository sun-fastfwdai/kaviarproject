CREATE INDEX IF NOT EXISTS "tiktok_accounts_email_followers_idx" ON "tiktok_accounts" USING btree ("followers" DESC, "username") WHERE ("email" IS NOT NULL AND btrim("email") <> '');
