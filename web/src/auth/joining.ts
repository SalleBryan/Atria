/**
 * The hospital a new patient was sent to by a join link, /join/<code>
 * (ADR 0049), for as long as the tab is open.
 *
 * Kept past the page itself so that signing up again from the code page or the
 * sign-in page still joins that hospital. It ends when somebody signs in.
 */

const KEY = "atria.joining";

export const joining = {
  begin(code: string): void {
    try {
      window.sessionStorage.setItem(KEY, code);
    } catch {
      // Without storage, the address alone says which hospital it is.
    }
  },
  end(): void {
    try {
      window.sessionStorage.removeItem(KEY);
    } catch {
      // Nothing was kept.
    }
  },
  /** Where creating an account starts for this tab. */
  path(): string {
    try {
      const code = window.sessionStorage.getItem(KEY);
      return code ? `/join/${encodeURIComponent(code)}` : "/create-account";
    } catch {
      return "/create-account";
    }
  },
};
