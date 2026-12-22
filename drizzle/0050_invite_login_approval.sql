-- Invite teammate and team:add create accounts the owner already accepted.
-- Brand logins use a username. Operators and owners only join by invite.
-- Self-serve brand and agency signup uses an email and stays closed until approved.
UPDATE "members"
SET "approved_at" = "created_at"
WHERE "approved_at" IS NULL
  AND (
    "email" NOT LIKE '%@%'
    OR "role" IN ('operator', 'owner')
  );
