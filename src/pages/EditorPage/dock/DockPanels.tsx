import React, { useState, useMemo, useRef, useEffect, useCallback, lazy, Suspense } from 'react';
import type { ViewUpdate } from '@uiw/react-codemirror';
import { Box, Typography, Button, IconButton, Tooltip, Stack, List, ListItem, ListItemButton, ListItemText, ListSubheader, Divider, Menu, MenuItem, ListItemIcon, TextField, InputAdornment, CircularProgress } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import EditIcon from '@mui/icons-material/Edit';
import CloseIcon from '@mui/icons-material/Close';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import ClearAllIcon from '@mui/icons-material/ClearAll';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import CachedIcon from '@mui/icons-material/Cached';
import SmartphoneIcon from '@mui/icons-material/Smartphone';
import DevicesIcon from '@mui/icons-material/Devices';
import PresentToAllIcon from '@mui/icons-material/PresentToAll';
import BrandingWatermarkIcon from '@mui/icons-material/BrandingWatermark';
import RecordVoiceOverIcon from '@mui/icons-material/RecordVoiceOver';
import SmartDisplayIcon from '@mui/icons-material/SmartDisplay';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PrintIcon from '@mui/icons-material/Print';
import ImageIcon from '@mui/icons-material/Image';
import MovieIcon from '@mui/icons-material/Movie';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import SlideshowIcon from '@mui/icons-material/Slideshow';
import GridViewIcon from '@mui/icons-material/GridView';
import ControlCameraIcon from '@mui/icons-material/ControlCamera';
import GridOnIcon from '@mui/icons-material/GridOn';
import SyncIcon from '@mui/icons-material/Sync';
import SyncDisabledIcon from '@mui/icons-material/SyncDisabled';
import RefreshIcon from '@mui/icons-material/Refresh';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import CheckBoxIcon from '@mui/icons-material/CheckBox';
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank';
import CenterFocusStrongIcon from '@mui/icons-material/CenterFocusStrong';
import CenterFocusWeakIcon from '@mui/icons-material/CenterFocusWeak';
import DrawIcon from '@mui/icons-material/Draw';
import type { IDockviewPanelProps, IDockviewPanelHeaderProps } from 'dockview';

import { darkMenuSlotProps } from './darkMenu';
import { setInkTool, useInkTool } from '../../../features/focus/inkTool';

import { Table, TableBody, TableRow, TableCell, Dialog, DialogTitle, DialogContent, DialogActions, ToggleButtonGroup, ToggleButton, Chip, Popover, Autocomplete } from '@mui/material';
import VisibilityIcon from '@mui/icons-material/Visibility';
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import InputIcon from '@mui/icons-material/Input';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import BrokenImageIcon from '@mui/icons-material/BrokenImage';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import CollectionsBookmarkOutlinedIcon from '@mui/icons-material/CollectionsBookmarkOutlined';
import AccountTreeIcon from '@mui/icons-material/AccountTree';

import { Sidebar } from '../../../features/fileTree/components/Sidebar';
import { EditorPanel } from '../../../features/editor/components/EditorPanel';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { isInGitLink } from '../../../features/fileTree/gitLinkPaths';
import { GitReadOnlyBar } from '../../../features/fileTree/components/GitReadOnlyBar';
import { SlideView } from '../../../features/slide/components/SlideView';
import { outlineOf } from '../../../features/focus/focusCheck';
import type { FocusOutlineItem } from '../../../features/focus/focusStyles';
import { ErrorBoundary } from '../../../components/ErrorBoundary';
import { PdfView } from '../../../features/pdf/PdfView';
// a knowledge graph (.kg.json) drawn as its map: the Story's map and inspector, loaded when one is opened
const KnowledgeGraphView = lazy(() => import('../../../features/aiSupport/story/KnowledgeGraphView'));
import { SlideScaler } from '../../../features/slide/components/SlideScaler';
import { SlideControls } from '../../../features/drawing/components/SlideControls';
import { useSidebar, usePreview, useEditor, useSnippets, useImages, useHeaderActions } from './DockContext';
import type { EditorSharedProps } from './DockContext';
import type { OpenTab } from '../../../features/fileTree/hooks/useFileManager';
import type { ImageEntry } from '../../../features/images/imageRegistry';
import { compressImageToBase64 } from '../../../utils/imageUtils';


import { isElectron } from '../../../api/apiClient';
import { useSlideCopyMenu } from '../../../features/review/useSlideCopyMenu';
import type { SlidePick } from '../../../features/review/slideReference';
import { ReviewPins } from '../../../features/review/ReviewPins';
import { ReviewCommentDialog } from '../../../features/review/ReviewCommentDialog';
import { REVIEW_SHOW_EVENT } from '../../../features/review/useDeckReview';
import { slideLabel } from '../../../features/review/reviewPlace';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { showAiPanel } from './dockShared';
import { AiPanelsMenu } from '../../../features/aiSupport/AiPanelsMenu';
import { setPersonaShown, useSlideLayer } from '../../../features/review/reviewPinsStore';
import { SlideRemarks } from '../../../features/aiSupport/checks/RemarkPins';
import { remarkKind, type SlideRemark } from '../../../features/aiSupport/checks/checkTypes';
import { N_, t, tc, useLang, type Lang } from '../../../i18n';

const toolbarSx = {
  display: 'flex', alignItems: 'center', gap: 0.5, px: 0.5, py: 0.25,
  bgcolor: 'var(--app-bg-editor)', borderBottom: '1px solid var(--app-border)', flexShrink: 0,
};
const toolBtnSx = { color: 'var(--app-text-muted)', '&:hover': { color: 'var(--app-text-strong)' }, '&.Mui-disabled': { color: 'var(--app-text-disabled)' } };

export const ExplorerPanel: React.FC = () => {
  useLang();
  const sidebar = useSidebar();
  const h = useHeaderActions();
  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'var(--app-bg-panel)' }}>
      {h.onOpenFolder && (
        <Box sx={toolbarSx}>
          <Tooltip title={t('Open Folder')}><IconButton size="small" sx={toolBtnSx} onClick={h.onOpenFolder}><FolderOpenIcon fontSize="small" /></IconButton></Tooltip>
        </Box>
      )}
      <Box sx={{ flex: 1, minHeight: 0 }}>
        <Sidebar {...sidebar} section="files" />
      </Box>
    </Box>
  );
};

export const ThumbnailsPanel: React.FC = () => {
  const sidebar = useSidebar();
  return <Sidebar {...sidebar} section="thumbnail" />;
};

export const BookmarksPanel: React.FC = () => {
  const sidebar = useSidebar();
  return <Sidebar {...sidebar} section="bookmarks" />;
};

/** The categories of the official modules and effects (their <category>) and the fallback for a
 *  module without one, marked for the dictionary. A snippet's category, name and description are
 *  shown through the dictionary — the built-in snippets' words are keys (public/default-snippets.json,
 *  read by scripts/i18n-check.cjs); a workspace's own words have no entry and stay as written. */
const SNIPPET_CATEGORIES: readonly string[] = [
  N_('Math'), N_('Layout'), N_('UI Parts'), N_('Presentation UI'), N_('Transitions'), N_('Diagrams'),
  N_('Builds'), N_('Data'), N_('Structure'), N_('Education'), N_('Content'), N_('Media'),
  N_('Interactive'), N_('Diagram'), N_('Shapes'), N_('Custom Modules'),
];
void SNIPPET_CATEGORIES; // only marks the words for the dictionary
// `lang` from useLang(): the memo that searches the words lists it
const shown = (lang: Lang, s: string | undefined, custom?: boolean): string => {
  void lang;
  return !s || custom ? s || '' : tc('snippet', s);
};

