import { useCallback, useEffect, useRef } from 'react';
import {
  DockviewReact,
  themeAbyss,
  themeLight,
  type DockviewReadyEvent,
  type DockviewApi,
  type IDockviewPanelProps,
  type IDockviewPanelHeaderProps,
  type IWatermarkPanelProps,
} from 'dockview';
import 'dockview/dist/styles/dockview.css';
import { useAppSettings } from '../../../features/settings/AppSettingsContext';

import {
  ExplorerPanel,
  ThumbnailsPanel,
  BookmarksPanel,
  SnippetsPanel,
  ImagesPanel,
  PreviewPanel,
  FileEditorPanel,
  FileTab,
} from './DockPanels';
import { EmptyState } from '../../../features/editor/components/EmptyState';
import { StoryPanel, SlidePlanPanel, ChecksPanel, StrategyPanel, PersonasPanel, ReviewDockPanel, AiFolderPanel, AiJobsPanel } from '../../../features/aiSupport/AiPanels';
import { useEditor, type EditorSharedProps } from './DockContext';
import {
  LAYOUT_KEY, LAYOUT_KEY_V3, LAYOUT_KEY_V4, RESET_LAYOUT_EVENT, TOGGLE_PANEL_EVENT, SHOW_PANEL_EVENT, VISIBLE_PANELS_EVENT, REQUEST_VISIBLE_EVENT, STATIC_PANELS,
  migrateLayoutV4,
} from './dockShared';
import { t, useLang } from '../../../i18n';

// The default layout's side columns. A panel opened again (View → Panels) joins the
// panels of ITS side — before 2026-12-17 every one went into the left group, so
// Bookmarks reopened beside the Explorer.
const LEFT_GROUP_IDS = ['explorer', 'thumbnails'];
const RIGHT_GROUP_IDS = ['bookmarks', 'images', 'snippets', 'review', 'personas', 'aiFolder', 'aiJobs'];
// wide AI panels: tabs of the Preview's own group (the Preview stays in front)
const PREVIEW_GROUP_IDS = ['story', 'slidePlan', 'checks', 'strategy'];

const FILE_PREFIX = 'file:';
const fileId = (tabId: string) => `${FILE_PREFIX}${tabId}`;
const baseName = (path: string) => path.split('/').pop() || path;
const isImagePath = (path: string) => /\.(png|jpe?g|gif|svg|webp|bmp|ico)$/i.test(path);

const components: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  explorer: () => <ExplorerPanel />,
  thumbnails: () => <ThumbnailsPanel />,
  bookmarks: () => <BookmarksPanel />,
  snippets: () => <SnippetsPanel />,
  images: () => <ImagesPanel />,
  story: (props) => <StoryPanel panelApi={props.api} containerApi={props.containerApi} />,
  slidePlan: () => <SlidePlanPanel />,
  checks: (props) => <ChecksPanel panelApi={props.api} containerApi={props.containerApi} />,
  strategy: (props) => <StrategyPanel panelApi={props.api} containerApi={props.containerApi} />,
  personas: () => <PersonasPanel />,
  review: () => <ReviewDockPanel />,
  aiFolder: () => <AiFolderPanel />,
  aiJobs: (props) => <AiJobsPanel panelApi={props.api} containerApi={props.containerApi} />,
  preview: () => <PreviewPanel />,
  fileEditor: (props) => <FileEditorPanel {...(props as IDockviewPanelProps<{ tabId: string }>)} />,
};

const tabComponents: Record<string, React.FunctionComponent<IDockviewPanelHeaderProps>> = {
  fileTab: (props) => <FileTab {...(props as IDockviewPanelHeaderProps<{ tabId: string }>)} />,
};

const watermarkComponent: React.FunctionComponent<IWatermarkPanelProps> = () => <EmptyState />;

