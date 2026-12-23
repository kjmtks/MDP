import React from 'react';
import { Box, Typography, CircularProgress } from '@mui/material';
import FolderIcon from '@mui/icons-material/Folder';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFile';
import ImageIcon from '@mui/icons-material/Image';
import SlideshowIcon from '@mui/icons-material/Slideshow';
import ArticleIcon from '@mui/icons-material/Article';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import CloudIcon from '@mui/icons-material/Cloud';
import CloudOffIcon from '@mui/icons-material/CloudOff';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import FolderSpecialIcon from '@mui/icons-material/FolderSpecial';
import SourceIcon from '@mui/icons-material/Source';
import LockIcon from '@mui/icons-material/LockOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import type { FileNode } from '../../../types';
import { isFileTreeDrag } from '../dragUtils';
import { commitWhen, gitProblemText } from '../gitLinkPaths';
import { t, useLang } from '../../../i18n';

/** The tooltip of a git link: what it reads, the commit it shows, and its state. */
function gitTitle(node: FileNode, lang: string): string {
  const g = node.git;
  if (node.linkError && !g) return t('Link error: {linkError}', { linkError: node.linkError });
  const lines = [t('Read-only git link: {where}', { where: g?.display || node.name })];
  if (g?.commit) {
    lines.push(t('Commit {short} ({when}): {subject}', { short: g.short || g.commit.slice(0, 7), when: commitWhen(g.time, lang), subject: g.subject || '' }));
  } else {
    lines.push(t('Not read yet: open it to fetch the newest commit.'));
  }
  if (g?.offline) lines.push(t('Offline: showing the commit last fetched.'));
  const p = node.linkProblem || g?.problem;
  if (p) lines.push(gitProblemText(p));
  else if (node.linkError) lines.push(node.linkError);
  return lines.join('\n');
}

interface FileTreeItemProps {
  node: FileNode;
  level: number;
  selectedPaths: Set<string>;
  expandedDirs: Set<string>;
  dragOverPath: string | null;
  loadingLinks?: Set<string>;
  onSelect: (e: React.MouseEvent, node: FileNode) => void;
  onDoubleClick: (node: FileNode) => void;
  onToggleExpand: (e: React.MouseEvent, path: string) => void;
  onContextMenu: (e: React.MouseEvent, node: FileNode) => void;
  onDragStart: (e: React.DragEvent, node: FileNode) => void;
  onDragOver: (e: React.DragEvent, node: FileNode) => void;
  onDrop: (e: React.DragEvent, node: FileNode) => void;
  /** A git or an SSH link's ⚠ clicked: what the person can do about it. */
  onLinkProblem?: (node: FileNode) => void;
}

