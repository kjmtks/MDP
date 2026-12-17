// In-app navigation to/from the full-screen Settings overlay. Uses the hash so
// AppRouter (which listens to `hashchange`) re-renders, and it survives reloads.
// `section` opens that section (`#/settings?section=aiRunner`); anything else — a click
// event passed by `onClick={openSettings}` — opens the first one.
export const openSettings = (section?: unknown) => {
  window.location.hash = typeof section === 'string' && section ? `#/settings?section=${encodeURIComponent(section)}` : '#/settings';
};
/** The section the hash asks for, if any. */
export const settingsSectionFromHash = (): string | null => {
  const m = /[?&]section=([^&]+)/.exec(window.location.hash);
  return m ? decodeURIComponent(m[1]) : null;
};
export const closeSettings = () => { window.location.hash = '#/'; };