function buildDefaultLayout(api: DockviewApi) {
  api.clear();
  // Three columns: [Thumbnails / Explorer] | [Preview / (editor)] | [Bookmarks / Images / Snippets].
  // The file editor docks BELOW Preview in the centre column (see reconcile()).
  // Centre column (Preview takes the remaining width).
  api.addPanel({ id: 'preview', component: 'preview', title: t('Preview') });
  // Left column: Thumbnails (top) over Explorer (bottom), ~300px wide.
  api.addPanel({ id: 'thumbnails', component: 'thumbnails', title: t('Thumbnails'), position: { referencePanel: 'preview', direction: 'left' }, initialWidth: 300 });
  api.addPanel({ id: 'explorer', component: 'explorer', title: t('Explorer'), position: { referencePanel: 'thumbnails', direction: 'below' } });
  // Right column: Bookmarks / Images / Snippets stacked, ~340px wide.
  api.addPanel({ id: 'bookmarks', component: 'bookmarks', title: t('Bookmarks'), position: { referencePanel: 'preview', direction: 'right' }, initialWidth: 340 });
  api.addPanel({ id: 'images', component: 'images', title: t('Images'), position: { referencePanel: 'bookmarks', direction: 'below' } });
  api.addPanel({ id: 'snippets', component: 'snippets', title: t('Snippets'), position: { referencePanel: 'images', direction: 'below' } });
  // Working with an AI: Story and Slide Plan are tabs of the Preview's own group (the graph wants the
  // preview's size — the Preview stays in front, so someone who only presents never
  // sees it); Review and AI Folder are tabs beside Bookmarks.
  addAiPanels(api);
  api.getPanel('preview')?.api.setActive();
  api.getPanel('bookmarks')?.api.setActive();
  api.getPanel('explorer')?.api.setActive();
  // The right column's top group (Bookmarks / Review / AI Folder) gets most of its
  // height — the Review needs the room; Images and Snippets share the rest.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const g = api.getPanel('bookmarks')?.group;
    if (g && api.height > 300) g.api.setSize({ height: Math.round(api.height * 0.58) });
  }));
}

/** The AI panels where the default layout has them, each only when it is not there:
 *  Story in the Preview's group, Review and AI Folder beside Bookmarks. The panel in
 *  front of each group stays in front. */
function addAiPanels(api: DockviewApi) {
  const front = api.panels.filter(p => p.api.isActive || p.group?.activePanel?.id === p.id).map(p => p.id);
  for (const id of ['story', 'slidePlan', 'checks', 'strategy', 'review', 'personas', 'aiFolder', 'aiJobs']) addStaticPanel(api, id);
  for (const id of front) api.getPanel(id)?.api.setActive();
}

function addStaticPanel(api: DockviewApi, id: string) {
  const meta = STATIC_PANELS.find(p => p.id === id);
  if (!meta || api.getPanel(id)) return;

  if (PREVIEW_GROUP_IDS.includes(id)) {
    // the graph / the table wants room: a tab of the Preview's group (else beside the editor)
    const fileAnchor = api.panels.find(p => p.id.startsWith(FILE_PREFIX))?.id;
    const anchor = api.getPanel('preview') ? 'preview' : fileAnchor;
    api.addPanel({ id, component: id, title: t(meta.title), ...(anchor ? { position: { referencePanel: anchor, direction: 'within' as const } } : {}) });
    return;
  }

  if (id === 'preview') {
    const fileAnchor = api.panels.find(p => p.id.startsWith(FILE_PREFIX))?.id;
    const leftAnchor = LEFT_GROUP_IDS.find(pid => api.getPanel(pid));
    const position = fileAnchor
      ? { referencePanel: fileAnchor, direction: 'above' as const }
      : leftAnchor
        ? { referencePanel: leftAnchor, direction: 'right' as const }
        : undefined;
    api.addPanel({ id, component: 'preview', title: t(meta.title), ...(position ? { position } : {}) });
    return;
  }

  const right = RIGHT_GROUP_IDS.includes(id);
  const side = right ? RIGHT_GROUP_IDS : LEFT_GROUP_IDS;
  const groupAnchor = side.filter(pid => pid !== id).find(pid => api.getPanel(pid));
  const position = groupAnchor
    ? { referencePanel: groupAnchor, direction: 'within' as const }
    : api.getPanel('preview')
      ? { referencePanel: 'preview', direction: (right ? 'right' : 'left') as 'right' | 'left' }
      : undefined;
  api.addPanel({
    id,
    component: id,
    title: t(meta.title),
    ...(position ? { position } : {}),
    ...(!groupAnchor ? { initialWidth: right ? 360 : 280 } : {}),
  });
}

/** The panels' tab names in the app's language — a saved layout keeps the names it was
 *  saved with, and the language can change while the dock is open. */
function retitleStaticPanels(api: DockviewApi) {
  for (const meta of STATIC_PANELS) {
    const p = api.getPanel(meta.id);
    const title = t(meta.title);
    if (p && p.title !== title) p.api.setTitle(title);
  }
}

function toggleStaticPanel(api: DockviewApi, id: string) {
  const existing = api.getPanel(id);
  if (existing) api.removePanel(existing);
  else addStaticPanel(api, id);
}

function broadcastVisiblePanels(api: DockviewApi) {
  const ids = api.panels.map(p => p.id);
  window.dispatchEvent(new CustomEvent(VISIBLE_PANELS_EVENT, { detail: { ids } }));
}

