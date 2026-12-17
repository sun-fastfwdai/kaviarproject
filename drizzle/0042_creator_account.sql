INSERT INTO "creators" ("email", "name", "handles", "applied_at", "seen_at")
SELECT 'si.choi85@gmail.com',
       COALESCE((SELECT "name" FROM "members" WHERE lower("email") = 'si.choi85@gmail.com' LIMIT 1), 'Sungil Choi'),
       '[]'::jsonb,
       now(),
       now()
WHERE NOT EXISTS (SELECT 1 FROM "creators" WHERE lower("email") = 'si.choi85@gmail.com');
