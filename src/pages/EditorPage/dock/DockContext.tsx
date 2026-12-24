import { createContext, useContext } from 'react';
import type { ViewUpdate } from '@uiw/react-codemirror';
import type { Extension } from '@codemirror/state';
import type { FileNode, FileType, SnippetsCategory } from '../../../types';
import type { Stroke } from '../../../features/drawing/components/DrawingOverlay';
import type { ManipRuntime } from '../../../features/slide/components/ManipulationLayer';
import type { OpenTab } from '../../../features/fileTree/hooks/useFileManager';
import type { Bookmark } from '../hooks/useBookmarks';
import type { ImageEntry } from '../../../features/images/imageRegistry';
import type { FocusState } from '../../../features/focus/focusState';
import type { SlideCopySource } from '../../../features/review/useSlideCopyMenu';
import type { DeckReview, ReviewEdit } from '../../../features/review/useDeckReview';

export interface SidebarSharedProps {
  currentFileName: string | null;
  currentFileType: FileType;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  slides: any[];
  currentSlideIndex: number;
  slideSize: { width: number; height: number };
  drawings: Record<number, Stroke[]>;
  fileTree: FileNode[];
  // Cache-buster bumped on reload — so a PDF's thumbnails re-render when the file
  // is replaced on disk (mirrors the main preview's `previewVersion`).
  lastUpdated?: number;
  onSlideSelect: (index: number) => void;
  onFileSelect: (path: string, isBinary?: boolean) => void;
  onManualRefresh: () => void;
  // After an operation: only the folders these paths are in are listed again.
  onRefreshPaths?: (paths: string[] | null) => void;
  // A listed folder behind an SSH link opened again (listed again after a while).
  onRevalidateDir?: (path: string) => void;
  // A link's settings changed: what was listed under it is dropped.
  onLinkChanged?: (path: string) => void;
  // Lazily load a deferred node's children (an SSH link or remote subdir) on expand.
  onLoadLinkChildren?: (path: string) => Promise<void>;
  onNav?: (dir: number) => void;
  handleOpenFolder?: () => void;
  bookmarks: Bookmark[];
  isBookmarked: (path: string) => boolean;
  onToggleBookmark: (path: string, kind?: 'file' | 'folder') => void;
  onReorderBookmark?: (from: number, to: number) => void;
  onUpdateBookmark?: (path: string, changes: { icon?: string; color?: string }) => void;
  onRenameFile?: (oldPath: string, newPath: string) => void;
  onDeleteFiles?: (paths: string[]) => void;

  // Slide search: onOpenDeck opens a deck and jumps to a matched slide.
  onOpenDeck?: (path: string, slideIndex?: number) => void;
}

export interface PreviewSharedProps {
  effectiveFileType: FileType;
  // What the focus chips (the editor's script, the presenter's) show on the slide.
  focus?: FocusState | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  slides: any[];
  currentSlideIndex: number;
  slideSize: { width: number; height: number };
  basePath: string;
  drawings: Record<number, Stroke[]>;
  mode: string;
  setMode: (mode: 'view' | 'pen' | 'laser') => void;
  showControls: boolean;
  moveSlide: (dir: number) => void;
  handleAddBlankSlide: (index: number) => void;
  clear: (index: number) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  send: (msg: any) => void;
  channelId: string;
  toolType: 'pen' | 'eraser' | 'select';
  setToolType: (t: 'pen' | 'eraser' | 'select') => void;
  penColor: string;
  setPenColor: (c: string) => void;
  penWidth: number;
  setPenWidth: (w: number) => void;
  canUndo: (index: number) => boolean;
  canRedo: (index: number) => boolean;
  undo: (index: number) => void;
  redo: (index: number) => void;
  stylusOnly: boolean;
  setStylusOnly: (v: boolean) => void;
  addStroke: (index: number, stroke: Stroke) => void;
  handleUpdateStrokes: (pageIndex: number, indices: number[], dx: number, dy: number) => void;
  // 'owner' when the preview is the host's primary surface (not in slideshow),
  // 'mirror' while the fullscreen slideshow owns interactive-module logic.
  moduleRole: 'owner' | 'mirror';

  // When set, the Preview panel shows this image (a library preview) instead of
  // the slides, with a button to return.
  previewImage?: string | null;
  onClosePreviewImage?: () => void;