function reconcile(
  api: DockviewApi,
  editor: EditorSharedProps,
  syncing: { current: boolean },
  lastActive: { current: string | undefined },
) {
  const { tabs, activeTabIndex } = editor;
  syncing.current = true;
  try {
    const filePanels = api.panels.filter(p => p.id.startsWith(FILE_PREFIX));
    let anchorId: string | undefined = filePanels[0]?.id;

    for (const tab of tabs) {
      if (isImagePath(tab.path)) continue;
      const id = fileId(tab.id);
      const existing = api.getPanel(id);
      if (existing) {
        if (existing.title !== baseName(tab.path)) existing.api.setTitle(baseName(tab.path));
        continue;
      }
      const position = anchorId
        ? { referencePanel: anchorId, direction: 'within' as const }
        : api.getPanel('preview')
          ? { referencePanel: 'preview', direction: 'below' as const }
          : undefined;
      api.addPanel({
        id,
        component: 'fileEditor',
        tabComponent: 'fileTab',
        title: baseName(tab.path),
        params: { tabId: tab.id },
        renderer: 'always',
        ...(position ? { position } : {}),
      });
      if (!anchorId) anchorId = id;
    }

    for (const panel of api.panels.filter(p => p.id.startsWith(FILE_PREFIX))) {
      const tabId = (panel.params as { tabId?: string } | undefined)?.tabId;
      if (!tabs.some(t => t.id === tabId)) api.removePanel(panel);
    }

    const active = tabs[activeTabIndex];
    const desiredId = active ? fileId(active.id) : undefined;
    if (
      desiredId &&
      lastActive.current !== active!.id &&
      api.activePanel?.id !== desiredId
    ) {
      api.getPanel(desiredId)?.api.setActive();
    }
    lastActive.current = active?.id;
  } finally {
    syncing.current = false;
  }
}

