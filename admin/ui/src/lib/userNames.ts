/** Why a new username would be refused, or null. The server has the last word (authn's _names.py). */
export const usernameProblem = (name: string) =>
  /[^a-z0-9._-]/i.test(name) ? "Only a-z, numbers and - . _"
    : /^[._-]|[._-]$/.test(name) ? "Start and end with a letter or a number."
    : name.length > 32 ? "32 characters at most." : null;

/** The same for an email, which may have a + before the @. */
export const emailProblem = (email: string) => {
  const at = email.indexOf("@");
  const [name, domain] = at < 0 ? [email, ""] : [email.slice(0, at), email.slice(at + 1)];
  if (/[^a-z0-9._+-]/i.test(name)) return "Before the @: only a-z, numbers and - . _ +";
  if (/[^a-z0-9.-]/i.test(domain)) return "After the @: only a-z, numbers, - and .";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? null : "Not a valid email address.";
};
