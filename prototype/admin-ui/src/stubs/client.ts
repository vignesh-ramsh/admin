/* Stand-in for admin/ui/src/api/client.ts, used ONLY by the real
   ThemeContext.tsx (see vite.config.ts). The production module persists
   the picked preset to `_users.theme` via POST /me/theme; the prototype
   has no backend, so the call resolves locally. localStorage persistence
   inside ThemeContext itself is untouched. */
export function setMyTheme(theme: string): Promise<{ ok: true; theme: string }> {
  return Promise.resolve({ ok: true, theme });
}