export const SnippetsPanel: React.FC = () => {
  const lang = useLang();
  const { snippets, onInsertText } = useSnippets();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    // AND search: every whitespace-separated term must match (across label,
    // description, category).
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return snippets;
    return snippets
      .map((section) => ({
        ...section,
        items: section.items.filter((item) => {
          const hay = [item.label, item.description || '', section.category, shown(lang, item.label, item.isCustom), shown(lang, item.description, item.isCustom), shown(lang, section.category)].join(' ').toLowerCase();
          return terms.every((t) => hay.includes(t));
        }),
      }))
      .filter((section) => section.items.length > 0);
  }, [snippets, query, lang]);

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'var(--app-bg-panel)' }}>
      <Box sx={{ p: 0.75, borderBottom: '1px solid var(--app-border)' }}>
        <TextField
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('Search snippets…')}
          size="small"
          fullWidth
          variant="outlined"
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'var(--app-text-disabled)' }} /></InputAdornment>
              ),
              sx: { color: 'var(--app-text-secondary)', fontSize: '0.8rem', bgcolor: 'var(--app-bg-editor)', '& fieldset': { borderColor: 'var(--app-border-subtle)' }, '&:hover fieldset': { borderColor: 'var(--app-border-strong)' } },
            },
          }}
        />
      </Box>
      <Box sx={{ flex: 1, overflowY: 'auto' }}>
        {filtered.length === 0 ? (
          <Typography variant="body2" sx={{ color: 'var(--app-text-disabled)', textAlign: 'center', p: 2 }}>{t('No matching snippets.')}</Typography>
        ) : (
        <List subheader={<li />} sx={{ p: 0 }}>
          {filtered.map((section) => (
            <li key={section.category}>
              <Box component="ul" sx={{ p: 0, m: 0 }}>
                <ListSubheader sx={{ bgcolor: 'var(--app-bg-editor)', color: 'var(--app-text-secondary)', lineHeight: '30px', fontWeight: 'bold', borderBottom: '1px solid var(--app-border)' }}>
                  {shown(lang, section.category)}
                </ListSubheader>
                {section.items.map((item) => (
                  <ListItem key={item.label} disablePadding>
                    <ListItemButton onClick={() => onInsertText(item.text)} sx={{ py: 0.5, '&:hover': { bgcolor: 'var(--app-bg-hover)' } }}>
                      {item.icon && (
                        <div style={{ marginRight: '8px', display: 'flex', alignItems: 'center', width: '20px', height: '20px', fill: 'var(--app-text-secondary)' }} dangerouslySetInnerHTML={{ __html: item.icon }} />
                      )}
                      <ListItemText
                        primary={shown(lang, item.label, item.isCustom)}
                        slotProps={{
                          primary: { fontSize: '0.85rem', color: 'var(--app-text-secondary)', fontWeight: item.isCustom ? 'bold' : 'normal' },
                          secondary: { fontSize: '0.7rem', color: 'var(--app-text-disabled)' },
                        }}
                        secondary={shown(lang, item.description, item.isCustom) || undefined}
                      />
                    </ListItemButton>
                  </ListItem>
                ))}
                <Divider sx={{ borderColor: 'var(--app-border)' }} />
              </Box>
            </li>
          ))}
        </List>
        )}
      </Box>
    </Box>
  );
};

const isSvgValue = (value: string) =>
  value.startsWith('data:image/svg+xml') || /\.svg(\?|$)/i.test(value);

// Convert a file to an image value. SVGs (incl. drawio's editable .drawio.svg)
// are read AS-IS so the embedded XML survives; raster images are compressed.
function fileToImageValue(file: File): Promise<string> {
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }
  return compressImageToBase64(file);
}

// Extract an image from a drop / paste: an image file → data URI (SVG preserved),
// or pasted text that is an image URL / data URI.
async function imageFromTransfer(dt: DataTransfer | null): Promise<string | null> {
  if (!dt) return null;
  const files: File[] = [
    ...Array.from(dt.files || []),
    ...Array.from(dt.items || [])
      .filter((it) => it.kind === 'file')
      .map((it) => it.getAsFile())
      .filter((f): f is File => !!f),
  ];
  const imgFile = files.find((f) => f.type.startsWith('image/'));
  if (imgFile) { try { return await fileToImageValue(imgFile); } catch { return null; } }
  const text = (dt.getData('text/plain') || '').trim();
  if (/^(https?:\/\/|data:image\/)/.test(text)) return text;
  return null;
}

// True only for OS-file or image-URL drags — so Dockview tab drags (which carry
// just an empty text/plain) aren't intercepted by the Images panel drop zone.
const isImageDrag = (e: React.DragEvent) => {
  const t = e.dataTransfer?.types;
  return !!t && Array.from(t).some((x) => x === 'Files' || x === 'text/uri-list');
};

const scopeBtnSx = {
  color: 'var(--app-text-disabled)', fontSize: '0.72rem', textTransform: 'none', py: 0.4,
  '&.Mui-selected': {
    bgcolor: 'var(--app-accent)', color: 'var(--app-accent-contrast)',
    '&:hover': { bgcolor: 'color-mix(in srgb, var(--app-accent) 85%, black)' },
  },
};

const imgType = (value: string): string =>
  value.startsWith('data:') ? 'data' : /^https?:/.test(value) ? 'url' : 'path';

const imgSize = (value: string): string => {
  if (!value.startsWith('data:')) return '—';
  const b64 = value.split(',')[1] || '';
  const bytes = Math.floor((b64.length * 3) / 4);
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

// `overrides`: a file entry shadowing a library alias; `overridden`: the library entry
// this file shadows; `duplicate`: a second definition of an alias in the file (unused).
const ImageRow: React.FC<{
  entry: ImageEntry; overrides: boolean; overridden?: boolean; duplicate?: boolean; moveDisabled?: boolean; highlight: boolean; resolveThumb: (v: string) => string;
  onInsert: (alias: string) => void; onEdit: (e: ImageEntry) => void;
  onDelete: (e: ImageEntry) => void; onMove: (alias: string, to: 'file' | 'library') => void;
  onEditDrawio?: (e: ImageEntry) => void; onPreview?: (e: ImageEntry) => void;
}> = ({ entry, overrides, overridden, duplicate, moveDisabled, highlight, resolveThumb, onInsert, onEdit, onDelete, onMove, onEditDrawio, onPreview }) => {
  useLang();
  const [broken, setBroken] = useState(false);
  const [hoverEl, setHoverEl] = useState<HTMLElement | null>(null);
  const src = resolveThumb(entry.value);
  // List detail: show size for inline data, otherwise the actual path/URL (so it
  // matches the edit dialog instead of showing a meaningless "—").
  const detail = entry.value.startsWith('data:') ? `${imgType(entry.value)} · ${imgSize(entry.value)}` : entry.value;
  return (
    <TableRow sx={{ bgcolor: highlight ? 'var(--app-accent-soft)' : undefined, '&:hover': { bgcolor: 'var(--app-bg-hover)' } }}>
      <TableCell sx={{ border: 0, p: 0.5, width: 48 }}>
        <Box onMouseEnter={(e) => setHoverEl(e.currentTarget)} onMouseLeave={() => setHoverEl(null)} sx={{ width: 40, height: 40 }}>
          {broken
            ? <BrokenImageIcon sx={{ color: 'var(--app-text-disabled)', width: 40, height: 40 }} />
            : <img src={src} onError={() => setBroken(true)} alt={entry.alias}
                className="mdp-transparency-checker mdp-transparency-checker--sm"
                style={{ width: 40, height: 40, objectFit: 'contain', borderRadius: 4, cursor: 'zoom-in' }} />}
        </Box>
        {!broken && (
          <Popover open={!!hoverEl} anchorEl={hoverEl} onClose={() => setHoverEl(null)} disableRestoreFocus
            sx={{ pointerEvents: 'none' }} anchorOrigin={{ vertical: 'center', horizontal: 'right' }}
            transformOrigin={{ vertical: 'center', horizontal: 'left' }}
            slotProps={{ paper: { sx: { p: 0.5, ml: 1, bgcolor: 'var(--app-bg-editor)', border: '1px solid var(--app-border-strong)' } } }}>
            <img src={src} alt={entry.alias} className="mdp-transparency-checker"
              style={{ maxWidth: 320, maxHeight: 320, objectFit: 'contain', display: 'block' }} />
          </Popover>
        )}
      </TableCell>
      <TableCell sx={{ border: 0, p: 0.5 }}>
        <div style={{ color: 'var(--app-text)', fontSize: '0.82rem', fontWeight: 'bold', wordBreak: 'break-all' }}>{entry.alias}</div>
        <div style={{ color: 'var(--app-text-disabled)', fontSize: '0.68rem', wordBreak: 'break-all' }}>{detail}</div>
        {entry.description && <div style={{ color: 'var(--app-text-disabled)', fontSize: '0.66rem', fontStyle: 'italic', wordBreak: 'break-word' }}>{entry.description}</div>}
        {entry.tags && entry.tags.length > 0 && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.25, mt: 0.25 }}>
            {entry.tags.map((t) => (
              <Chip key={t} label={t} size="small" sx={{ height: 16, fontSize: '0.6rem', color: 'var(--app-accent)', bgcolor: 'var(--app-accent-soft)' }} />
            ))}
          </Box>
        )}
        {overrides && <Chip label={t('overrides library')} size="small" sx={{ height: 16, fontSize: '0.6rem', color: 'var(--app-warning)', bgcolor: 'var(--app-warning-soft)', mt: 0.25 }} />}
        {overridden && (
          <Tooltip title={t('This file defines the same alias — in this deck, references show the file\'s own image.')}>
            <Chip label={t('overridden in this file')} size="small" sx={{ height: 16, fontSize: '0.6rem', color: 'var(--app-warning)', bgcolor: 'var(--app-warning-soft)', mt: 0.25 }} />
          </Tooltip>
        )}
        {duplicate && (
          <Tooltip title={t('The alias is defined earlier in this file; references use the first definition. Delete this one, or give it another alias in the editor.')}>
            <Chip label={t('duplicate — not used')} size="small" sx={{ height: 16, fontSize: '0.6rem', color: 'var(--app-warning)', bgcolor: 'var(--app-warning-soft)', mt: 0.25 }} />
          </Tooltip>
        )}
      </TableCell>
      <TableCell align="right" sx={{ border: 0, p: 0.25, whiteSpace: 'nowrap', width: '1%' }}>
        {onPreview && (
          <Tooltip title={t('Preview in panel')}><IconButton size="small" sx={toolBtnSx} onClick={() => onPreview(entry)}><VisibilityIcon fontSize="small" /></IconButton></Tooltip>
        )}
        <Tooltip title={overridden ? t('Insert reference (in this deck it shows the file’s own image)') : t('Insert reference')}><IconButton size="small" sx={toolBtnSx} onClick={() => onInsert(entry.alias)}><InputIcon fontSize="small" /></IconButton></Tooltip>
        {onEditDrawio && isSvgValue(entry.value) && (
          <Tooltip title={t('Edit in drawio')}><IconButton size="small" sx={toolBtnSx} onClick={() => onEditDrawio(entry)}><AccountTreeIcon fontSize="small" /></IconButton></Tooltip>
        )}
        <Tooltip title={t('Edit')}><IconButton size="small" sx={toolBtnSx} onClick={() => onEdit(entry)}><EditIcon fontSize="small" /></IconButton></Tooltip>
        <Tooltip title={duplicate ? t('Cannot move a duplicate definition') : (moveDisabled ? t('Cannot move: this alias exists in both this file and the library') : (entry.scope === 'file' ? t('Move to library') : t('Move to file')))}>
          <span><IconButton size="small" sx={toolBtnSx} disabled={moveDisabled} onClick={() => onMove(entry.alias, entry.scope === 'file' ? 'library' : 'file')}><SwapHorizIcon fontSize="small" /></IconButton></span>
        </Tooltip>
        <Tooltip title={t('Delete')}><IconButton size="small" sx={toolBtnSx} onClick={() => onDelete(entry)}><DeleteOutlineIcon fontSize="small" /></IconButton></Tooltip>
      </TableCell>
    </TableRow>
  );
};

