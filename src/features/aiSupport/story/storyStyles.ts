/** The Story section's MUI pieces in the app's colours. */
// MUI's own colours are a light theme's: every field and menu takes the app's
export const storyFieldSx = {
  '& .MuiInputBase-root': { fontSize: 12.5, py: 0.5, color: 'var(--app-text)' },
  '& .MuiInputBase-input': { color: 'var(--app-text)' },
  '& .MuiInputBase-input::placeholder': { color: 'var(--app-text-disabled)', opacity: 1 },
  '& textarea': { lineHeight: 1.45 },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
  '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-strong)' },
};
export const storySelectSx = {
  fontSize: 12, color: 'var(--app-text-secondary)',
  '& .MuiSelect-select': { py: 0.3 },
  '& .MuiSelect-icon': { color: 'var(--app-text-muted)' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
  '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-strong)' },
  '&.Mui-disabled .MuiSelect-select': { WebkitTextFillColor: 'var(--app-text-disabled)' },
};
/** The menu of a Select / Menu in the app's colours. */
export const storyMenuPaper = { sx: { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text-secondary)', backgroundImage: 'none', border: '1px solid var(--app-border-strong)', '& .MuiMenuItem-root:hover': { bgcolor: 'var(--app-bg-hover)' }, '& .MuiMenuItem-root.Mui-disabled': { opacity: 0.6 } } };
