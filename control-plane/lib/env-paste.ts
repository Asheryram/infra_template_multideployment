// Reading pasted variables: the lines of a .env file, NAME=value each. Used in the browser (to show what will be saved
// and to encrypt the secrets before anything leaves it) and on the server (to check what arrives).

export type Pasted = { name: string; value: string; secret: boolean; line: number };
export type PasteResult = { vars: Pasted[]; problems: string[] };

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export const MAX_PASTE = 100;
// Names that usually hold something private. A guess only: the person can change it per variable before saving.
const PRIVATE_NAME = /(SECRET|PASSWORD|PASSWD|PASS$|TOKEN|KEY|PRIVATE|CREDENTIAL|AUTH|SALT|DSN|COOKIE|SESSION)/i;

/** A value that is probably a secret: by its name, or a URL carrying a password (scheme://user:password@host). */
export function looksSecret(name: string, value: string) {
  return PRIVATE_NAME.test(name) || /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]+@/i.test(value);
}

/** Lines of NAME=value. Blank lines and # comments are skipped, "export " is allowed, a value may be wrapped in
 *  matching quotes, and an unquoted value ends at " #". A name given twice keeps its last value. */
export function parsePaste(text: string): PasteResult {
  const byName = new Map<string, Pasted>(), problems: string[] = [];
  text.replace(/\r\n?/g, "\n").split("\n").forEach((raw, i) => {
    const line = i + 1, s = raw.trim();
    if (!s || s.startsWith("#")) return;
    const body = s.replace(/^export\s+/, "");
    const eq = body.indexOf("=");
    if (eq < 1) { problems.push(`line ${line}: expected NAME=value`); return; }
    const name = body.slice(0, eq).trim();
    let value = body.slice(eq + 1).trim();
    if (!NAME.test(name)) { problems.push(`line ${line}: "${name.slice(0, 40)}" isn't a variable name (letters, digits and _, not starting with a digit)`); return; }
    const q = value[0];
    if ((q === '"' || q === "'") && value.length >= 2 && value.endsWith(q)) value = value.slice(1, -1);
    else if (q === '"' || q === "'") { problems.push(`line ${line}: ${name}'s value opens a quote it doesn't close (one line per variable)`); return; }
    else value = value.replace(/\s+#.*$/, "");
    if (value.includes("'") && value.includes("$")) { problems.push(`line ${line}: ${name}'s value can't contain both ' and $`); return; }
    if (value.length > 8192) { problems.push(`line ${line}: ${name}'s value is longer than 8192 characters`); return; }
    byName.set(name, { name, value, secret: looksSecret(name, value), line });
  });
  const vars = [...byName.values()];
  if (vars.length > MAX_PASTE) problems.push(`at most ${MAX_PASTE} variables at a time (got ${vars.length})`);
  return { vars, problems };
}