  // Rendered HTML for a plain markdown document (effectiveFileType === 'doc') —
  // shown scrollable & app-themed instead of slides.
  docHtml?: string;
  // Workspace-relative path of the PDF to preview (effectiveFileType === 'pdf').
  pdfPath?: string | null;
  // Cache-buster bumped on reload so an externally-replaced doc/pdf re-renders.
  previewVersion?: number;

  onEditDrawio?: () => void;

  // Slide hyperlinks + back/forward navigation history.
  onSlideLink?: (target: string) => void;
  onHistoryBack?: () => void;
  onHistoryForward?: () => void;
  canHistoryBack?: boolean;
  canHistoryForward?: boolean;

  // On-preview module manipulation (move/resize/rotate). `manipulate` is passed
  // to SlideView; the toggles drive the edit-layout mode. `canEditLayout` is
  // false when the previewed slide isn't the active editor tab (so writes would
  // not be reflected live).
  manipulate: ManipRuntime;
  editLayout: boolean;
  canEditLayout: boolean;
  snapOn: boolean;
  onToggleEditLayout: () => void;
  onToggleSnap: () => void;

  // Live-preview toggle. When off, edits stop re-parsing / re-rendering the
  // preview (avoids heavy parses mid-typing); `onApplyPreview` renders once on
  // demand. `previewStale` is true when the frozen preview is behind the editor.
  livePreview: boolean;
  previewStale: boolean;
  onToggleLivePreview: () => void;
  onApplyPreview: () => void;
  // Force a slide re-render with fresh asset URLs (cache-bust replaced images).
  onReloadSlides: () => void;

  // The right-click's "Copy reference" / "Copy image" (for the AI's chat): the
  // previewed deck; undefined for anything else.
  copySlide?: SlideCopySource;
  // The previewed deck's review — findings, snapshots, flow (features/review) — and
  // what the Review panel does to the deck; `gotoSlide` shows a slide (0-based).
  review?: DeckReview;
  reviewEdit?: ReviewEdit;
  gotoSlide?: (index: number) => void;
  // The AI panels (Story, Review, AI Folder): the previewed deck and its `.mdp` chain.
  aiSupport?: AiSupportShared;
  // A knowledge graph (.kg.json) in the preview, drawn as its map (effectiveFileType ===
  // 'kgraph'): its text and what the map does to the open file.
  kgGraph?: KgGraphShared;
}

/** A knowledge graph opened in the editor and drawn in the preview: a change made on its map
 *  is ONE change of the file's text in the editor (the editor's undo takes it back, Ctrl+S
 *  saves it). */
export interface KgGraphShared {
  /** The graph's file (workspace path). */
  path: string;
  /** Its text as the preview has it (the editor's, a moment behind). */
  text: string;
  /** The editor's text now — null when the graph is not the open tab. */
  current: () => string | null;
  /** One change of the text in the editor (one undo step), only while it is still `expect`. */
  apply: (expect: string, edit: { from: number; to: number; insert: string }) => boolean;
  /** The editor's undo (redo with `true`). */
  undo: (redo?: boolean) => void;
  /** Save the file (as Ctrl+S) — true when it is saved (or had nothing to save). */
  save: () => Promise<boolean>;
  /** The open file has changes not saved yet. */
  modified: boolean;
  /** Why the file cannot be changed here now ('' = it can): someone else is editing it. */
  locked: string;
  openFile: (path: string) => void;
}

/** What the AI panels need besides the review: the previewed deck (a
 *  `.slide.md`, null for anything else), its `.mdp` chain (root → nearest), the
 *  workspace tree (to find another folder's chain) and a file opened in the editor. */
export interface AiSupportShared {
  deckPath: string | null;
  scopeDirs: string[];
  fileTree: FileNode[];
  openFile: (path: string) => void;
  /** The editor's text of the previewed deck — null when it is not the open tab. */
  deckText: () => string | null;
  /** One change of the previewed deck in the editor (one undo step), only while its
   *  text is still `expect` — false when it is not the open tab or has changed. */
  applyDeckEdit: (expect: string, edit: { from: number; to: number; insert: string }) => boolean;
  /** Save the previewed deck when it is the open tab (as Ctrl+S) — true when it is saved
   *  (or had nothing to save). */
  saveDeck?: () => Promise<boolean>;
}