export const ImagesPanel: React.FC = () => {
  useLang();
  const img = useImages();
  const [dialog, setDialog] = useState<null | { mode: 'add' | 'edit'; scope: 'file' | 'library'; alias: string; value: string; description: string; tags: string[]; nth?: number }>(null);
  const [dragOver, setDragOver] = useState(false);
  const [query, setQuery] = useState('');
  const panelFocused = useRef(false);

  const libAliases = useMemo(() => new Set(img.libraryImages.map((e) => e.alias)), [img.libraryImages]);
  const fileAliases = useMemo(() => new Set(img.fileImages.map((e) => e.alias)), [img.fileImages]);
  // All tags across file + library, for the dialog's tag autocomplete suggestions.
  const allTags = useMemo(
    () => Array.from(new Set([...img.fileImages, ...img.libraryImages].flatMap((e) => e.tags || []))).sort(),
    [img.fileImages, img.libraryImages],
  );

  // Filter an entry by the search query against alias, description and tags.
  // AND search: every whitespace-separated term must match somewhere.
  const matchesQuery = (e: ImageEntry) => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return true;
    const hay = `${e.alias} ${e.description || ''} ${(e.tags || []).join(' ')}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  };

  const openAddWithValue = (value: string) => setDialog({ mode: 'add', scope: 'file', alias: '', value, description: '', tags: [] });

  // Paste an image / image-URL anywhere on the (focused) panel → open the Add
  // dialog pre-filled. Ignored while a field is focused or the dialog is open.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!panelFocused.current || dialog) return;
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
      imageFromTransfer(e.clipboardData).then((v) => { if (v) openAddWithValue(v); });
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [dialog]);

  // Receive the SVG of a diagram created via "Create with drawio" → fill the dialog.
  useEffect(() => {
    const onResult = (e: Event) => {
      const value = (e as CustomEvent).detail?.value as string | undefined;
      if (value) setDialog((d) => (d ? { ...d, value } : { mode: 'add', scope: 'file', alias: '', value, description: '', tags: [] }));
    };
    window.addEventListener('mdp-drawio-image-result', onResult);
    return () => window.removeEventListener('mdp-drawio-image-result', onResult);
  }, []);

  // The editor's @image [edit] widget requested the edit dialog for an alias.
  useEffect(() => {
    const req = img.editRequest;
    if (!req) return;
    const entry = img.fileImages.find((e) => e.alias === req.alias && (e.nth ?? 0) === (req.nth ?? 0))
      || [...img.fileImages, ...img.libraryImages].find((e) => e.alias === req.alias);
    img.onEditHandled?.();
    if (entry) queueMicrotask(() => setDialog({ mode: 'edit', scope: entry.scope, alias: entry.alias, value: entry.value, description: entry.description || '', tags: entry.tags || [], nth: entry.nth }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img.editRequest]);

  const submit = () => {
    if (!dialog) return;
    const alias = dialog.alias.trim();
    const value = dialog.value.trim();
    if (!alias || !value) return;
    const description = dialog.description.trim();
    const tags = dialog.tags.map((t) => t.trim()).filter(Boolean);
    if (dialog.mode === 'add' && dialog.scope === 'file' && fileAliases.has(alias)) return; // a second definition would not be used
    if (dialog.mode === 'add') img.onAddImage(dialog.scope, alias, value, description, tags);
    else img.onEditImage(dialog.scope, alias, value, description, tags, dialog.nth);
    setDialog(null);
  };

  const onUpload = async (file?: File) => {
    if (!file || !dialog) return;
    try { const data = await fileToImageValue(file); setDialog((d) => (d ? { ...d, value: data } : d)); } catch { /* ignore */ }
  };

  const renderSection = (title: string, entries: ImageEntry[], scope: 'file' | 'library') => {
    const visible = entries.map((e, i) => ({ e, i })).filter(({ e }) => matchesQuery(e));
    return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', bgcolor: 'var(--app-bg-editor)', px: 1, py: 0.25, borderBottom: '1px solid var(--app-border)', position: 'sticky', top: 0, zIndex: 1 }}>
        <Typography sx={{ color: 'var(--app-text-secondary)', fontSize: '0.75rem', fontWeight: 'bold' }}>{title} ({query ? `${visible.length}/${entries.length}` : entries.length})</Typography>
        <Tooltip title={scope === 'file' ? t('Add image to this file') : t('Add image to shared library')}>
          <IconButton size="small" sx={toolBtnSx} onClick={() => setDialog({ mode: 'add', scope, alias: '', value: '', description: '', tags: [] })}><AddPhotoAlternateIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Box>
      {visible.length === 0
        ? <Typography sx={{ color: 'var(--app-text-disabled)', fontSize: '0.72rem', p: 1 }}>{query ? t('No matching images.') : t('No images.')}</Typography>
        : (
          <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={{ minWidth: 360 }}><TableBody>
            {visible.map(({ e, i }) => (
              <ImageRow key={`${e.alias}#${i}`} entry={e} overrides={scope === 'file' && !e.nth && libAliases.has(e.alias)}
                overridden={scope === 'library' && fileAliases.has(e.alias)} duplicate={scope === 'file' && !!e.nth}
                moveDisabled={scope === 'file' ? (!!e.nth || libAliases.has(e.alias)) : fileAliases.has(e.alias)} highlight={img.focusAlias === e.alias}
                resolveThumb={img.resolveThumb} onInsert={img.onInsertReference} onPreview={img.onPreview}
                onEdit={(en) => setDialog({ mode: 'edit', scope: en.scope, alias: en.alias, value: en.value, description: en.description || '', tags: en.tags || [], nth: en.nth })}
                onDelete={(en) => img.onDeleteImage(en.scope, en.alias, en.nth)} onMove={img.onMove} onEditDrawio={img.onEditDrawio} />
            ))}
          </TableBody></Table>
          </Box>
        )}
    </Box>
    );
  };

  const dialogIsData = !!dialog && dialog.value.startsWith('data:');
  // Adding an alias that already exists: in this file → refused (the first definition
  // would stay in use); in the library → it replaces that image; in the other place →
  // which image this deck will show.
  const aliasNote = ((): null | { text: string; block?: boolean; replaces?: boolean } => {
    if (!dialog || dialog.mode !== 'add') return null;
    const a = dialog.alias.trim();
    if (!a) return null;
    const inFile = fileAliases.has(a), inLib = libAliases.has(a);
    if (dialog.scope === 'file') {
      if (inFile) return { block: true, text: t('“{alias}” is already defined in this file — edit that one, or choose another alias.', { alias: a }) };
      if (inLib) return { text: t('The shared library also has “{alias}”. This deck will show the image added here.', { alias: a }) };
    } else {
      if (inLib) return { replaces: true, text: t('“{alias}” is already in the shared library — this replaces its image.', { alias: a }) };
      if (inFile) return { text: t('This file defines “{alias}” too — this deck keeps showing its own; other decks get this one.', { alias: a }) };
    }
    return null;
  })();

  return (
    <Box tabIndex={0}
      onFocus={() => { panelFocused.current = true; }}
      onBlur={() => { panelFocused.current = false; }}
      onDragOver={(e) => { if (!isImageDrag(e)) return; e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { if (!isImageDrag(e)) return; e.preventDefault(); setDragOver(false); imageFromTransfer(e.dataTransfer).then((v) => { if (v) openAddWithValue(v); }); }}
      sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'var(--app-bg-panel)', overflowY: 'auto', outline: 'none', position: 'relative', ...(dragOver ? { boxShadow: 'inset 0 0 0 2px var(--app-accent)' } : {}) }}>
      <Box sx={{ p: 0.75, borderBottom: '1px solid var(--app-border)', position: 'sticky', top: 0, zIndex: 2, bgcolor: 'var(--app-bg-panel)' }}>
        <TextField value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search name / description / tag…')}
          size="small" fullWidth variant="outlined"
          slotProps={{ input: {
            startAdornment: (<InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'var(--app-text-disabled)' }} /></InputAdornment>),
            sx: { color: 'var(--app-text-secondary)', fontSize: '0.8rem', bgcolor: 'var(--app-bg-editor)', '& fieldset': { borderColor: 'var(--app-border-subtle)' }, '&:hover fieldset': { borderColor: 'var(--app-border-strong)' } },
          } }} />
      </Box>
      {renderSection(t('In this file'), img.fileImages, 'file')}
      {renderSection(t('Shared library'), img.libraryImages, 'library')}
      <Typography sx={{ color: 'var(--app-text-disabled)', fontSize: '0.66rem', textAlign: 'center', p: 1 }}>
        {t('Drop or paste an image / image URL here to add it.')}
      </Typography>

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="xs" fullWidth
        slotProps={{ paper: { sx: { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text-secondary)', backgroundImage: 'none' } } }}>
        <DialogTitle sx={{ fontSize: '0.95rem' }}>{dialog?.mode === 'add' ? t('Add image') : t('Edit “{alias}”', { alias: dialog?.alias })}</DialogTitle>
        <DialogContent
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); imageFromTransfer(e.dataTransfer).then((v) => { if (v) setDialog((d) => (d ? { ...d, value: v } : d)); }); }}
          onPaste={(e) => {
            const items = Array.from(e.clipboardData?.items || []);
            if (items.some((it) => it.kind === 'file' && it.type.startsWith('image/'))) {
              e.preventDefault();
              imageFromTransfer(e.clipboardData).then((v) => { if (v) setDialog((d) => (d ? { ...d, value: v } : d)); });
            }
          }}>
          <Stack spacing={1.5} sx={{ pt: 0.5 }}>
            {dialog?.mode === 'add' && (
              <Box>
                <Typography sx={{ color: 'var(--app-text-disabled)', fontSize: '0.72rem', mb: 0.5 }}>{t('Where to store this image')}</Typography>
                <ToggleButtonGroup exclusive fullWidth size="small" value={dialog?.scope}
                  onChange={(_e, v) => v && setDialog((d) => (d ? { ...d, scope: v } : d))}>
                  <ToggleButton value="file" sx={scopeBtnSx}><InsertDriveFileOutlinedIcon fontSize="small" sx={{ mr: 0.5 }} />{t('This file')}</ToggleButton>
                  <ToggleButton value="library" sx={scopeBtnSx}><CollectionsBookmarkOutlinedIcon fontSize="small" sx={{ mr: 0.5 }} />{t('Shared library')}</ToggleButton>
                </ToggleButtonGroup>
                <Typography sx={{ color: 'var(--app-text-disabled)', fontSize: '0.66rem', mt: 0.5 }}>
                  {dialog?.scope === 'file' ? t('Embedded in this deck — travels with the file.') : t('Reusable across decks — saved under .mdp/images/.')}
                </Typography>
              </Box>
            )}
            <Box>
              <TextField label={t('Alias')} size="small" fullWidth value={dialog?.alias || ''} disabled={dialog?.mode === 'edit'}
                onChange={(e) => setDialog((d) => (d ? { ...d, alias: e.target.value.replace(/[^\w-]/g, '') } : d))}
                variant="outlined"
                slotProps={{
                  inputLabel: { sx: { color: 'var(--app-text-disabled)', '&.Mui-disabled': { color: 'var(--app-text-disabled)' } } },
                  input: { sx: { color: 'var(--app-text-secondary)', '& .MuiInputBase-input.Mui-disabled': { WebkitTextFillColor: 'var(--app-text-disabled)' } } },
                }} />
              <Typography sx={{ color: 'var(--app-text-disabled)', fontSize: '0.68rem', mt: 0.4, ml: 0.25 }}>
                {t('Reference as ![alt](@alias)')}
              </Typography>
              {aliasNote && (
                <Typography sx={{ color: 'var(--app-warning)', fontSize: '0.68rem', mt: 0.4, ml: 0.25 }}>
                  {aliasNote.text}
                </Typography>
              )}
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              {dialog?.value
                ? <img src={img.resolveThumb(dialog.value)} alt={t('preview')} className="mdp-transparency-checker mdp-transparency-checker--sm"
                    style={{ width: 48, height: 48, objectFit: 'contain', borderRadius: 4 }} />
                : <Box sx={{ width: 48, height: 48, bgcolor: 'var(--app-bg-editor)', borderRadius: 1 }} />}
              <Button component="label" size="small" startIcon={<UploadFileIcon />} sx={{ color: 'var(--app-accent)' }}>
                {t('Upload')}
                <input hidden type="file" accept="image/*" onChange={(e) => onUpload(e.target.files?.[0])} />
              </Button>
              <Button size="small" startIcon={<AccountTreeIcon />} sx={{ color: 'var(--app-accent)' }}
                onClick={() => window.dispatchEvent(new CustomEvent('mdp-open-drawio-for-image', { detail: { value: dialog?.value || '' } }))}>
                {t('Diagram')}
              </Button>
            </Box>
            <TextField label={t('…or URL / path')} size="small" value={dialogIsData ? '' : (dialog?.value || '')}
              placeholder={dialogIsData ? t('Using uploaded image data') : t('https://… or relative/path.png')}
              onChange={(e) => setDialog((d) => (d ? { ...d, value: e.target.value } : d))}
              variant="outlined"
              slotProps={{ inputLabel: { sx: { color: 'var(--app-text-disabled)' } }, input: { sx: { color: 'var(--app-text-secondary)' } } }} />
            <TextField label={t('Description (optional)')} size="small" value={dialog?.description || ''}
              onChange={(e) => setDialog((d) => (d ? { ...d, description: e.target.value } : d))}
              multiline maxRows={3} variant="outlined"
              slotProps={{ inputLabel: { sx: { color: 'var(--app-text-disabled)' } }, input: { sx: { color: 'var(--app-text-secondary)' } } }} />
            {(
              <Autocomplete multiple freeSolo size="small" options={allTags} value={dialog?.tags || []}
                onChange={(_e, v) => setDialog((d) => (d ? { ...d, tags: v as string[] } : d))}
                renderTags={(value, getTagProps) => value.map((option, index) => (
                  <Chip {...getTagProps({ index })} key={option} label={option} size="small"
                    sx={{ color: 'var(--app-accent)', bgcolor: 'var(--app-accent-soft)' }} />
                ))}
                renderInput={(params) => (
                  <TextField {...params} label={t('Tags (optional)')} placeholder={t('Add tag + Enter')} variant="outlined"
                    slotProps={{ inputLabel: { sx: { color: 'var(--app-text-disabled)' } } }} sx={{ '& .MuiInputBase-input': { color: 'var(--app-text-secondary)' } }} />
                )} />
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(null)} sx={{ color: 'var(--app-text-muted)' }}>{t('Cancel')}</Button>
          <Button onClick={submit} disabled={!dialog?.alias.trim() || !dialog?.value.trim() || !!aliasNote?.block} variant="contained">
            {dialog?.mode === 'add' ? (aliasNote?.replaces ? t('Replace') : t('Add')) : t('Save')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

// The preview's focus marks (remembered per computer): every focus cue's target on
// the slide outlined and numbered in script order, and what is not found listed.
// The preview only — never the slideshow or an export.
const FOCUS_MARKS_KEY = 'mdp.preview.focusTargets';
// The review's pins on the previewed slide are shown or not by the switch in the AI
// Support panel (reviewPinsStore). A card clicked there still flashes its place.
const REVIEW_FLASH_MS = 2600;
// The edit-layout mode's "add ink" menu: the shape the next drawing on the slide makes.
const INK_TOOLS: [string, string, string][] = [
  ['arrow', '→', N_('Arrow — press where it starts, release on what it points at')],
  ['line', '—', N_('Line (no head)')],
  ['circle', '◯', N_('Circle — click a place')],
  ['box', '▭', N_('Box')],
  ['underline', '＿', N_('Underline')],
  ['cross', '✕', N_('Cross out')],
  ['check', '✓', N_('Check mark')],
  ['bracket', '〕', N_('Bracket')],
];
// The shape's name in "Drawing a new … on the slide" (English: the shape's own id).
const INK_SHAPE_NAMES: Record<string, string> = {
  arrow: N_('arrow'), line: N_('line'), circle: N_('circle'), box: N_('box'),
  underline: N_('underline'), cross: N_('cross'), check: N_('check'), bracket: N_('bracket'),
};
const HAS_CUE = /\[\[\s*(?:look|mark|clear|ink)\s*(?::|\]\])/i;

export const PreviewPanel: React.FC = () => {
  useLang();
  const p = usePreview();
  const h = useHeaderActions();
  const [exportAnchor, setExportAnchor] = useState<null | HTMLElement>(null);
  const [inkMenu, setInkMenu] = useState<null | HTMLElement>(null);
  const inkTool = useInkTool();
  // Right-click on the slide (view mode): a comment kept beside the deck, or a
  // reference / a picture for the AI's chat.
  const [commentFor, setCommentFor] = useState<SlidePick | null>(null);
  const copyMenu = useSlideCopyMenu(p.copySlide, p.mode === 'view' && !p.manipulate.enabled, p.review ? setCommentFor : undefined);
  const [slideBox, setSlideBox] = useState<HTMLDivElement | null>(null);
  const commentDraft = useMemo(() => {
    if (!commentFor || !p.review) return null;
    const f = p.review.facts[commentFor.index];
    return {
      slideLabel: `${slideLabel(commentFor.index + 1, f)}${f?.heading ? ` — ${f.heading}` : ''}`,
      what: [commentFor.place?.target, commentFor.quote ? `「${commentFor.quote}」` : ''].filter(Boolean).join(' '),
    };
  }, [commentFor, p.review]);
  const openReview = p.review ? p.review.items.filter((x) => x.status === 'open') : [];
  // what waits for the person (a finding put off for later does not)
  const attention = openReview.filter((x) => x.decision !== 'later');
  // The Review panel (a pin clicked: at its finding).
  const showReview = (id?: string) => showAiPanel('review', id ? { focusId: id } : {});
  // The AI button: a menu of the panels for working with an AI.
  const [aiMenu, setAiMenu] = useState<null | HTMLElement>(null);
  // what is pinned on the slide: the person's comments, the AI review, the personas' remarks
  // (the switches of "On the slide" in the AI menu)
  const layer = useSlideLayer();
  // a persona's remark answered: the person's own comment at the same place, quoting it
  const [replyFor, setReplyFor] = useState<SlideRemark | null>(null);
  const replyDraft = useMemo(() => {
    if (!replyFor || !p.review) return null;
    const f = p.review.facts[replyFor.slide - 1];
    return {
      slideLabel: `${slideLabel(replyFor.slide, f)}${f?.heading ? ` — ${f.heading}` : ''}`,
      what: `${replyFor.title || replyFor.persona} (${remarkKind(replyFor.check, replyFor.kind).label}): ${replyFor.line}${replyFor.quote ? ` › 「${replyFor.quote}」` : ''}`,
    };
  }, [replyFor, p.review]);
  // a card clicked in the Review panel: its place flashes for a moment (the panel has
  // moved the preview to its slide)
  const [reviewFlash, setReviewFlash] = useState<string | null>(null);
  useEffect(() => {
    let timer = 0;
    const onShow = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      window.clearTimeout(timer);
      setReviewFlash(id);
      timer = window.setTimeout(() => setReviewFlash(null), REVIEW_FLASH_MS);
    };
    window.addEventListener(REVIEW_SHOW_EVENT, onShow);
    return () => { window.removeEventListener(REVIEW_SHOW_EVENT, onShow); window.clearTimeout(timer); };
  }, []);
  /** The items whose pins go on slide `index`: its open ones (when the pins are on)
   *  and the one whose card was just clicked (whatever its status). */
  const pinsOf = (index: number) => {
    const here = openReview.filter((x) => x.slide === index + 1 && (x.by === 'human' ? layer.mine : layer.ai));
    const flashed = reviewFlash && p.review ? p.review.items.find((x) => x.id === reviewFlash && x.slide === index + 1) : undefined;
    return flashed && !here.some((x) => x.id === flashed.id) ? [...here, flashed] : here;
  };
  // the previewed slide's review pins, one array while they stay the same (the remark pins keep clear of them)
  const reviewHere = pinsOf(p.currentSlideIndex);
  const reviewHereKey = reviewHere.map((x) => `${x.id}:${x.status}:${x.at.target ?? ''}:${x.at.quote ?? ''}`).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by what the pins show
  const reviewHereStable = useMemo(() => reviewHere, [reviewHereKey]);
  const [focusMarks, setFocusMarks] = useState(() => { try { return localStorage.getItem(FOCUS_MARKS_KEY) === '1'; } catch { return false; } });
  const toggleFocusMarks = () => setFocusMarks((on) => {
    try { localStorage.setItem(FOCUS_MARKS_KEY, on ? '0' : '1'); } catch { /* not remembered */ }
    return !on;
  });
  const deckHasCues = useMemo(() => p.slides.some((sl) => HAS_CUE.test(sl.raw || '')), [p.slides]);
  const currentRaw = p.slides[p.currentSlideIndex]?.raw || '';
  const focusOutline = useMemo((): FocusOutlineItem[] | null => {
    if (!focusMarks || !deckHasCues) return null;
    const items = outlineOf(currentRaw);
    return items.length ? items : null;
  }, [focusMarks, deckHasCues, currentRaw]);

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* wraps when the preview is narrow (Story beside it): a button cut off could not be pressed */}
      <Stack direction="row" sx={{ ...toolbarSx, flexWrap: 'wrap', rowGap: 0.25 }} spacing={0.25} useFlexGap>
        { isElectron() ? ( <></> ) : (
          <Tooltip title={t('Switch to Remote Mode')}><IconButton size="small" sx={toolBtnSx} onClick={h.onSwitchToRemote}><SmartphoneIcon fontSize="small" /></IconButton></Tooltip>
        ) }
        <Tooltip title={t('Connect Remote')}><IconButton size="small" sx={toolBtnSx} onClick={h.onOpenConnectDialog}><DevicesIcon fontSize="small" /></IconButton></Tooltip>
        <Tooltip title={p.livePreview ? t('Live preview on — click to pause auto-parsing while typing') : t('Live preview paused — edits are not parsed until you apply')}>
          <span><IconButton size="small" sx={{ ...toolBtnSx, color: p.livePreview ? 'var(--app-accent)' : 'var(--app-warning)' }} onClick={p.onToggleLivePreview}>{p.livePreview ? <SyncIcon fontSize="small" /> : <SyncDisabledIcon fontSize="small" />}</IconButton></span>
        </Tooltip>
        {!p.livePreview && (
          <Tooltip title={p.previewStale ? t('Apply edits to the preview now') : t('Preview is up to date')}>
            <span><IconButton size="small" sx={{ ...toolBtnSx, color: p.previewStale ? 'var(--app-warning)' : 'var(--app-text-muted)' }} onClick={p.onApplyPreview}><RefreshIcon fontSize="small" /></IconButton></span>
          </Tooltip>
        )}
        <Tooltip title={t('Reload slides — re-fetch replaced images / referenced files (bypass cache)')}>
          <IconButton size="small" sx={toolBtnSx} onClick={p.onReloadSlides}><CachedIcon fontSize="small" /></IconButton>
        </Tooltip>
        <Tooltip title={p.canEditLayout ? t('Edit layout (move/resize/rotate modules; reshape the [[ink]] of the script — drag its ends or middle)') : t('Edit layout — open the slide being previewed to enable')}>
          <span><IconButton size="small" sx={{ ...toolBtnSx, color: p.editLayout ? 'var(--app-accent)' : 'var(--app-text-muted)' }} disabled={!p.canEditLayout} onClick={p.onToggleEditLayout}><ControlCameraIcon fontSize="small" /></IconButton></span>
        </Tooltip>
        {p.editLayout && (
          <Tooltip title={p.snapOn ? t('Grid snap on (hold Alt to bypass)') : t('Grid snap off (hold Alt to bypass)')}>
            <span><IconButton size="small" sx={{ ...toolBtnSx, color: p.snapOn ? 'var(--app-accent)' : 'var(--app-text-muted)' }} onClick={p.onToggleSnap}><GridOnIcon fontSize="small" /></IconButton></span>
          </Tooltip>
        )}
        {p.editLayout && p.canEditLayout && (
          <Tooltip title={inkTool ? t('Drawing a new {shape} on the slide — then pick the narration line it goes with. Esc or click here to stop', { shape: INK_SHAPE_NAMES[inkTool] ? t(INK_SHAPE_NAMES[inkTool]) : inkTool }) : t('Add ink — pick a shape, draw it on the slide, then pick the narration line it goes with (or right-click a place on the slide)')}>
            <IconButton size="small" sx={{ ...toolBtnSx, color: inkTool ? 'var(--app-accent)' : 'var(--app-text-muted)' }}
              onClick={(e) => (inkTool ? setInkTool(null) : setInkMenu(e.currentTarget))}><DrawIcon fontSize="small" /></IconButton>
          </Tooltip>
        )}
        {/* Gone at once when a shape is picked: its fading backdrop would take the first press on the slide. */}
        <Menu anchorEl={inkMenu} open={!!inkMenu} onClose={() => setInkMenu(null)} transitionDuration={{ enter: 120, exit: 0 }}>
          {INK_TOOLS.map(([shape, icon, label]) => (
            <MenuItem key={shape} dense onClick={() => { setInkMenu(null); setInkTool(shape); }}>
              <ListItemIcon sx={{ fontSize: '1.05rem', color: 'inherit' }}>{icon}</ListItemIcon>{t(label)}
            </MenuItem>
          ))}
        </Menu>
        <Box sx={{ flex: 1 }} />
        {deckHasCues && (
          <Tooltip title={focusMarks ? t('Focus targets shown — what each [[look]] / [[mark]] of this slide points at, outlined and numbered, and where its [[ink]] runs (preview only). Click to hide') : t('Show the focus targets — outline what each [[look]] / [[mark]] of this slide points at, and where its [[ink]] runs (preview only; never in the slideshow)')}>
            <IconButton size="small" sx={{ ...toolBtnSx, color: focusMarks ? 'var(--app-accent)' : 'var(--app-text-muted)' }} onClick={toggleFocusMarks}>
              {focusMarks ? <CenterFocusStrongIcon fontSize="small" /> : <CenterFocusWeakIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
        )}
        {h.answers && (
          <Tooltip title={h.answers.hidden ? t('Answers hidden — @answer blocks are blank frames (handout). Preview, slideshow and every export follow. Click to show them') : t('Answers shown (instructor copy). Click to hide the @answer blocks — e.g. to print a handout')}>
            <IconButton size="small" sx={{ ...toolBtnSx, color: h.answers.hidden ? 'var(--app-warning)' : 'var(--app-accent)' }} onClick={h.answers.onToggle}>
              {h.answers.hidden ? <FactCheckOutlinedIcon fontSize="small" /> : <FactCheckIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
        )}
        <Tooltip title={t('Open Presenter View')}><span><IconButton size="small" sx={toolBtnSx} disabled={!h.canPresent} onClick={h.onOpenPresenter}><PresentToAllIcon fontSize="small" /></IconButton></span></Tooltip>
        <Tooltip title={t('Open Output Window (slide only, aspect-locked — share/capture this instead of the whole screen)')}><span><IconButton size="small" sx={toolBtnSx} disabled={!h.canPresent} onClick={h.onOpenOutput}><BrandingWatermarkIcon fontSize="small" /></IconButton></span></Tooltip>
        <Tooltip title={t('Rehearse (read @script aloud + time vs @time)')}><span><IconButton size="small" sx={toolBtnSx} disabled={!h.canPresent} onClick={h.onRehearse}><RecordVoiceOverIcon fontSize="small" /></IconButton></span></Tooltip>
        <Tooltip title={t('Auto-play with narration (read @script aloud, auto-advance; [[step]] drives builds)')}><span><IconButton size="small" sx={toolBtnSx} disabled={!h.canPresent} onClick={h.onAutoPlay}><SmartDisplayIcon fontSize="small" /></IconButton></span></Tooltip>
        <Tooltip title={t('Start Slideshow (F5)')}><span><IconButton size="small" sx={toolBtnSx} disabled={!h.canPresent} onClick={h.onToggleSlideshow}><PlayArrowIcon fontSize="small" /></IconButton></span></Tooltip>
        <Tooltip title={t('Slide Overview')}><span><IconButton size="small" sx={{ ...toolBtnSx, color: h.isSlideOverview ? 'var(--app-text-strong)' : 'var(--app-text-muted)' }} disabled={!h.canPresent} onClick={h.onToggleOverview}><GridViewIcon fontSize="small" /></IconButton></span></Tooltip>
        {p.review && (
          // short and not interactive: the menu opens right under it
          <Tooltip disableInteractive title={(() => {
            const open = attention.length, later = openReview.length - attention.length;
            if (open && later > 0) return t('Working with an AI: Story, Slide Plan, Personas, Review, AI Folder — {open} open in the review · {later} later', { open, later });
            if (open) return t('Working with an AI: Story, Slide Plan, Personas, Review, AI Folder — {open} open in the review', { open });
            if (later > 0) return t('Working with an AI: Story, Slide Plan, Personas, Review, AI Folder · {later} later', { later });
            return t('Working with an AI: Story, Slide Plan, Personas, Review, AI Folder');
          })()}>
            <IconButton size="small" sx={{ ...toolBtnSx, position: 'relative' }} onClick={(e) => setAiMenu(e.currentTarget)} className="mdp-ai-support-button mdp-review-button">
              <AutoAwesomeOutlinedIcon fontSize="small" />
              {attention.length > 0 && (
                <span style={{ position: 'absolute', top: 0, right: 0, minWidth: 14, height: 14, borderRadius: 7, background: attention.some((x) => x.severity === 'major' || x.by === 'human') ? '#e53935' : '#fb8c00', color: '#fff', fontSize: 9.5, lineHeight: '14px', padding: '0 3px', boxSizing: 'border-box' }}>{attention.length}</span>
              )}
            </IconButton>
          </Tooltip>
        )}
        <AiPanelsMenu anchorEl={aiMenu} onClose={() => setAiMenu(null)} />
        <Tooltip title={t('Export (PDF / PowerPoint / images / narrated video)')}>
          <span><IconButton size="small" sx={toolBtnSx} disabled={!h.canPresent || h.pptxBusy} onClick={(e) => setExportAnchor(e.currentTarget)}>
            {h.pptxBusy ? <CircularProgress size={16} sx={{ color: 'var(--app-accent)' }} /> : <FileDownloadIcon fontSize="small" />}
          </IconButton></span>
        </Tooltip>
        <Menu anchorEl={exportAnchor} open={!!exportAnchor} onClose={() => setExportAnchor(null)}>
          {/* Stays open: flip it, then pick the export. */}
          {h.answers && (
            <MenuItem onClick={h.answers.onToggle} dense>
              <ListItemIcon>{h.answers.hidden ? <CheckBoxOutlineBlankIcon fontSize="small" /> : <CheckBoxIcon fontSize="small" />}</ListItemIcon>
              {t('Include answers (@answer blocks)')}
            </MenuItem>
          )}
          {h.answers && <Divider />}
          <MenuItem onClick={() => { setExportAnchor(null); h.onPrint(); }} dense>
            <ListItemIcon><PrintIcon fontSize="small" /></ListItemIcon>{t('Export PDF')}
          </MenuItem>
          {h.onExportPptx && <Divider />}
          {h.onExportPptx && (
            <MenuItem onClick={() => { setExportAnchor(null); h.onExportPptx!(); }} dense>
              <ListItemIcon><SlideshowIcon fontSize="small" /></ListItemIcon>{t('PowerPoint — slides as pictures, script in the notes')}
            </MenuItem>
          )}
          {h.onExportImages && <Divider />}
          {h.onExportImages && (
            <MenuItem onClick={() => { setExportAnchor(null); h.onExportImages!(); }} dense disabled={!!h.imagesBusy}>
              <ListItemIcon><ImageIcon fontSize="small" /></ListItemIcon>{t('Images — one PNG per slide')}
            </MenuItem>
          )}
          {h.onExportVideo && <Divider />}
          {h.onExportVideo && (
            <MenuItem onClick={() => { setExportAnchor(null); h.onExportVideo!(); }} dense>
              <ListItemIcon><MovieIcon fontSize="small" /></ListItemIcon>{t('Narrated video (MP4) — no slideshow needed…')}
            </MenuItem>
          )}
        </Menu>
        {p.onEditDrawio && (
          <Button variant="text" size="small" startIcon={<EditIcon fontSize="small" />} onClick={p.onEditDrawio} sx={{ ...toolBtnSx, ml: 1, textTransform: 'none', fontSize: '0.75rem' }}>{t('Edit Diagram')}</Button>
        )}
      </Stack>

      {p.previewImage ? (
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', backgroundColor: 'var(--app-bg-editor)' }}>
          {/* Dedicated bar so the control is never hidden behind a large image. */}
          <Box sx={{ flexShrink: 0, display: 'flex', alignItems: 'center', px: 1, py: 0.5, bgcolor: 'var(--app-bg-editor)', borderBottom: '1px solid var(--app-border)' }}>
            <Button size="small" startIcon={<CloseIcon fontSize="small" />} onClick={p.onClosePreviewImage}
              sx={{ color: 'var(--app-accent)', textTransform: 'none', fontSize: '0.78rem' }}>{t('Back to slides')}</Button>
            <Typography sx={{ color: 'var(--app-text-disabled)', fontSize: '0.7rem', ml: 1 }}>{t('Image preview')}</Typography>
          </Box>
          <Box sx={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', p: 2 }}>
            <img src={p.previewImage} alt={t('preview')} className="mdp-transparency-checker"
              style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 4 }} />
          </Box>
        </Box>
      ) : p.effectiveFileType === 'kgraph' && p.kgGraph ? (
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', backgroundColor: 'var(--app-bg-editor)' }}>
          <Suspense fallback={<div className="mdp-story-loading">{t('Reading the knowledge graph…')}</div>}>
            <KnowledgeGraphView kg={p.kgGraph} />
          </Suspense>
        </Box>
      ) : p.effectiveFileType === 'pdf' && p.pdfPath ? (
        <PdfView path={p.pdfPath} version={p.previewVersion} />
      ) : p.effectiveFileType === 'doc' ? (
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <SlideView
            flow html={p.docHtml || ''} basePath={p.basePath} slideSize={p.slideSize}
            isActive isEnabledPointerEvents runScripts moduleRole={p.moduleRole} onSlideLink={p.onSlideLink}
          />
        </Box>
      ) : p.slides.length === 0 ? (
        <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--app-bg-editor)' }}>
          <Typography variant="body1" sx={{ color: 'var(--app-text-disabled)' }}>{t('No slide preview for this file.')}</Typography>
        </Box>
      ) : (
        <div
          className="preview-pane"
          tabIndex={0}
          onKeyDown={(e) => {
            // Only keys pressed ON the pane turn its slides: React passes a portal's
            // keys up too — the comment dialog, the right-click menus (rendered
            // outside this DOM) — and a field's arrows move its caret, not the slide.
            const t = e.target as HTMLElement;
            if (!e.currentTarget.contains(t) || t.closest?.('.mdp-interactive, input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]')) return;
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); p.moveSlide(1); }
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); p.moveSlide(-1); }
          }}
          style={{ flex: 1, minHeight: 0, backgroundColor: 'var(--app-bg-editor)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', outline: 'none' }}
        >
          <SlideControls
            mode={p.mode as 'view' | 'pen' | 'laser'} setMode={p.setMode} pageIndex={p.currentSlideIndex} totalSlides={p.slides.length}
            visible={p.showControls} onNav={p.moveSlide} onAddSlide={() => p.handleAddBlankSlide(p.currentSlideIndex)}
            onClearDrawing={() => { p.clear(p.currentSlideIndex); p.send({ type: 'CLEAR_DRAWING', channelId: p.channelId, pageIndex: p.currentSlideIndex }); }}
            toolType={p.toolType} setToolType={p.setToolType} penColor={p.penColor} setPenColor={p.setPenColor}
            penWidth={p.penWidth} setPenWidth={p.setPenWidth} canUndo={p.canUndo(p.currentSlideIndex)} canRedo={p.canRedo(p.currentSlideIndex)}
            onUndo={() => p.undo(p.currentSlideIndex)} onRedo={() => p.redo(p.currentSlideIndex)} containerStyle={{ bottom: '20px' }}
            stylusOnly={p.stylusOnly} setStylusOnly={p.setStylusOnly}
            onHistoryBack={p.onHistoryBack} onHistoryForward={p.onHistoryForward} canHistoryBack={p.canHistoryBack} canHistoryForward={p.canHistoryForward}
          />
          {copyMenu.menu}
          <ReviewCommentDialog
            draft={commentDraft}
            onCancel={() => setCommentFor(null)}
            onAdd={(c) => {
              const pick = commentFor;
              setCommentFor(null);
              if (!pick || !p.review) return;
              const box = pick.quoteBoxes.length ? pick.quoteBoxes[0] : pick.place?.box;
              void p.review.addComment(pick.index, { ...c, target: pick.place?.target, quote: pick.quote || undefined, box }).then(() => showReview());
            }}
          />
          <ReviewCommentDialog
            draft={replyDraft}
            onCancel={() => setReplyFor(null)}
            onAdd={(c) => {
              const r = replyFor;
              setReplyFor(null);
              if (!r || !p.review) return;
              // the remark quoted under the person's words: the AI that revises reads both
              const quoted = `${c.text}\n\n> ${r.title || r.persona} (${remarkKind(r.check, r.kind).label}): ${r.line}`;
              void p.review.addComment(r.slide - 1, { ...c, text: quoted, target: r.target, quote: r.quote }).then(() => showReview());
            }}
          />
          <SlideScaler width={p.slideSize.width} height={p.slideSize.height}>
            {p.slides.map((slide, index) => (
              index === p.currentSlideIndex && (
                <div key={index} ref={setSlideBox} style={{ position: 'relative', width: '100%', height: '100%' }} onContextMenu={(e) => copyMenu.onContextMenu(e, index)}>
                  {/* Isolate the live slide render: a bad directive/markup throws here,
                      not up through the whole editor. Recovers as soon as the slide's
                      html/raw changes (i.e. the user edits the offending markup). */}
                  <ErrorBoundary label={t('Slide preview')} resetKeys={[slide.html, slide.raw]}>
                    <SlideView
                      html={slide.html} raw={slide.raw} basePath={p.basePath} pageNumber={slide.pageNumber} className={slide.className}
                      isActive={true} slideSize={p.slideSize} isEnabledPointerEvents={p.mode === 'view'} header={slide.header} footer={slide.footer}
                      drawings={p.drawings[index] || []}
                      slideIndex={index} moduleRole={p.moduleRole}
                      manipulate={p.manipulate}
                      focus={p.focus || undefined}
                      focusOutline={focusOutline}
                      onSlideLink={p.onSlideLink}
                      onAddStroke={(stroke) => { p.addStroke(index, stroke); p.send({ type: 'DRAW_STROKE', channelId: p.channelId, pageIndex: index, stroke }); }}
                      isInteracting={p.mode === 'pen'} toolType={p.toolType} color={p.penColor} lineWidth={p.penWidth} penOnly={p.stylusOnly}
                      onUpdateStrokes={(indices, dx, dy) => p.handleUpdateStrokes(index, indices, dx, dy)}
                    />
                  </ErrorBoundary>
                  {/* the open findings of this slide, and the one whose card was clicked (not while editing the layout) */}
                  {!p.manipulate.enabled && pinsOf(index).length > 0 && (
                    <ReviewPins items={pinsOf(index)} container={slideBox} onPick={showReview} flashId={reviewFlash} />
                  )}
                  {/* what the personas of the newest checks say at a place of this slide */}
                  {!p.manipulate.enabled && (
                    <SlideRemarks
                      deck={p.aiSupport?.deckPath ?? null} slide={index + 1} container={slideBox}
                      avoid={index === p.currentSlideIndex ? reviewHereStable : undefined}
                      onReply={p.review ? setReplyFor : undefined}
                      onOpenChecks={(r) => showAiPanel('checks', { kind: r.check, run: r.run })}
                      onHidePersona={(r) => setPersonaShown(r.check, r.persona, false)}
                    />
                  )}
                </div>
              )
            ))}
          </SlideScaler>
        </div>
      )}
    </Box>
  );
};

