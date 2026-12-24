import React, { useEffect, useRef, useState } from 'react';
import { Box, Tabs, Tab, Button, Typography, Menu, MenuItem, ListItemIcon, Dialog, DialogTitle, DialogContent, TextField, DialogActions, CircularProgress, Divider } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import NoteAddIcon from '@mui/icons-material/NoteAdd';
import CreateNewFolderIcon from '@mui/icons-material/CreateNewFolder';
import DeleteIcon from '@mui/icons-material/Delete';
import DriveFileRenameOutlineIcon from '@mui/icons-material/DriveFileRenameOutline';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ContentPasteIcon from '@mui/icons-material/ContentPaste';
import SlideshowIcon from '@mui/icons-material/Slideshow';
import LinkIcon from '@mui/icons-material/Link';
import SettingsIcon from '@mui/icons-material/Settings';
import HubIcon from '@mui/icons-material/Hub';
import CheckIcon from '@mui/icons-material/Check';
import CloudDownloadIcon from '@mui/icons-material/CloudDownload';
import StorageIcon from '@mui/icons-material/Storage';
import { MdpLinkDialog } from './MdpLinkDialog';
import { GitLinkDialog, GitLinkProblemDialog } from './GitLinkDialogs';
import { gitLinkRootOf, isInGitLink, announceGitLinkChanged } from '../gitLinkPaths';
import type { LinkProblem } from '../../../types';
import SourceIcon from '@mui/icons-material/Source';
import SyncIcon from '@mui/icons-material/Sync';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { askSharedMode } from '../../../api/base';
import { OfflineCacheDialog } from './OfflineCacheDialog';
import { ConfigureMdpDialog } from './ConfigureMdpDialog';
import { OPEN_CONFIGURE_MDP_EVENT } from '../../../pages/EditorPage/dock/dockShared';
import { isMdpFolder, scopeConfigDirs } from '../../workspace/mdpScope';
import { type MdpContent, parseContent, contentPath, effectiveAuthor } from '../../workspace/mdpContent';
import TuneIcon from '@mui/icons-material/Tune';
import { CustomTabPanel } from '../../../components/common/CustomTabPanel';
import { FileTreeItem } from './FileTreeItem';
import { SlideThumbnail } from '../../slide/components/SlideThumbnail';
import { ThumbCheckMark } from '../../aiSupport/checks/ThumbCheckMark';
import { PdfThumbnails } from '../../pdf/PdfThumbnails';
import { type FileNode, type FileType } from '../../../types';
import type { Stroke } from '../../drawing/components/DrawingOverlay';
import type { Bookmark } from '../../../pages/EditorPage/hooks/useBookmarks';
import { BookmarkList } from './BookmarkList';
import { apiClient, isElectron } from '../../../api/apiClient';
import LaunchIcon from '@mui/icons-material/Launch';
import { reportError, notify } from '../../../components/error/errorReporter';
import defaultThemeContent from '../../../../public/themes/default.css?raw';
import defaultTemplateContent from '../../../../public/templates/default.slide.md?raw';
import defaultModuleContent from '../../../../public/default-module.mdpmod.xml?raw';
import defaultEffectContent from '../../../../public/default-effect.mdpfx.xml?raw';
import { skillSlug, skillTemplate } from '../../skills/skillTemplates';
import { MDP_DIR, SPECIAL_SUBFOLDERS } from '../../workspace/specialFolders';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';
import { isFileTreeDrag } from '../dragUtils';
import { useAppSettings } from '../../settings/AppSettingsContext';
import { applyAuthorProfile } from '../../settings/types';
import { useDeckIndex } from '../../search/useDeckIndex';
import { searchSlides } from '../../search/searchEngine';
import { SearchBox } from '../../search/components/SearchBox';
import { SearchResults } from '../../search/components/SearchResults';
import { N_, t, useLang } from '../../../i18n';

interface SidebarProps {
  currentFileName: string | null;
  currentFileType: FileType;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  slides: any[];
  currentSlideIndex: number;
  slideSize: { width: number; height: number };
  drawings: Record<number, Stroke[]>;
  fileTree: FileNode[];
  lastUpdated?: number;
  onSlideSelect: (index: number) => void;
  onFileSelect: (path: string, isBinary?: boolean) => void;
  /** The explorer's Refresh: everything listed again (in place). */
  onManualRefresh: () => void;
  /** After an operation here: only the folders these paths are in are listed again
   *  (useFileManager.refreshTree) — never the whole tree behind an SSH link. */
  onRefreshPaths?: (paths: string[] | null) => void;
  /** A listed folder opened again (behind an SSH link: listed again after a while). */
  onRevalidateDir?: (path: string) => void;
  /** A link's settings changed: what was listed under it is dropped. */
  onLinkChanged?: (path: string) => void;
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

  // Slide search: open a deck at a matching slide
  onOpenDeck?: (path: string, slideIndex?: number) => void;

  section?: 'thumbnail' | 'files' | 'bookmarks';
}

// App-managed folders now live under a single `.mdp/` directory (e.g.
// `.mdp/modules`). The special SUBFOLDER names (no leading dot) get the
// specialized "New X File" treatment + placeholders. `.mdp/images` is NOT one
// of them: its files are binaries added through the Images panel, so a "New
// image File" entry would be meaningless. It still shows in the tree as an
// ordinary folder so the backing files can be browsed.
const SPECIAL_PATHS = SPECIAL_SUBFOLDERS.map((s) => `${MDP_DIR}/${s}`);

// The "New X File" item of each special folder, worded as one phrase per folder.
const NEW_SPECIAL_FILE: Record<string, string> = {
  templates: N_('New template File'),
  snippets: N_('New snippet File'),
  themes: N_('New theme File'),
  modules: N_('New module File'),
  effects: N_('New effect File'),
  fonts: N_('New font File'),
  skills: N_('New skill File'),
};
const newSpecialFileLabel = (folder: string): string =>
  NEW_SPECIAL_FILE[folder] ? t(NEW_SPECIAL_FILE[folder]) : t('New {kind} File', { kind: folder.replace(/s$/, '') });

// The create dialog's title: what is made, and where.
const createTitle = (type: 'file' | 'directory' | 'slide' | 'special', parentPath: string): string => {
  const vars = { folder: parentPath };
  if (type === 'slide') return parentPath ? t('Create New Slide in /{folder}', vars) : t('Create New Slide in Root');
  if (type === 'file') return parentPath ? t('Create New File in /{folder}', vars) : t('Create New File in Root');
  if (type === 'special') return parentPath ? t('Create New Item in /{folder}', vars) : t('Create New Item in Root');
  return parentPath ? t('Create New Folder in /{folder}', vars) : t('Create New Folder in Root');
};

const SECTION_INDEX: Record<'thumbnail' | 'files' | 'bookmarks', number> = {
  thumbnail: 0,
  files: 1,
  bookmarks: 2,
};