export interface EditorSharedProps {
  tabs: OpenTab[];
  activeTabIndex: number;
  currentFileName: string | null;
  effectiveFileType: FileType;
  markdown: string;
  lastUpdated: number;
  extensions: Extension[];
  switchTab: (index: number) => void;
  onTabClose: (e: React.MouseEvent, index: number) => void;
  reorderTabs: (start: number, end: number) => void;
  closeOtherTabs: (index: number) => void;
  closeAllTabs: () => void;
  updateTabContent: (path: string, val: string) => void;
  onEditorUpdate: (vu: ViewUpdate) => void;
  onInsertText: (text: string) => void;
  onSave: () => void;
  moveSlide: (dir: number) => void;
  isBookmarked: (path: string) => boolean;
  toggleBookmark: (path: string, kind?: 'file' | 'folder') => void;
  bookmarks: Bookmark[];
  updateBookmark: (path: string, changes: { icon?: string; color?: string }) => void;
  handleEditDirectDrawio: () => void;
}

export interface SnippetsShared {
  snippets: SnippetsCategory[];
  onInsertText: (text: string) => void;
}

export interface ImagesShared {
  fileImages: ImageEntry[];      // `@image` defs parsed from the current file
  libraryImages: ImageEntry[];   // shared workspace library (.mdp/images/registry.json)
  onInsertReference: (alias: string) => void;                       // ![image](@alias)
  onAddImage: (scope: 'file' | 'library', alias: string, value: string, description?: string, tags?: string[]) => void;
  // `nth` (file scope): which definition of the alias — 0 = the first (the used one).
  onEditImage: (scope: 'file' | 'library', alias: string, value: string, description?: string, tags?: string[], nth?: number) => void;
  onDeleteImage: (scope: 'file' | 'library', alias: string, nth?: number) => void;
  onMove: (alias: string, to: 'file' | 'library') => void;
  onEditDrawio?: (entry: ImageEntry) => void; // edit an SVG image in the drawio editor
  onPreview?: (entry: ImageEntry) => void;    // show the image in the Preview panel
  resolveThumb: (value: string) => string;   // resolve relative paths for <img src>
  focusAlias?: string | null;                // alias to scroll to / highlight
  editRequest?: { alias: string; nth?: number } | null;    // open the edit dialog for this alias
  onEditHandled?: () => void;                 // panel acked the edit request
}

export interface HeaderActions {
  onOpenFolder?: () => void;
  onSyncCatalog?: () => void;
  onSwitchToRemote: () => void;
  onOpenConnectDialog: () => void;
  onOpenPresenter: () => void;
  onOpenOutput: () => void;
  onRehearse: () => void;
  onAutoPlay: () => void;
  onSuggestModule: () => void;
  onToggleSlideshow: () => void;
  onPrint: () => void;
  onExportPptx?: () => void;
  onExportImages?: () => void;
  // Narrated video export (desktop app, slide decks): opens the queue dialog.
  onExportVideo?: () => void;
  imagesBusy?: boolean;
  pptxBusy?: boolean;
  // Present when the previewed deck has `@answer` blocks: whether they are
  // hidden now (as the deck says, or as toggled) and the toggle.
  answers?: { hidden: boolean; onToggle: () => void };
  onToggleOverview: () => void;
  isSlideOverview: boolean;
  canPresent: boolean;
}

export const SidebarContext = createContext<SidebarSharedProps | null>(null);
export const PreviewContext = createContext<PreviewSharedProps | null>(null);
export const EditorContext = createContext<EditorSharedProps | null>(null);
export const SnippetsContext = createContext<SnippetsShared | null>(null);
export const ImagesContext = createContext<ImagesShared | null>(null);
export const HeaderContext = createContext<HeaderActions | null>(null);

function use<T>(ctx: React.Context<T | null>, name: string): T {
  const value = useContext(ctx);
  if (!value) throw new Error(`${name} must be used within DockProvider`);
  return value;
}

export const useSidebar = () => use(SidebarContext, 'useSidebar');
export const usePreview = () => use(PreviewContext, 'usePreview');
export const useEditor = () => use(EditorContext, 'useEditor');
export const useSnippets = () => use(SnippetsContext, 'useSnippets');
export const useImages = () => use(ImagesContext, 'useImages');
export const useHeaderActions = () => use(HeaderContext, 'useHeaderActions');

export interface DockSlices {
  sidebar: SidebarSharedProps;
  preview: PreviewSharedProps;
  editor: EditorSharedProps;
  snippets: SnippetsShared;
  images: ImagesShared;
  headerActions: HeaderActions;
}