// Inner editor: receives a guaranteed tab so it can use hooks unconditionally, and
// is keyed by tab.id in the parent so it remounts (re-capturing content) if a
// Dockview panel is ever reused for a different tab.
const FileEditorPanelInner: React.FC<{ tab: OpenTab; e: EditorSharedProps; isActive: boolean }> = ({ tab, e, isActive }) => {
  // Freeze the value handed to CodeMirror at (re)mount: CodeMirror then OWNS the
  // document and reports edits out via onChange. Pushing the live `tab.content`
  // back in on every keystroke made @uiw/react-codemirror run `doc.toString()`
  // (O(document)) every keystroke and — with the fresh closures the old code passed
  // — reconfigure the whole editor every keystroke too. A Dockview remount re-runs
  // this initialiser, so unsaved edits (held in tab.content) are still restored.
  const [initialValue] = useState(tab.content);

  const { updateTabContent, onEditorUpdate, toggleBookmark, updateBookmark } = e;
  const path = tab.path;

  // Stable handlers so neither @uiw's config effect (keyed on onChange/onUpdate)
  // nor the memoised EditorPanel re-runs while typing.
  const onChangeEditor = useCallback((val: string) => updateTabContent(path, val), [updateTabContent, path]);
  const handleEditorUpdate = useCallback((vu: ViewUpdate) => { if (isActive) onEditorUpdate(vu); }, [onEditorUpdate, isActive]);
  const onToggleBookmark = useCallback(() => toggleBookmark(path), [toggleBookmark, path]);
  const onUpdateBookmark = useCallback((changes: { icon?: string; color?: string }) => updateBookmark(path, changes), [updateBookmark, path]);
  // a file in a git link (`.mdpgitrepos`) is read-only here: it is changed in the repository
  const readOnly = isInGitLink(path);
  const extensions = useMemo(
    () => (readOnly ? [...e.extensions, EditorState.readOnly.of(true), EditorView.editable.of(false)] : e.extensions),
    [readOnly, e.extensions]);

  return (
    <EditorPanel
      currentFileName={path}
      currentFileType={tab.type}
      editorRef={tab.editorRef}
      editorInitialValue={initialValue}
      extensions={extensions}
      onChangeEditor={onChangeEditor}
      onEditorUpdate={handleEditorUpdate}
      onInsertText={e.onInsertText}
      onSave={e.onSave}
      onMoveSlide={e.moveSlide}
      isBookmarked={e.isBookmarked(path)}
      onToggleBookmark={onToggleBookmark}
      bookmark={e.bookmarks.find((b) => b.path === path)}
      onUpdateBookmark={onUpdateBookmark}
    />
  );
};

