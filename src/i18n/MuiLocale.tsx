// The words MUI's own parts show (an Autocomplete's "No options" / "Clear", an Alert's close
// button), in the UI language. The theme is otherwise MUI's default, as without a provider —
// the provider is always there, so a language change never remounts the app.
import { useMemo, type ReactNode } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { jaJP } from '@mui/material/locale';
import { useLang } from './index';

export function MuiLocale({ children }: { children: ReactNode }) {
  const lang = useLang();
  const theme = useMemo(() => (lang === 'ja' ? createTheme({}, jaJP) : createTheme()), [lang]);
  return <ThemeProvider theme={theme}>{children}</ThemeProvider>;
}