export const Sidebar: React.FC<SidebarProps> = ({
  currentFileName, currentFileType, slides, currentSlideIndex, slideSize,
  drawings, fileTree, lastUpdated, onSlideSelect, onFileSelect,
  onManualRefresh, onRefreshPaths, onRevalidateDir, onLinkChanged, onLoadLinkChildren, onNav,
  bookmarks, isBookmarked, onToggleBookmark, onReorderBookmark, onUpdateBookmark,
  onRenameFile, onDeleteFiles,
  onOpenDeck,
  section
}) => {
  useLang();
  const { settings } = useAppSettings();
  const [leftTabIndex, setLeftTabIndex] = useState(0);
  const activeIndex = section ? SECTION_INDEX[section] : leftTabIndex;

  // --- slide search (shared workspace deck index) ---
  const { entries: deckEntries, status: indexStatus } = useDeckIndex();
  const [query, setQuery] = useState('');
  // Slide search lives only in the Files panel (searches all decks).
  const searchActive = query.trim().length > 0;
  const searchResults = React.useMemo(
    () => (searchActive ? searchSlides(deckEntries, query) : []),
    [deckEntries, query, searchActive],
  );
  const handleOpenResult = (path: string, slideIndex?: number) => {
    if (slideIndex != null && onOpenDeck) onOpenDeck(path, slideIndex);
    else onFileSelect(path);
  };
  // Keep the active thumbnail in view (e.g. when the active slide changes on tab switch).
  const activeThumbRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({ block: 'nearest' });
  }, [currentSlideIndex]);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [dragOverPath, setDragOverPath] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  // Copy/paste clipboard: file-tree paths captured by Copy, pasted into a folder.
  const [clipboard, setClipboard] = useState<string[]>([]);

  const [contextMenu, setContextMenu] = useState<{ mouseX: number; mouseY: number; node?: FileNode; path: string; isFolder: boolean } | null>(null);
  const [nodeToRename, setNodeToRename] = useState<FileNode | null>(null);
  const [linkDialog, setLinkDialog] = useState<{ open: boolean; parentPath: string; editPath?: string }>({ open: false, parentPath: '' });
  // a git link (`.mdpgitrepos`): its settings, and what the person does when it could not be read
  const [gitDialog, setGitDialog] = useState<{ open: boolean; parentPath: string; editPath?: string }>({ open: false, parentPath: '' });
  const [gitProblem, setGitProblem] = useState<{ path: string; name: string; problem: LinkProblem } | null>(null);
  // Machine-local "use jump host" toggle for SSH links (false = use bastion, the
  // default; true = connect directly). Loaded once; toggled from the link menu.
  const [sshBypassJump, setSshBypassJump] = useState(false);
  useEffect(() => { apiClient.getSshBypassJump().then(setSshBypassJump).catch(() => {}); }, []);
  const [cacheDialogOpen, setCacheDialogOpen] = useState(false);
  // Shared web deployment: `.mdplink` links are disabled server-side,
  // so don't offer the menu item at all.
  // (also gates the other link-backed features: offline pinning).
  const [linksAvailable, setLinksAvailable] = useState(true);
  // The shared server has no `.mdplink`, but reads git links (those of the portal it is set up
  // for as the person, others when they are public over HTTPS).
  const [sharedServer, setSharedServer] = useState(false);
  useEffect(() => {
    if (isElectron()) return;
    askSharedMode().then((sharedMode) => { if (sharedMode) { setLinksAvailable(false); setSharedServer(true); } });
  }, []);
  const [configureMdp, setConfigureMdp] = useState<{ open: boolean; configDir: string | null }>({ open: false, configDir: null });
  // Another screen (the AI Folder panel → Glossaries) opens Configure (.mdp).
  useEffect(() => {
    const onOpen = (e: Event) => {
      const dir = (e as CustomEvent<{ configDir?: string }>).detail?.configDir;
      if (dir) setConfigureMdp({ open: true, configDir: dir });
    };
    window.addEventListener(OPEN_CONFIGURE_MDP_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CONFIGURE_MDP_EVENT, onOpen);
  }, []);
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [newName, setNewName] = useState('');

  const [dialogConfig, setDialogConfig] = useState<{
    open: boolean;
    type: 'file' | 'directory' | 'slide' | 'special';
    parentPath: string;
  }>({ open: false, type: 'file', parentPath: '' });
  const [newItemName, setNewItemName] = useState('');
  const [templates, setTemplates] = useState<{name: string, path: string, isCustom: boolean, description?: string}[]>([]);
  const [selectedTemplatePath, setSelectedTemplatePath] = useState<string>('');

  // Folders are auto-expanded ONLY when a file is newly created (the create flow
  // calls expandParentDir explicitly). Opening/switching tabs — including tabs
  // restored on app startup — never auto-expands.

  const visibleFileTree = React.useMemo(() => {
    const sortNodes = (a: FileNode, b: FileNode) =>
      a.type === b.type ? a.name.localeCompare(b.name) : (a.type === 'directory' ? -1 : 1);

    // Keep `.mdp` (the app-managed container) AT ANY LEVEL — a per-folder `.mdp`
    // (including inside a `.mdplink` target) must be visible so it can be browsed
    // and right-clicked → "Configure (.mdp)…". Keep all non-dot entries — including
    // the `images` store, whose backing files must be browsable even though they
    // are normally managed from the Images panel. Hide every other dotfile, except
    // `.mdpignore` (the search-exclusion marker), kept visible so it is manageable.
    const filterNodes = (nodes: FileNode[], parentPath: string): FileNode[] => {
      return nodes
        .filter(n => {
          if (n.name === '.mdpignore') return true;
          // Show `.mdp`, `.git`, and any sealed dotfolder; hide other dotfiles.
          return n.name === MDP_DIR || n.name === '.git' || n.sealed || !n.name.startsWith('.');
        })
        .map(n => {
          const fullPath = parentPath ? `${parentPath}/${n.name}` : n.name;
          return {
            ...n,
            isSpecial: fullPath === MDP_DIR || SPECIAL_PATHS.includes(fullPath),
            children: n.children ? filterNodes(n.children, fullPath) : undefined,
          };
        });
    };

    const processedTree = filterNodes(fileTree, '');

    // Ensure the `.mdp` container exists and exposes all special subfolders
    // (virtual placeholders when absent) so assets can be created on a fresh ws.
    let mdp = processedTree.find(n => n.name === MDP_DIR);
    if (!mdp) {
      mdp = { name: MDP_DIR, path: MDP_DIR, type: 'directory', isSpecial: true, isVirtual: true, children: [] };
      processedTree.push(mdp);
    }
    mdp.children = mdp.children || [];
    const childNames = new Set(mdp.children.map(c => c.name));
    SPECIAL_SUBFOLDERS.forEach(sub => {
      if (!childNames.has(sub)) {
        mdp!.children!.push({
          name: sub, path: `${MDP_DIR}/${sub}`, type: 'directory',
          isSpecial: true, isVirtual: true, children: [],
        });
      }
    });
    mdp.children.sort(sortNodes);

    processedTree.sort(sortNodes);
    return processedTree;
  }, [fileTree]);

  const allPaths = React.useMemo(() => {
    const set = new Set<string>();
    const walk = (nodes: FileNode[]) => {
      for (const n of nodes) {
        set.add(n.path);
        if (n.children) walk(n.children);
      }
    };
    walk(fileTree);
    return set;
  }, [fileTree]);

  const nodeByPath = React.useMemo(() => {
    const map = new Map<string, FileNode>();
    const walk = (nodes: FileNode[]) => {
      for (const n of nodes) { map.set(n.path, n); if (n.children) walk(n.children); }
    };
    walk(fileTree);
    return map;
  }, [fileTree]);

  // Whether a path is in the workspace as far as the tree has been read (the
  // Bookmarks panel dims a bookmark whose place is gone): true / false — or null
  // where it cannot tell: a folder on the way not read yet (behind an SSH link, not
  // opened), left out (.mdpignore, sealed), a link it could not reach, a virtual one.
  const presence = React.useCallback((path: string): boolean | null => {
    if (!fileTree.length) return null;
    if (nodeByPath.has(path)) return true;
    for (let dir = path; dir.includes('/');) {
      dir = dir.slice(0, dir.lastIndexOf('/'));
      const node = nodeByPath.get(dir);
      if (node) return node.type === 'directory' && !node.lazy && !node.sealed && !node.linkError && !node.isVirtual ? false : null;
    }
    return false;
  }, [fileTree, nodeByPath]);

  // Deferred (SSH / remote) nodes load their children only once expanded, so the
  // tree renders without blocking on the SSH connection. This watches expanded
  // nodes and fetches any that are still `lazy`. The ref de-dups in-flight loads;
  // `loadingLinks` drives a spinner. After a Refresh re-defers a node, re-expanding
  // (or it staying expanded) triggers a fresh load here.
  const loadingRef = useRef<Set<string>>(new Set());
  const [loadingLinks, setLoadingLinks] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!onLoadLinkChildren) return;
    for (const path of expandedDirs) {
      const node = nodeByPath.get(path);
      if (!node?.lazy || loadingRef.current.has(path)) continue;
      loadingRef.current.add(path);
      setLoadingLinks(prev => new Set(prev).add(path));
      onLoadLinkChildren(path).finally(() => {
        loadingRef.current.delete(path);
        setLoadingLinks(prev => { const next = new Set(prev); next.delete(path); return next; });
      });
    }
  }, [expandedDirs, nodeByPath, onLoadLinkChildren]);

  // A git link or an SSH link that could not be read for a reason the person can act on (a host
  // key to compare, a passphrase or a password this computer lacks): asked once when it is
  // opened — the tree's ⚠ and the menu's "Fix the connection…" ask again.
  const promptedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (section && section !== 'files') return;
    for (const path of expandedDirs) {
      const node = nodeByPath.get(path);
      const p = node?.isLink && (node.linkType === 'git' || node.linkType === 'ssh') ? (node.linkProblem || null) : null;
      if (!p || !/^(hostkey-unknown|hostkey-mismatch|no-secret)$/.test(p.code) && !(p.code === 'auth' && p.need)) continue;
      const key = `${path}|${p.code}|${p.fingerprint || p.keyPath || p.user || ''}`;
      if (promptedRef.current.has(key)) continue;
      promptedRef.current.add(key);
      setGitProblem({ path, name: node!.name, problem: p });
      break;
    }
  }, [expandedDirs, nodeByPath, section]);

  const openGitProblem = (node: FileNode) => {
    const p = node.linkProblem || node.git?.problem;
    if (p) setGitProblem({ path: node.path, name: node.name, problem: p });
    else if (node.linkError) notify(node.linkError, { severity: 'info' });
  };

  // 「最新にする」: the branch asked about now; the link listed again with what it shows.
  const checkGitLink = async (root: string) => {
    const before = nodeByPath.get(root)?.git?.commit;
    try {
      const info = await apiClient.gitLinkInfo(root, true);
      if (!info) return;
      await onLoadLinkChildren?.(root);
      if (info.problem && !info.commit) { setGitProblem({ path: root, name: nodeByPath.get(root)?.name || root, problem: info.problem }); return; }
      if (info.offline) notify(t('Offline: showing commit {short}, the last one fetched.', { short: info.short || '' }), { severity: 'info' });
      else if (info.problem) notify(info.problem.message, { severity: 'info' });
      else if (before && info.commit === before) notify(t('Already the newest commit: {short}.', { short: info.short || '' }));
      else {
        notify(t('Now at commit {short}: {subject}', { short: info.short || '', subject: info.subject || '' }), { severity: 'success' });
        if (before) announceGitLinkChanged({ url: info.url, branch: info.branch, commit: info.commit });
      }
    } catch (e) { reportError(t('Could not check the git link.'), { detail: e }); }
  };

  // The file, folder or repository on its host's web pages (any host: app/gitLink.cjs webUrlOf).
  const openOnWeb = async (path: string) => {
    try {
      const info = await apiClient.gitLinkInfo(path);
      const url = info?.web;
      if (url) window.open(url, '_blank', 'noopener');
      else notify(t('MDP does not know this repository\'s web pages: give them as "web" in the link\'s settings.'), { severity: 'info' });
    } catch (e) { reportError(t('Could not check the git link.'), { detail: e }); }
  };
  // A link is only read: its files are changed in a clone of the repository, with one's git tool.
  const copyCloneCommand = async (cmd: string) => {
    try { await navigator.clipboard.writeText(cmd); notify(t('Copied: {command}', { command: cmd }), { severity: 'info' }); }
    catch (e) { reportError(t('Could not copy.'), { detail: e }); }
  };

  const handleSelect = (e: React.MouseEvent, node: FileNode) => {
    e.stopPropagation();
    const newSelected = new Set(e.ctrlKey || e.metaKey ? selectedPaths : []);
    if (newSelected.has(node.path)) newSelected.delete(node.path);
    else newSelected.add(node.path);
    setSelectedPaths(newSelected);
    if (node.type === 'file' && !e.ctrlKey && !e.metaKey) {
      onFileSelect(node.path, node.isBinary);
    }
  };

  const handleDoubleClick = (node: FileNode) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (node.type === 'directory') handleToggleExpand(null as any, node.path);
    else onFileSelect(node.path, node.isBinary);
  };

  const handleToggleExpand = (e: React.MouseEvent | null, path: string) => {
    if (e) e.stopPropagation();
    const newExpanded = new Set(expandedDirs);
    if (newExpanded.has(path)) newExpanded.delete(path);
    else {
      newExpanded.add(path);
      // a folder behind an SSH link that was listed before: checked again quietly
      const node = nodeByPath.get(path);
      if (node?.remote && !node.lazy) onRevalidateDir?.(path);
    }
    setExpandedDirs(newExpanded);
  };

  // "Reveal in file tree" (from the Bookmarks panel etc.): expand the ancestors of
  // the path — a folder itself too —, select it, and scroll it into view in the
  // Explorer instance. A place behind an SSH link shows up only once its folders
  // have loaded (each level loads as it is expanded), so it is looked for a while.
  useEffect(() => {
    let timer = 0;
    const reveal = (path: string) => {
      expandParentDir(path);
      setSelectedPaths(new Set([path]));
      if (section === 'files') {
        const until = Date.now() + 10000;
        const scroll = () => {
          const el = document.querySelector(`[data-tree-path="${CSS.escape(path)}"]`);
          if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          else if (Date.now() < until) timer = window.setTimeout(scroll, 200);
        };
        window.clearTimeout(timer);
        timer = window.setTimeout(scroll, 150);
      }
    };
    const onReveal = (e: Event) => {
      const path = (e as CustomEvent).detail?.path as string | undefined;
      if (!path) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__mdpPendingReveal = null;
      reveal(path);
    };
    window.addEventListener('mdp-reveal-in-tree', onReveal);
    // A reveal fired while the Explorer panel was CLOSED arrives before this
    // instance mounted — consume the parked request now.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pending = (window as any).__mdpPendingReveal;
    if (section === 'files' && pending && Date.now() - pending.ts < 5000) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__mdpPendingReveal = null;
      reveal(pending.path);
    }
    return () => { window.removeEventListener('mdp-reveal-in-tree', onReveal); window.clearTimeout(timer); };
    // expandParentDir/setSelectedPaths only call stable state setters (functional
    // updates), so a stale identity is harmless.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  const expandParentDir = (path: string) => {
    setExpandedDirs(prev => {
      const next = new Set(prev);
      let current = '';
      for (const part of path.split('/')) {
        current = current ? `${current}/${part}` : part;
        next.add(current);
      }
      return next;
    });
  };

  // An operation, then ONLY the folders it touched listed again (the task returns
  // the paths: created, both names of a rename or move, deleted) — the whole tree
  // reloaded each time was heavy behind an SSH link and made it flicker.
  const refreshAfter = (paths: string[] | null) => {
    if (onRefreshPaths) onRefreshPaths(paths);
    else onManualRefresh();
  };
  const withProcessing = async (task: () => Promise<string[] | void>) => {
    setIsProcessing(true);
    try {
      const paths = await task();
      refreshAfter(paths && paths.length ? paths : null);
    } catch (e) {
      reportError(t('Operation failed.'), { detail: e });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleContextMenu = (e: React.MouseEvent, node: FileNode) => {
    e.preventDefault(); e.stopPropagation();
    if (!selectedPaths.has(node.path)) setSelectedPaths(new Set([node.path]));
    setContextMenu({ mouseX: e.clientX + 2, mouseY: e.clientY - 6, node, path: node.path, isFolder: node.type === 'directory' });
  };

  const handleRootContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenu({ mouseX: e.clientX + 2, mouseY: e.clientY - 6, path: '', isFolder: true });
  };

  const handleOpenDialog = async (type: 'file' | 'directory' | 'slide' | 'special') => {
    if (contextMenu) {
      // When invoked on a file, create the new item alongside it (in its folder).
      const parentPath = contextMenu.node?.type === 'file'
        ? contextMenu.path.substring(0, contextMenu.path.lastIndexOf('/'))
        : contextMenu.path;
      setDialogConfig({ open: true, type, parentPath });
      setNewItemName('');

      if (type === 'slide') {
        try {
          // Templates cascade: offer the ones that apply WHERE THE FILE WILL LIVE
          // (the target folder's `.mdp` chain), not just the workspace root's.
          const dirs = scopeConfigDirs(fileTree, `${parentPath ? parentPath + '/' : ''}_new`);
          const tmpls = await apiClient.getTemplates(dirs);
          if (tmpls.length > 0) setSelectedTemplatePath(tmpls[0].path);
          setTemplates(tmpls);
          // Parse an optional <!-- @description ... --> meta from each template.
          const descRegex = new RegExp('<' + '!--\\s*@description\\s+([\\s\\S]*?)--' + '>');
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const withDesc = await Promise.all(tmpls.map(async (t: any) => {
            try {
              const content = await apiClient.getTemplateContent(t.path);
              const m = content.match(descRegex);
              return { ...t, description: m ? m[1].trim() : undefined };
            } catch { return t; }
          }));
          setTemplates(withDesc);
        } catch (e) { console.error(e); }
      }
    }
    setContextMenu(null);
  };

  const handleSubmitCreate = async () => {
    if (!newItemName.trim()) {
      setDialogConfig({ ...dialogConfig, open: false });
      return;
    }

    let finalName = newItemName.trim();
    const { type, parentPath } = dialogConfig;

    if (type === 'special') {
      const folder = parentPath;            // e.g. '.mdp/themes'
      const sub = folder.split('/').pop();  // 'themes'
      let content = '';
      if (sub === 'themes') {
        if (!finalName.endsWith('.css')) finalName += '.css';
        content = defaultThemeContent;
      } else if (sub === 'snippets') {
        if (!finalName.endsWith('.json')) finalName += '.json';
        content = '[\n  {\n    "category": "Custom",\n    "items": [\n      { "label": "New", "text": "text", "description": "desc" }\n    ]\n  }\n]';
      } else if (sub === 'templates') {
        if (!finalName.endsWith('.slide.md')) finalName += '.slide.md';
        content = defaultTemplateContent;
      } else if (sub === 'modules') {
        if (!finalName.endsWith('.mdpmod.xml')) finalName += '.mdpmod.xml';
        content = defaultModuleContent;
      } else if (sub === 'effects') {
        if (!finalName.endsWith('.mdpfx.xml')) finalName += '.mdpfx.xml';
        content = defaultEffectContent;
      } else if (sub === 'skills') {
        // A skill is a folder: skills/<name>/SKILL.md, from the expression guide.
        const slug = skillSlug(finalName.replace(/\/?SKILL\.md$/i, ''));
        if (!slug) return;
        finalName = `${slug}/SKILL.md`;
        content = skillTemplate(slug, 'starter');
      }
      const newPath = `${folder}/${finalName}`;
      if (allPaths.has(newPath)) {
        reportError(t('"{finalName}" already exists in /{folder}.', { finalName, folder }), { title: t('Cannot Create'), severity: 'warning' });
        return;
      }
      await withProcessing(async () => {
        await apiClient.saveFile(newPath, content);
        expandParentDir(folder);
        onFileSelect(newPath);
        return [newPath];
      });
      setDialogConfig({ ...dialogConfig, open: false });
      return;
    }

    if (type === 'slide') {
      if (!finalName.endsWith('.slide.md')) finalName = finalName.replace(/\.md$/, '') + '.slide.md';
    } else if (type === 'file' && !finalName.includes('.')) {
      finalName += '.md';
    }
    const newPath = parentPath ? `${parentPath}/${finalName}` : finalName;
    if (allPaths.has(newPath)) {
      reportError(parentPath
        ? t('"{finalName}" already exists in /{folder}.', { finalName, folder: parentPath })
        : t('"{finalName}" already exists.', { finalName }), { title: t('Cannot Create'), severity: 'warning' });
      return;
    }
    await withProcessing(async () => {
      if (type === 'slide') {
        const templateContent = await apiClient.getTemplateContent(selectedTemplatePath).catch(() => '');
        // Pre-fill the cover meta (@presenter / @affiliation / @contact) from the
        // author profile that CASCADES from the target folder's `.mdp` chain
        // (nearest field wins), falling back to the machine-local app profile.
        const dirs = scopeConfigDirs(fileTree, `${parentPath ? parentPath + '/' : ''}_new`);
        const chainContents: MdpContent[] = [];
        for (const cdir of dirs) {
          try { chainContents.push(parseContent(await apiClient.readFileText(contentPath(cdir)))); } catch { chainContents.push({}); }
        }
        const author = effectiveAuthor(chainContents, {
          name: settings.authorName, affiliation: settings.authorAffiliation, email: settings.authorEmail,
        });
        const filled = applyAuthorProfile(templateContent, {
          authorName: author.name, authorAffiliation: author.affiliation, authorEmail: author.email,
        });
        await apiClient.saveFile(newPath, filled);
        if (parentPath) expandParentDir(parentPath);
        onFileSelect(newPath);
      } else if (type === 'file' || type === 'directory') {
        await apiClient.createFile(newPath, type);
        if (parentPath) expandParentDir(parentPath);
        if (type === 'file') onFileSelect(newPath);
      }
      return [newPath];
    });

    setDialogConfig({ ...dialogConfig, open: false });
  };

  const handleRenameClick = () => {
    if (contextMenu && contextMenu.node) {
      setNodeToRename(contextMenu.node);
      setNewName(contextMenu.node.name);
      setRenameDialogOpen(true);
      setContextMenu(null);
    }
  };

  const executeRename = () => {
    if (nodeToRename && newName.trim()) {
      const oldPath = nodeToRename.path;
      const basePath = oldPath.substring(0, oldPath.lastIndexOf('/'));
      const newPath = basePath ? `${basePath}/${newName.trim()}` : newName.trim();
      withProcessing(async () => {
        await apiClient.renameFile(oldPath, newPath);
        onRenameFile?.(oldPath, newPath);

        if (nodeToRename.type === 'directory') {
          setExpandedDirs(prev => {
            const next = new Set(prev);
            if (next.has(oldPath)) {
              next.delete(oldPath);
              next.add(newPath);
            }
            Array.from(next).forEach(dir => {
              if (dir.startsWith(oldPath + '/')) {
                next.delete(dir);
                next.add(dir.replace(oldPath, newPath));
              }
            });
            return next;
          });
        }
        return [oldPath, newPath];
      });
    }
    setRenameDialogOpen(false);
    setNodeToRename(null);
  };

  const executeDelete = () => {
    const paths = Array.from(selectedPaths);
    withProcessing(async () => {
      await apiClient.deleteFiles(paths);
      onDeleteFiles?.(paths);
      return paths;
    });
    setSelectedPaths(new Set());
    setDeleteDialogOpen(false);
  };

  // The folder a paste lands in: the context node's folder (its own path if it's
  // a folder, its parent if it's a file), else the explicit menu path (root = '').
  const pasteTargetDir = (): string => {
    if (!contextMenu) return '';
    if (contextMenu.node?.type === 'file') return contextMenu.path.substring(0, contextMenu.path.lastIndexOf('/'));
    return contextMenu.path;
  };

  const handleCopy = () => {
    const paths = selectedPaths.size > 0 ? Array.from(selectedPaths) : (contextMenu?.node ? [contextMenu.path] : []);
    // Don't copy virtual placeholder folders (they have no on-disk counterpart).
    const real = paths.filter(p => allPaths.has(p));
    if (real.length) setClipboard(real);
    setContextMenu(null);
  };

  const handlePaste = (targetDir: string) => {
    if (!clipboard.length) return;
    setContextMenu(null);
    if (isInGitLink(`${targetDir}/x`) || nodeByPath.get(targetDir)?.readOnly) {
      notify(t('This folder is read-only: nothing can be put into it here.'), { severity: 'info' });
      return;
    }
    withProcessing(async () => {
      const result = await apiClient.copyFiles(clipboard, targetDir);
      if (targetDir) expandParentDir(targetDir);
      // Select the freshly pasted items so they're easy to spot.
      if (result?.paths?.length) setSelectedPaths(new Set(result.paths));
      return result?.paths?.length ? result.paths : [targetDir ? `${targetDir}/*` : '*'];
    });
  };

  // Keyboard Ctrl/Cmd+V target: the selected folder, the parent of the selected
  // file, else the workspace root.
  const keyboardPasteTarget = (): string => {
    const sel = Array.from(selectedPaths);
    if (sel.length >= 1) {
      const n = nodeByPath.get(sel[0]);
      if (n) return n.type === 'directory' ? n.path : n.path.substring(0, n.path.lastIndexOf('/'));
    }
    return '';
  };

  const handleDragStart = (e: React.DragEvent, node: FileNode) => {
    e.stopPropagation();
    const pathsToMove = selectedPaths.has(node.path) ? Array.from(selectedPaths) : [node.path];
    e.dataTransfer.setData('application/json', JSON.stringify({ type: 'internal_move', paths: pathsToMove }));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, node?: FileNode) => {
    if (!isFileTreeDrag(e)) return; // let Dockview tab drags pass through
    e.preventDefault(); e.stopPropagation();
    // nothing can be put into a read-only folder (a git link, a shared root's .mdp)
    if (node?.readOnly) { e.dataTransfer.dropEffect = 'none'; setDragOverPath(null); return; }
    if (node && node.type === 'directory') setDragOverPath(node.path);
    else setDragOverPath('');
  };

  const fileToBase64 = (file: File): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const uploadEntry = async (entry: any, basePath: string) => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve) => entry.file(resolve));
      const base64 = await fileToBase64(file);
      await apiClient.saveFile(`${basePath}/${file.name}`.replace(/^\//, ''), base64, true);
    } else if (entry.isDirectory) {
      const targetDirPath = `${basePath}/${entry.name}`.replace(/^\//, '');
      await apiClient.createFile(targetDirPath, 'directory');
      const dirReader = entry.createReader();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const entries = await new Promise<any[]>((resolve) => dirReader.readEntries(resolve));
      for (const child of entries) await uploadEntry(child, targetDirPath);
    }
  };

  const handleDrop = async (e: React.DragEvent, targetNode?: FileNode) => {
    if (!isFileTreeDrag(e)) return; // let Dockview tab drags pass through
    e.preventDefault(); e.stopPropagation();
    setDragOverPath(null);
    const targetDir = targetNode ? (targetNode.type === 'directory' ? targetNode.path : targetNode.path.substring(0, targetNode.path.lastIndexOf('/'))) : '';
    if (targetNode?.readOnly || isInGitLink(`${targetDir}/x`)) {
      notify(t('This folder is read-only: nothing can be put into it here.'), { severity: 'info' });
      return;
    }

    try {
      const data = e.dataTransfer.getData('application/json');
      if (data) {
        const payload = JSON.parse(data);
        if (payload.type === 'internal_move') {
           if (payload.paths.some((p: string) => targetDir === p || targetDir.startsWith(p + '/'))) return;
           // moving takes a file out of its folder: not out of a read-only git link
           if (payload.paths.some((p: string) => isInGitLink(p))) {
             notify(t('Files in a git link are read-only: copy them (Ctrl+C, Ctrl+V) instead of moving them.'), { severity: 'info' });
             return;
           }
           await withProcessing(async () => {
             await apiClient.moveFile(payload.paths, targetDir);
             // Moved = renamed: the open tabs and the bookmarks follow (each item
             // keeps its name in the folder it is dropped on).
             const touched: string[] = [];
             for (const p of payload.paths as string[]) {
               const to = targetDir ? `${targetDir}/${p.slice(p.lastIndexOf('/') + 1)}` : p.slice(p.lastIndexOf('/') + 1);
               touched.push(p, to);
               if (to !== p) onRenameFile?.(p, to);
             }
             return touched;
           });
           return;
        }
      }

      const items = e.dataTransfer.items;
      if (items && items.length > 0) {
        setIsProcessing(true);
        // the entries first: a DataTransfer's items are gone after the first await
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const entries: any[] = [];
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.kind === 'file') {
            const entry = item.webkitGetAsEntry();
            if (entry) entries.push(entry);
          }
        }
        const placed: string[] = [];
        for (const entry of entries) {
          await uploadEntry(entry, targetDir);
          placed.push(`${targetDir ? `${targetDir}/` : ''}${entry.name}`);
        }
        // only the folder the files were put in is listed again
        refreshAfter(placed.length ? placed : null);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsProcessing(false);
    }
  };

  const ctxParts = contextMenu?.path ? contextMenu.path.split('/') : [];
  const ctxIsFile = contextMenu?.node?.type === 'file';
  // A file sitting directly inside a special folder (e.g. .mdp/themes/foo.css)
  // should offer that folder's specialized "New X File" instead of the generic
  // items. `ctxParts[1]` is the subfolder name ('themes').
  const ctxFileInSpecial = ctxIsFile && ctxParts.length === 3 && ctxParts[0] === MDP_DIR && (SPECIAL_SUBFOLDERS as readonly string[]).includes(ctxParts[1]);
  // The `.mdp` container itself is "special" (protected) but is not a leaf asset
  // folder, so it shows no "New X File" item.
  const ctxIsMdpRoot = contextMenu?.node?.name === MDP_DIR;
  // a node in a read-only place (a git link and everything in it; a shared root's .mdp): nothing
  // is made, pasted, renamed or deleted there — except the git link FILE itself, which is the
  // person's own setting
  const ctxNode = contextMenu?.node;
  const ctxIsGit = !!ctxNode?.isLink && ctxNode.linkType === 'git';
  const ctxReadOnly = !!ctxNode?.readOnly || isInGitLink(contextMenu?.path);
  const ctxGitRoot = ctxIsGit ? contextMenu!.path : gitLinkRootOf(contextMenu?.path);
  const ctxGitNode = ctxGitRoot ? nodeByPath.get(ctxGitRoot) : undefined;
  // what "Fix the connection…" acts on: the git link's problem, or an SSH link's
  const ctxSshNode = ctxNode?.isLink && ctxNode.linkType === 'ssh' ? (nodeByPath.get(contextMenu!.path) || ctxNode) : undefined;
  const ctxFix: { path: string; name: string; problem: LinkProblem } | null = ctxGitRoot && ctxGitNode && (ctxGitNode.linkProblem || ctxGitNode.git?.problem)
    ? { path: ctxGitRoot, name: ctxGitNode.name, problem: (ctxGitNode.linkProblem || ctxGitNode.git?.problem)! }
    : (ctxSshNode?.linkProblem ? { path: contextMenu!.path, name: ctxSshNode.name, problem: ctxSshNode.linkProblem } : null);
  const ctxShowGenericNew = !contextMenu?.node?.isSpecial && !ctxFileInSpecial && (contextMenu?.isFolder || ctxIsFile) && !ctxReadOnly;

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', position: 'relative', bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text-secondary)' }}>
      {!section && (
      <Box sx={{ height: 41, minHeight: 41, maxHeight: 41, flexShrink: 0, borderBottom: '1px solid var(--app-border)', bgcolor: 'var(--app-bg-editor)', overflow: 'hidden', boxSizing: 'border-box', display: 'flex', alignItems: 'center' }}>
        <Tabs
          value={leftTabIndex} onChange={(_, val) => setLeftTabIndex(val)} variant="fullWidth"
          sx={{
            flex: 1, minHeight: 40, height: 40,
            '& .MuiTabs-indicator': { backgroundColor: 'var(--app-accent)', height: '2px' },
            '& .MuiTab-root': { color: 'var(--app-text-disabled)', '&.Mui-selected': { color: '#ffffff' } }
          }}
        >
          <Tab label={t('Thumbnail')} />
          <Tab label={t('Files')} />
          <Tab label={t('Bookmarks')} />
        </Tabs>
      </Box>
      )}

      {isProcessing && (
        <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, bgcolor: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <CircularProgress color="primary" />
        </Box>
      )}

      <Box sx={{ flexGrow: 1, overflow: 'hidden' }}>
        <CustomTabPanel value={activeIndex} index={0}>
          {currentFileName && currentFileType === 'markdown' ? (
            <div
              className="thumbnail-list"
              tabIndex={0}
              style={{ outline: 'none' }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  onNav?.(1);
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  onNav?.(-1);
                }
              }}
            >
              {slides.map((slide, index) => (
                <div
                  key={index}
                  ref={index === currentSlideIndex ? activeThumbRef : undefined}
                  style={{ opacity: slide.isHidden ? 0.5 : 1, marginBottom: '20px', position: 'relative' }}
                >
                  <ThumbCheckMark deck={currentFileName} slide={index + 1} />
                  <SlideThumbnail
                    htmlContent={slide.html} raw={slide.raw} slideSize={slideSize} className={slide.className}
                    basePath={currentFileName.includes('/') ? currentFileName.slice(0, currentFileName.lastIndexOf('/')) : ''}
                    isActive={index === currentSlideIndex} onClick={() => onSlideSelect(index)}
                    isCover={slide.isCover} isHidden={slide.isHidden} pageNumber={slide.pageNumber}
                    header={slide.header} footer={slide.footer} drawings={drawings[index]}
                  />
                </div>
              ))}
            </div>
          ) : currentFileName && currentFileType === 'pdf' ? (
            <PdfThumbnails path={currentFileName} version={lastUpdated} />
          ) : (
            <Typography variant="body1" sx={{ color: 'var(--app-text-disabled)', textAlign: 'center', p: 2 }}>
              {currentFileName ? t('Thumbnails available for slides and PDFs.') : t('No file selected.')}
            </Typography>
          )}
        </CustomTabPanel>

        <CustomTabPanel value={activeIndex} index={1} noScroll>
          <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            <SearchBox
              query={query} onQueryChange={setQuery}
              status={indexStatus} placeholder={t('Search slides — title, headings, slide text…')}
            />
            {searchActive ? (
              <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', bgcolor: 'var(--app-bg-panel)', pb: 10 }}>
                <SearchResults results={searchResults} onOpen={handleOpenResult} />
              </Box>
            ) : (
            <Box
              tabIndex={0}
              onKeyDown={(e) => {
                if (!(e.ctrlKey || e.metaKey)) return;
                const k = e.key.toLowerCase();
                if (k === 'c' && selectedPaths.size > 0) { e.preventDefault(); handleCopy(); }
                else if (k === 'v' && clipboard.length > 0) { e.preventDefault(); handlePaste(keyboardPasteTarget()); }
              }}
              onDragOver={handleDragOver} onDrop={handleDrop} onDragEnd={() => setDragOverPath(null)} onDragLeave={() => setDragOverPath(null)} onClick={() => setSelectedPaths(new Set())} onContextMenu={handleRootContextMenu}
              sx={{ p: 1, flex: 1, minHeight: 0, color: 'var(--app-text-secondary)', fontSize: '0.9rem', overflowY: 'auto', bgcolor: 'var(--app-bg-panel)', pb: 10, outline: dragOverPath === '' ? '2px dashed var(--app-accent)' : 'none', outlineOffset: '-2px' }}
            >
              {visibleFileTree.length > 0 ? (
                visibleFileTree.map(node => (
                  <FileTreeItem
                    key={node.path} node={node} level={0}
                    selectedPaths={selectedPaths} expandedDirs={expandedDirs} dragOverPath={dragOverPath} loadingLinks={loadingLinks}
                    onSelect={handleSelect} onDoubleClick={handleDoubleClick} onToggleExpand={handleToggleExpand} onContextMenu={handleContextMenu}
                    onDragStart={handleDragStart} onDragOver={handleDragOver} onDrop={handleDrop} onLinkProblem={openGitProblem}
                  />
                ))
              ) : (
                <Typography variant="body1" sx={{ color: 'var(--app-text-disabled)', textAlign: 'center', p: 2, pointerEvents: 'none' }}>{t('Drag & Drop files here')}</Typography>
              )}
            </Box>
            )}
          </Box>
        </CustomTabPanel>

        <CustomTabPanel value={activeIndex} index={2} noScroll>
          <Box sx={{ p: 1, height: '100%', color: 'var(--app-text-secondary)', overflowY: 'auto', bgcolor: 'var(--app-bg-panel)', pb: 10 }}>
            <BookmarkList
              bookmarks={bookmarks}
              onFileSelect={onFileSelect}
              onRemove={onToggleBookmark}
              onReorder={(from, to) => onReorderBookmark?.(from, to)}
              onUpdate={(path, changes) => onUpdateBookmark?.(path, changes)}
              presence={presence}
            />
          </Box>
        </CustomTabPanel>
      </Box>

      <Menu
        open={contextMenu !== null}
        onClose={() => setContextMenu(null)}
        anchorReference="anchorPosition"
        anchorPosition={contextMenu ? { top: contextMenu.mouseY, left: contextMenu.mouseX } : undefined}
      >
        {contextMenu?.node?.isSpecial && !ctxIsMdpRoot && contextMenu.node.name !== 'fonts' ? (
          // (fonts are added through Configure (.mdp) → Fonts, not as blank files)
          <MenuItem onClick={() => handleOpenDialog('special')}>
            <ListItemIcon><NoteAddIcon fontSize="small" color="secondary" /></ListItemIcon>
            {contextMenu.node.name === 'skills' ? t('New Skill') : newSpecialFileLabel(contextMenu.node.name)}
          </MenuItem>
        ) : ctxFileInSpecial ? (
          <MenuItem onClick={() => handleOpenDialog('special')}>
            <ListItemIcon><NoteAddIcon fontSize="small" color="secondary" /></ListItemIcon>
            {newSpecialFileLabel(ctxParts[1])}
          </MenuItem>
        ) : (
          ctxShowGenericNew && [
            <MenuItem key="new-slide" onClick={() => handleOpenDialog('slide')}>
              <ListItemIcon><SlideshowIcon fontSize="small" color="primary" /></ListItemIcon> {t('New Slide')}
            </MenuItem>,
            <MenuItem key="new-file" onClick={() => handleOpenDialog('file')}>
              <ListItemIcon><NoteAddIcon fontSize="small" /></ListItemIcon> {t('New File')}
            </MenuItem>,
            <MenuItem key="new-folder" onClick={() => handleOpenDialog('directory')}>
              <ListItemIcon><CreateNewFolderIcon fontSize="small" /></ListItemIcon> {t('New Folder')}
            </MenuItem>,
            ...(linksAvailable ? [<MenuItem key="new-link" onClick={() => {
              const parentPath = contextMenu?.node?.type === 'file'
                ? contextMenu.path.substring(0, contextMenu.path.lastIndexOf('/'))
                : (contextMenu?.path ?? '');
              setLinkDialog({ open: true, parentPath });
              setContextMenu(null);
            }}>
              <ListItemIcon><LinkIcon fontSize="small" /></ListItemIcon> {t('Add Link (.mdplink)…')}
            </MenuItem>] : []),
            ...(linksAvailable || sharedServer ? [<MenuItem key="new-git-link" onClick={() => {
              const parentPath = contextMenu?.node?.type === 'file'
                ? contextMenu.path.substring(0, contextMenu.path.lastIndexOf('/'))
                : (contextMenu?.path ?? '');
              setGitDialog({ open: true, parentPath });
              setContextMenu(null);
            }}>
              <ListItemIcon><SourceIcon fontSize="small" /></ListItemIcon> {t('Add a git link (.mdpgitrepos)…')}
            </MenuItem>] : [])
          ]
        )}
        {(ctxFileInSpecial || ctxShowGenericNew) && (contextMenu?.node || clipboard.length > 0) && <Divider />}

        {contextMenu?.node && !contextMenu.node.isSpecial && (
          <MenuItem onClick={handleCopy}>
            <ListItemIcon><ContentCopyIcon fontSize="small" /></ListItemIcon>
            {selectedPaths.size > 1 ? t('Copy ({n})', { n: selectedPaths.size }) : t('Copy')}
          </MenuItem>
        )}
        {clipboard.length > 0 && !ctxReadOnly && (
          <MenuItem onClick={() => handlePaste(pasteTargetDir())}>
            <ListItemIcon><ContentPasteIcon fontSize="small" /></ListItemIcon>
            {clipboard.length > 1 ? t('Paste ({n})', { n: clipboard.length }) : t('Paste')}
          </MenuItem>
        )}
        {contextMenu?.node?.isLink && (
          <MenuItem onClick={() => {
            if (ctxIsGit) setGitDialog({ open: true, parentPath: '', editPath: contextMenu.path });
            else setLinkDialog({ open: true, parentPath: '', editPath: contextMenu.path });
            setContextMenu(null);
          }}>
            <ListItemIcon><SettingsIcon fontSize="small" /></ListItemIcon> {ctxIsGit ? t('Git link settings…') : t('Link settings…')}
          </MenuItem>
        )}
        {ctxFix && (
          <MenuItem onClick={() => {
            setGitProblem(ctxFix);
            setContextMenu(null);
          }}>
            <ListItemIcon><WarningAmberIcon fontSize="small" sx={{ color: '#f59e0b' }} /></ListItemIcon> {t('Fix the connection…')}
          </MenuItem>
        )}
        {ctxGitRoot && (
          <MenuItem onClick={() => { const root = ctxGitRoot; setContextMenu(null); void checkGitLink(root); }}>
            <ListItemIcon><SyncIcon fontSize="small" /></ListItemIcon> {t('Check for a newer commit')}
          </MenuItem>
        )}
        {ctxGitRoot && ctxGitNode?.git?.web && (
          <MenuItem onClick={() => { const p = contextMenu!.path; setContextMenu(null); void openOnWeb(p); }}>
            <ListItemIcon><OpenInNewIcon fontSize="small" /></ListItemIcon> {t('Open on the web')}
          </MenuItem>
        )}
        {ctxGitRoot && ctxGitNode?.git?.clone && (
          <MenuItem onClick={() => { const cmd = ctxGitNode.git!.clone!; setContextMenu(null); void copyCloneCommand(cmd); }}>
            <ListItemIcon><ContentCopyIcon fontSize="small" /></ListItemIcon> {t('Copy the clone command')}
          </MenuItem>
        )}
        {((contextMenu?.node?.isLink && contextMenu.node.linkType === 'ssh') || (ctxIsGit && !!ctxNode?.git?.jump)) && (
          <MenuItem onClick={async () => {
            const next = !sshBypassJump; setSshBypassJump(next);
            await apiClient.setSshBypassJump(next).catch(() => {});
            setContextMenu(null); onManualRefresh();
          }}>
            <ListItemIcon>{sshBypassJump ? <HubIcon fontSize="small" /> : <CheckIcon fontSize="small" />}</ListItemIcon>
            {sshBypassJump ? t('Use jump host (this machine)') : t('Using jump host — click to connect directly')}
          </MenuItem>
        )}
        {contextMenu?.node?.isLink && contextMenu.node.linkType === 'ssh' && (
          <MenuItem onClick={() => { setCacheDialogOpen(true); setContextMenu(null); }}>
            <ListItemIcon><StorageIcon fontSize="small" /></ListItemIcon> {t('Offline cache…')}
          </MenuItem>
        )}
        {linksAvailable && contextMenu?.node && contextMenu.node.type === 'file' && contextMenu.node.name.endsWith('.slide.md') && (
          <MenuItem onClick={async () => {
            const p = contextMenu.path; setContextMenu(null);
            notify(t('Caching deck for offline…'), { severity: 'info' });
            try {
              const r = await apiClient.prefetchDeck(p);
              if (r.error) reportError(t('Could not cache the deck for offline.'), { detail: r.error });
              else notify(r.fail
                ? t('Cached for offline: deck + {ok}/{total} referenced files ({fail} failed).', { ok: r.ok, total: r.total, fail: r.fail })
                : t('Cached for offline: deck + {ok}/{total} referenced files.', { ok: r.ok, total: r.total }));
            } catch (e) { reportError(t('Could not cache the deck for offline.'), { detail: e }); }
          }}>
            <ListItemIcon><CloudDownloadIcon fontSize="small" /></ListItemIcon> {t('Pin deck for offline')}
          </MenuItem>
        )}
        {contextMenu?.node && !contextMenu.node.isSpecial && !contextMenu.node.isLink && !ctxReadOnly && (
          <MenuItem onClick={handleRenameClick} disabled={selectedPaths.size > 1}>
            <ListItemIcon><DriveFileRenameOutlineIcon fontSize="small" /></ListItemIcon> {t('Rename')}
          </MenuItem>
        )}
        {/* A file or a folder (a link too): a folder's bookmark opens it in this tree. */}
        {contextMenu?.node && (
          <MenuItem onClick={() => { onToggleBookmark(contextMenu.path, contextMenu.isFolder ? 'folder' : 'file'); setContextMenu(null); }}>
            <ListItemIcon>
              {isBookmarked(contextMenu.path) ? <BookmarkIcon fontSize="small" color="primary" /> : <BookmarkBorderIcon fontSize="small" />}
            </ListItemIcon>
            {isBookmarked(contextMenu.path) ? t('Remove Bookmark') : t('Add Bookmark')}
          </MenuItem>
        )}
        {contextMenu?.node && !contextMenu.node.isSpecial && (!ctxReadOnly || (ctxIsGit && !isInGitLink(contextMenu.path))) && (
          <MenuItem onClick={() => { setDeleteDialogOpen(true); setContextMenu(null); }} sx={{ color: 'error.main' }}>
            <ListItemIcon><DeleteIcon fontSize="small" color="error" /></ListItemIcon> {t('Delete')}
          </MenuItem>
        )}
        {/* Electron only: open this folder (or the workspace root) in the OS file manager. */}
        {contextMenu?.node && isMdpFolder(contextMenu.node) && (
          <MenuItem onClick={() => { setConfigureMdp({ open: true, configDir: contextMenu.path }); setContextMenu(null); }}>
            <ListItemIcon><TuneIcon fontSize="small" /></ListItemIcon> {t('Configure (.mdp)…')}
          </MenuItem>
        )}
        {/* Hidden for remote (SSH) links and anything beneath them — they have no
            local path to reveal. A LOCAL link reveals its target folder. */}
        {isElectron() && contextMenu?.isFolder && !contextMenu?.node?.isVirtual && !contextMenu?.node?.remote && (
          <MenuItem onClick={() => { apiClient.openInFileManager(contextMenu.path); setContextMenu(null); }}>
            <ListItemIcon><LaunchIcon fontSize="small" /></ListItemIcon>
            {/Mac/i.test(navigator.userAgent) ? t('Reveal in Finder') : (/Win/i.test(navigator.userAgent) ? t('Reveal in Explorer') : t('Reveal in File Manager'))}
          </MenuItem>
        )}
        <Divider />
        <MenuItem onClick={() => { onManualRefresh(); setContextMenu(null); }}>
          <ListItemIcon><RefreshIcon fontSize="small" /></ListItemIcon> {t('Refresh')}
        </MenuItem>
      </Menu>

      <Dialog open={renameDialogOpen} onClose={() => setRenameDialogOpen(false)}>
        <DialogTitle>{t('Rename')}</DialogTitle>
        <DialogContent>
          <TextField autoFocus margin="dense" label={t('New Name')} fullWidth variant="standard" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && executeRename()} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenameDialogOpen(false)}>{t('Cancel')}</Button>
          <Button onClick={executeRename} variant="contained">{t('Rename')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={deleteDialogOpen} onClose={() => setDeleteDialogOpen(false)}>
        <DialogTitle>{t('Confirm Delete')}</DialogTitle>
        <DialogContent>
          <Typography>{t('Are you sure you want to delete {size} item(s)?', { size: selectedPaths.size })}</Typography>
          <Typography variant="caption" color="error">{t('This action cannot be undone.')}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDialogOpen(false)}>{t('Cancel')}</Button>
          <Button onClick={executeDelete} variant="contained" color="error">{t('Delete')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={dialogConfig.open} onClose={() => setDialogConfig({ ...dialogConfig, open: false })} fullWidth maxWidth="sm">
        <DialogTitle>
          {createTitle(dialogConfig.type, dialogConfig.parentPath)}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <TextField
            autoFocus
            label={t('Name')}
            fullWidth
            variant="standard"
            value={newItemName}
            onChange={(e) => setNewItemName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleSubmitCreate(); }}
          />
          {dialogConfig.type === 'slide' && templates.length > 0 && (
            <Box>
              <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mb: 1 }}>{t('Template')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 1, maxHeight: 320, overflowY: 'auto', pr: 0.5 }}>
                {templates.map(t => {
                  const selected = t.path === selectedTemplatePath;
                  const label = t.name.replace(/\.slide\.md$/i, '').replace(/\.md$/i, '');
                  return (
                    <Box
                      key={t.path}
                      onClick={() => setSelectedTemplatePath(t.path)}
                      sx={{
                        cursor: 'pointer', p: 1.5, borderRadius: 1.5,
                        border: selected ? '2px solid var(--app-accent)' : '1px solid #e0e0e0',
                        bgcolor: selected ? 'rgba(59,130,246,0.06)' : 'transparent',
                        display: 'flex', flexDirection: 'column', gap: 0.5, minHeight: 84,
                        transition: 'border-color 0.1s', '&:hover': { borderColor: 'var(--app-accent)' },
                      }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                        <SlideshowIcon fontSize="small" sx={{ color: t.isCustom ? 'secondary.main' : 'primary.main' }} />
                        <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>{label}</Typography>
                      </Box>
                      {t.description && (
                        <Typography variant="caption" color="textSecondary" sx={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                          {t.description}
                        </Typography>
                      )}
                    </Box>
                  );
                })}
              </Box>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogConfig({ ...dialogConfig, open: false })}>{t('Cancel')}</Button>
          <Button variant="contained" onClick={handleSubmitCreate} disabled={!newItemName.trim()}>
            {t('Create')}
          </Button>
        </DialogActions>
      </Dialog>

      <MdpLinkDialog
        open={linkDialog.open}
        parentPath={linkDialog.parentPath}
        editPath={linkDialog.editPath}
        onClose={() => setLinkDialog({ open: false, parentPath: '' })}
        onCreated={(path) => { if (onLinkChanged) onLinkChanged(path); else onManualRefresh(); }}
        onRenamed={(from, to) => onRenameFile?.(from, to)}
      />
      <GitLinkDialog
        open={gitDialog.open}
        parentPath={gitDialog.parentPath}
        editPath={gitDialog.editPath}
        onClose={() => setGitDialog({ open: false, parentPath: '' })}
        onCreated={(path) => { if (onLinkChanged) onLinkChanged(path); else onManualRefresh(); }}
        onRenamed={(from, to) => onRenameFile?.(from, to)}
      />
      <GitLinkProblemDialog
        open={!!gitProblem}
        linkName={gitProblem?.name || ''}
        problem={gitProblem?.problem || null}
        onClose={() => setGitProblem(null)}
        onResolved={() => { const p = gitProblem?.path; if (p) void onLoadLinkChildren?.(p); }}
      />
      <OfflineCacheDialog open={cacheDialogOpen} onClose={() => setCacheDialogOpen(false)} />
      <ConfigureMdpDialog open={configureMdp.open} configDir={configureMdp.configDir} fileTree={fileTree}
        onClose={() => setConfigureMdp({ open: false, configDir: null })}
        onOpenFile={(p) => { setConfigureMdp({ open: false, configDir: null }); onFileSelect(p); }} />
    </Box>
  );
};