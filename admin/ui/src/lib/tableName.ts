/* The name of a new table, which is also its file's name: small letters, digits and "_", no spaces. The server holds a
   new file to the same rule (schema_api._require_plain_name). */

/** The most characters a table name may have (PostgreSQL's limit). */
export const MAX_TABLE_NAME = 63;

/** What the name box shows while someone types: "Leave Policy" → "leave_policy". Only a system table keeps a "_" in front. */
export function typedTableName(raw: string, system: boolean): string {
  const name = raw.replace(/^\s+/, "").toLowerCase().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]/g, "");
  return name.replace(/^_+/, system ? "_" : "");
}

/** The name that will be used: what was typed, without a "_" left at the end. */
export const finalTableName = (typed: string, system: boolean) => typedTableName(typed, system).replace(/_+$/, "");

/** Why a name can't be used, or null. An empty name is not an error yet. */
export function tableNameError(name: string): string | null {
  if (!name) return null;
  if (!/^_?[a-z]/.test(name)) return "Start with a letter.";
  if (name.length > MAX_TABLE_NAME) return `At most ${MAX_TABLE_NAME} characters.`;
  return null;
}
