-- Every row this query returns is something that should have been scrubbed. Any row stops the template.
SELECT 'users.email' AS leak, email FROM users WHERE email NOT LIKE '%@example.test'
UNION ALL
SELECT 'users.phone', phone FROM users WHERE phone IS NOT NULL
UNION ALL
SELECT 'sessions', count(*)::text FROM sessions HAVING count(*) > 0;