export const FileTreeItem: React.FC<FileTreeItemProps> = ({
  node, level, selectedPaths, expandedDirs, dragOverPath, loadingLinks,
  onSelect, onDoubleClick, onToggleExpand, onContextMenu,
  onDragStart, onDragOver, onDrop, onLinkProblem
}) => {
  const lang = useLang();
  const isDir = node.type === 'directory';
  const isOpen = expandedDirs.has(node.path);
  const isLoading = !!loadingLinks?.has(node.path);
  const isSelected = selectedPaths.has(node.path);
  const isDragOver = dragOverPath === node.path;

  const isSlide = !isDir && node.name.endsWith('.slide.md');
  const isMarkdown = !isDir && !isSlide && node.name.endsWith('.md');
  const isPdf = !isDir && /\.pdf$/i.test(node.name);

  let Icon = isDir ? (isOpen ? FolderOpenIcon : FolderIcon) : InsertDriveFileIcon;
  if (isSlide) Icon = SlideshowIcon;
  else if (isMarkdown) Icon = ArticleIcon;
  else if (isPdf) Icon = PictureAsPdfIcon;
  else if (!isDir && node.isBinary) Icon = ImageIcon;
  // A `.mdplink` is shown as a directory: SSH links get a cloud, local links a
  // special-folder badge. An unreachable target gets a "broken" variant.
  // A git link (`.mdpgitrepos`, read-only) gets a repository folder.
  const isGit = !!node.isLink && node.linkType === 'git';
  if (node.isLink) {
    if (isGit) Icon = SourceIcon;
    else if (node.linkError) Icon = node.linkType === 'ssh' ? CloudOffIcon : LinkOffIcon;
    else Icon = node.linkType === 'ssh' ? CloudIcon : FolderSpecialIcon;
  }
  // what the person must act on (a host key, a passphrase…) or a link that could not be read
  const gitProblem = isGit ? (node.linkProblem || node.git?.problem || null) : null;
  const gitAttention = isGit && (!!gitProblem || (!!node.linkError && !node.git?.commit));
  // an SSH link that needs the person (a passphrase or a password this computer lacks)
  const sshProblem = !isGit && node.isLink && node.linkType === 'ssh' ? (node.linkProblem || null) : null;

  // A `.mdp` content-profile folder at ANY level — and EVERY folder inside one —
  // gets the same purple as the root one (root is also `isSpecial`), so a whole
  // profile reads as MDP's at a glance. Coloring only the names in
  // SPECIAL_SUBFOLDERS left `images`, `taxonomy` and every nested `.mdp`'s own
  // subfolders as plain blue folders among purple ones.
  const isMdp = isDir && /(^|\/)\.mdp(\/|$)/.test(node.path || '');

  let iconColor = 'var(--app-text-secondary)';
  if (node.isSpecial || isMdp) iconColor = '#a855f7';
  else if (isDir) iconColor = '#60a5fa';
  else if (isSlide) iconColor = '#fb923c';
  else if (isMarkdown) iconColor = 'var(--app-text-muted)';
  else if (isPdf) iconColor = '#ef4444';
  else if (!isDir && node.isBinary) iconColor = 'var(--app-text-disabled)';
  if (node.isLink) iconColor = node.linkError && !isGit ? (sshProblem ? '#f59e0b' : 'var(--app-danger, #f04747)') : '#34d399';
  if (isGit) iconColor = gitAttention ? '#f59e0b' : '#22d3ee';
  // Sealed (`.git` / `.mdpignore`) folders are inert — show them greyed out.
  if (node.sealed) iconColor = 'var(--app-text-disabled)';

  return (
    <div style={{ opacity: node.isVirtual ? 0.6 : 1 }}>
      <Box
        data-tree-path={node.path}
        onClick={(e) => onSelect(e, node)}
        onDoubleClick={() => onDoubleClick(node)}
        onContextMenu={(e) => onContextMenu(e, node)}
        title={isGit ? gitTitle(node, lang) : node.isLink ? (node.linkError ? t('Link error: {linkError}', { linkError: node.linkError }) : node.linkType === 'ssh' ? t('SSH link') : t('Local link')) : undefined}
        data-git-link={isGit ? '1' : undefined}
        draggable
        onDragStart={(e) => onDragStart(e, node)}
        onDragOver={(e) => { if (!isFileTreeDrag(e)) return; e.preventDefault(); e.stopPropagation(); onDragOver(e, node); }}
        onDrop={(e) => { if (!isFileTreeDrag(e)) return; e.preventDefault(); e.stopPropagation(); onDrop(e, node); }}
        sx={{
          display: 'flex', alignItems: 'center', py: 0.5, pr: 1,
          pl: `${level * 16 + 8}px`,
          cursor: 'pointer', userSelect: 'none',
          width: '100%',
          boxSizing: 'border-box',
          backgroundColor: isSelected ? 'var(--app-bg-hover)' : 'transparent',
          outline: isDragOver ? '1px dashed var(--app-accent)' : 'none',
          outlineOffset: '-1px',
          color: node.sealed ? 'var(--app-text-disabled)' : (isDir ? 'var(--app-text-secondary)' : 'var(--app-text-muted)'),
          '&:hover': { backgroundColor: 'var(--app-bg-hover)' }
        }}
      >
        <Box
          onClick={(e) => isDir && !node.sealed && onToggleExpand(e, node.path)}
          sx={{
            width: 16,
            minWidth: 16,
            flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center', mr: 0.5, opacity: 0.7, '&:hover': { opacity: 1 }
          }}
        >
          {/* Sealed (`.mdpignore`) dirs show no caret — they are not expandable. */}
          {isLoading ? <CircularProgress size={10} sx={{ color: 'var(--app-text-muted)' }} /> : (isDir && !node.sealed ? (isOpen ? '▼' : '▶') : '')}
        </Box>

        <Icon sx={{ fontSize: 18, mr: 1, flexShrink: 0, color: iconColor }} />

        <Typography variant="body2" sx={{
          fontSize: '0.85rem',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          flex: 1,
          minWidth: 0
        }}>
          {node.name}
        </Typography>
        {isGit && (
          <Box component="span" className="mdp-git-badge" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4, ml: 0.5, flexShrink: 0, color: 'var(--app-text-disabled)', fontSize: '0.72rem' }}>
            {gitAttention
              ? <WarningAmberIcon className="mdp-git-problem" sx={{ fontSize: 14, color: '#f59e0b', cursor: 'pointer' }}
                  onClick={(e) => { e.stopPropagation(); onLinkProblem?.(node); }} />
              : <LockIcon sx={{ fontSize: 13 }} />}
            {node.git?.short && <span style={{ fontFamily: 'var(--mdp-font-mono, "JetBrains Mono", Consolas, monospace)' }}>{node.git.short}</span>}
            {node.git?.offline && <CloudOffIcon sx={{ fontSize: 13 }} />}
          </Box>
        )}
        {sshProblem && (
          <Box component="span" className="mdp-link-badge" sx={{ display: 'inline-flex', alignItems: 'center', ml: 0.5, flexShrink: 0 }}>
            <WarningAmberIcon className="mdp-link-problem" sx={{ fontSize: 14, color: '#f59e0b', cursor: 'pointer' }}
              onClick={(e) => { e.stopPropagation(); onLinkProblem?.(node); }} />
          </Box>
        )}
      </Box>

      {isDir && isOpen && node.children && (
        <Box>
          {node.children.map((child) => (
            <FileTreeItem
              key={child.path} node={child} level={level + 1}
              selectedPaths={selectedPaths} expandedDirs={expandedDirs} dragOverPath={dragOverPath} loadingLinks={loadingLinks}
              onSelect={onSelect} onDoubleClick={onDoubleClick} onToggleExpand={onToggleExpand} onContextMenu={onContextMenu}
              onDragStart={onDragStart} onDragOver={onDragOver} onDrop={onDrop} onLinkProblem={onLinkProblem}
            />
          ))}
          {isLoading && node.children.length === 0 && (
            <Typography variant="body2" sx={{ pl: `${(level + 1) * 16 + 28}px`, py: 0.5, fontSize: '0.8rem', color: 'var(--app-text-disabled)', fontStyle: 'italic' }}>
              {t('Loading…')}
            </Typography>
          )}
        </Box>
      )}
    </div>
  );
};