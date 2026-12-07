import pg from "pg";

// One pool per server instance. On Vercel use Neon's POOLED connection string (host with -pooler).
const g = globalThis as unknown as { __pool?: pg.Pool };
// sslmode=require is treated as verify-full by pg already; saying so explicitly keeps the same behaviour without the
// deprecation warning on every cold start.
export const dbUrl = (u = process.env.DATABASE_URL ?? "") => u.replace(/([?&])sslmode=(require|prefer|verify-ca)\b/, "$1sslmode=verify-full");
export const pool: pg.Pool =
  g.__pool ?? (g.__pool = new pg.Pool({ connectionString: dbUrl(), max: 5, idleTimeoutMillis: 10_000 }));

export async function q<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []) {
  return (await pool.query<T>(text, params)).rows;
}

export async function audit(actor: string, action: string, detail = "", orgId: string | null = null) {
  await q("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, $2, $3, $4)", [actor, action, detail.slice(0, 1000), orgId]);
}