export const FileEditorPanel: React.FC<IDockviewPanelProps<{ tabId: string }>> = (props) => {
  const e = useEditor();
  const tab = e.tabs.find(t => t.id === props.params.tabId);

  if (!tab) return <div style={{ height: '100%', backgroundColor: 'var(--app-bg-editor)' }} />;

  const isActive = tab.path === e.currentFileName;

  if (isInGitLink(tab.path)) {
    return (
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: 'var(--app-bg-editor)' }}>
        <GitReadOnlyBar path={tab.path} />
        <div style={{ flex: 1, minHeight: 0 }}>
          <FileEditorPanelInner key={tab.id} tab={tab} e={e} isActive={isActive} />
        </div>
      </div>
    );
  }
  return (
    <div style={{ height: '100%', backgroundColor: 'var(--app-bg-editor)' }}>
      <FileEditorPanelInner key={tab.id} tab={tab} e={e} isActive={isActive} />
    </div>
  );
};

export const FileTab: React.FC<IDockviewPanelHeaderProps<{ tabId: string }>> = (props) => {
  useLang();
  const e = useEditor();
  const tabId = props.params.tabId;
  const tab = e.tabs.find(t => t.id === tabId);
  const fileName = tab ? (tab.path.split('/').pop() || tab.path) : props.api.title || '';
  const isModified = tab?.isModified;

  const [menu, setMenu] = useState<{ mouseX: number; mouseY: number } | null>(null);
  const indexOf = () => e.tabs.findIndex(t => t.id === tabId);

  const handleClose = (ev: React.MouseEvent) => {
    ev.stopPropagation();
    const idx = indexOf();
    if (idx !== -1) e.onTabClose(ev, idx);
  };

  const handleContextMenu = (ev: React.MouseEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    setMenu({ mouseX: ev.clientX, mouseY: ev.clientY });
  };

  const runAndClose = (fn: () => void) => { fn(); setMenu(null); };

  return (
    <div className="mdp-file-tab" onContextMenu={handleContextMenu} style={{ display: 'flex', alignItems: 'center', height: '100%', padding: '0 4px 0 8px', maxWidth: 240 }}>
      <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontStyle: isModified ? 'italic' : 'normal' }}>
        {fileName}{isModified ? ' •' : ''}
      </span>
      <IconButton size="small" onClick={handleClose} sx={{ ml: 0.5, p: 0.25, color: 'inherit', '&:hover': { bgcolor: 'var(--app-bg-hover)' } }}>
        <CloseIcon sx={{ fontSize: '0.9rem' }} />
      </IconButton>

      <Menu
        open={menu !== null}
        onClose={() => setMenu(null)}
        anchorReference="anchorPosition"
        anchorPosition={menu ? { top: menu.mouseY, left: menu.mouseX } : undefined}
        slotProps={darkMenuSlotProps}
      >
        <MenuItem onClick={(ev) => runAndClose(() => { const i = indexOf(); if (i !== -1) e.onTabClose(ev, i); })}>
          <ListItemIcon><CloseIcon fontSize="small" /></ListItemIcon> {t('Close')}
        </MenuItem>
        <Divider />
        <MenuItem disabled={e.tabs.length <= 1} onClick={() => runAndClose(() => { const i = indexOf(); if (i !== -1) e.closeOtherTabs(i); })}>
          <ListItemIcon><CloseFullscreenIcon fontSize="small" /></ListItemIcon> {t('Close Others')}
        </MenuItem>
        <MenuItem onClick={() => runAndClose(() => e.closeAllTabs())} sx={{ color: 'var(--app-danger)' }}>
          <ListItemIcon><ClearAllIcon fontSize="small" sx={{ color: 'var(--app-danger)' }} /></ListItemIcon> {t('Close All')}
        </MenuItem>
      </Menu>
    </div>
  );
};