export function EditorDock() {
  const { appThemeVariant } = useAppSettings();
  const apiRef = useRef<DockviewApi | null>(null);
  const syncingRef = useRef(false);
  const lastActiveRef = useRef<string | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement>(null);

  const lang = useLang();
  useEffect(() => { if (apiRef.current) retitleStaticPanels(apiRef.current); }, [lang]);

  const editor = useEditor();
  const editorRef = useRef<EditorSharedProps>(editor);
  useEffect(() => { editorRef.current = editor; });

  const tabsKey = editor.tabs.map(t => t.id).join(',');

  // Force the Dockview grid to fill its live container. `api.fromJSON()` restores
  // the SAVED grid size (which may be from a smaller window), and Dockview's
  // internal observer only reacts to container-size CHANGES — so a stale/short
  // layout (or a reconcile that doesn't change the outer size) would otherwise
  // leave the grid too short, exposing the page background as a blank area.
  const fitLayout = useCallback(() => {
    const el = rootRef.current;
    const api = apiRef.current;
    if (el && api && el.clientWidth > 0 && el.clientHeight > 0) {
      api.layout(el.clientWidth, el.clientHeight, true);
    }
  }, []);

  // The same, only when the grid has drifted from its container — the cheap check
  // run on every occasion below. A blank band under the dock (the page's background
  // showing, "half the screen white") is the grid left at a size the container no
  // longer has, by a path none of the other calls covers; say so when it happens.
  const fitIfStale = useCallback(() => {
    const el = rootRef.current;
    const api = apiRef.current;
    if (!el || !api || el.clientWidth <= 0 || el.clientHeight <= 0) return;
    if (Math.abs(api.width - el.clientWidth) > 1 || Math.abs(api.height - el.clientHeight) > 1) {
      console.warn(`[MDP] dock grid ${Math.round(api.width)}×${Math.round(api.height)} in a ${el.clientWidth}×${el.clientHeight} container — re-fitted`);
      api.layout(el.clientWidth, el.clientHeight, true);
    }
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => fitLayout());
    ro.observe(el);
    // Whenever the window may have changed, and every 1.5 s while it is visible.
    const check = () => fitIfStale();
    const timer = window.setInterval(() => { if (!document.hidden) fitIfStale(); }, 1500);
    window.addEventListener('resize', check);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    // The editor page itself never scrolls (only its panes do); body's
    // `overflow: hidden` stops the user, not a script's focus / scrollIntoView —
    // which would leave the whole app shifted up over a blank band.
    const pin = () => {
      if (window.scrollX || window.scrollY) {
        console.warn(`[MDP] the editor page was scrolled to ${window.scrollX},${window.scrollY} — put back`);
        window.scrollTo(0, 0);
      }
    };
    window.addEventListener('scroll', pin);
    return () => {
      ro.disconnect();
      window.clearInterval(timer);
      window.removeEventListener('resize', check);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('scroll', pin);
    };
  }, [fitLayout, fitIfStale]);

  const onReady = useCallback((event: DockviewReadyEvent) => {
    const api = event.api;
    apiRef.current = api;

    let restored = false;
    let saved = localStorage.getItem(LAYOUT_KEY);
    // the dock as arranged before the AI panels were split (v4: one AI Support panel,
    // read as the Review; v3: its Review panel is the Review again) — the new panels
    // are added once, where the default layout has them
    let older = false;
    if (!saved) {
      const v4 = localStorage.getItem(LAYOUT_KEY_V4);
      const v3 = v4 ? null : localStorage.getItem(LAYOUT_KEY_V3);
      saved = v4 ? migrateLayoutV4(v4) : v3;
      older = !!saved;
    }
    if (saved) {
      try {
        api.fromJSON(JSON.parse(saved));
        restored = !!api.getPanel('preview');
      } catch {
        restored = false;
      }
    }
    if (!restored) buildDefaultLayout(api);
    else if (older) addAiPanels(api);
    retitleStaticPanels(api);

    api.onDidActivePanelChange((panel) => {
      if (syncingRef.current || !panel || !panel.id.startsWith(FILE_PREFIX)) return;
      const tabId = (panel.params as { tabId?: string } | undefined)?.tabId;
      const idx = editorRef.current.tabs.findIndex(t => t.id === tabId);
      if (idx !== -1 && idx !== editorRef.current.activeTabIndex) editorRef.current.switchTab(idx);
    });

    api.onDidLayoutChange(() => {
      try {
        localStorage.setItem(LAYOUT_KEY, JSON.stringify(api.toJSON()));
      } catch {
        /* ignore quota / serialization errors */
      }
      broadcastVisiblePanels(api);
      // A group added / removed / moved (a tab dragged out, a panel closed): the
      // grid must still fill its container.
      requestAnimationFrame(() => fitIfStale());
    });

    reconcile(api, editorRef.current, syncingRef, lastActiveRef);
    broadcastVisiblePanels(api);
    // Fit the restored/default layout to the real container (next frame, after
    // the DOM settles) so a stale saved grid size can't leave a blank gap.
    requestAnimationFrame(() => fitLayout());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleToggle = (e: Event) => {
      const id = (e as CustomEvent<{ id: string }>).detail?.id;
      if (apiRef.current && id) {
        toggleStaticPanel(apiRef.current, id);
        broadcastVisiblePanels(apiRef.current);
      }
    };
    const handleRequest = () => {
      if (apiRef.current) broadcastVisiblePanels(apiRef.current);
    };
    // Open (never close) a panel and activate it — used by the editor's
    // collapse-widget [edit] buttons (e.g. the @image manager).
    const handleShow = (e: Event) => {
      const id = (e as CustomEvent<{ id: string }>).detail?.id;
      const api = apiRef.current;
      if (!api || !id) return;
      if (!api.getPanel(id)) {
        addStaticPanel(api, id);
        broadcastVisiblePanels(api);
      }
      api.getPanel(id)?.api.setActive();
    };
    window.addEventListener(TOGGLE_PANEL_EVENT, handleToggle);
    window.addEventListener(SHOW_PANEL_EVENT, handleShow);
    window.addEventListener(REQUEST_VISIBLE_EVENT, handleRequest);
    return () => {
      window.removeEventListener(TOGGLE_PANEL_EVENT, handleToggle);
      window.removeEventListener(SHOW_PANEL_EVENT, handleShow);
      window.removeEventListener(REQUEST_VISIBLE_EVENT, handleRequest);
    };
  }, []);

  useEffect(() => {
    if (apiRef.current) reconcile(apiRef.current, editorRef.current, syncingRef, lastActiveRef);
    // Re-fit after a tab open/switch reconcile (Dockview can otherwise keep a
    // stale, too-short grid height — the blank-area-on-tab-switch bug).
    requestAnimationFrame(() => fitLayout());
  }, [tabsKey, editor.activeTabIndex, fitLayout]);

  useEffect(() => {
    const handleReset = () => {
      if (apiRef.current) {
        buildDefaultLayout(apiRef.current);
        reconcile(apiRef.current, editorRef.current, syncingRef, lastActiveRef);
        broadcastVisiblePanels(apiRef.current);
      }
      localStorage.removeItem(LAYOUT_KEY);
      // The freshly-rebuilt grid hasn't been measured yet, so panels (notably the
      // CodeMirror editor) render blank until a resize. Force a re-fit over the
      // next two frames so it paints immediately.
      requestAnimationFrame(() => requestAnimationFrame(() => fitLayout()));
    };
    window.addEventListener(RESET_LAYOUT_EVENT, handleReset);
    return () => window.removeEventListener(RESET_LAYOUT_EVENT, handleReset);
  }, [fitLayout]);

  return (
    <div ref={rootRef} style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', position: 'relative' }}>
      <DockviewReact
        components={components}
        tabComponents={tabComponents}
        watermarkComponent={watermarkComponent}
        onReady={onReady}
        theme={appThemeVariant === 'light' ? themeLight : themeAbyss}
        className="mdp-dockview"
      />
    </div>
  );
}
