import React, { useEffect, useState } from 'react';
import { Dialog, DialogTitle, DialogContent, DialogActions, TextField, Button, ToggleButtonGroup, ToggleButton, Stack, Typography, InputAdornment, IconButton, Checkbox, FormControlLabel, Divider } from '@mui/material';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import { apiClient, isElectron } from '../../../api/apiClient';
import { reportError } from '../../../components/error/errorReporter';
import { t, tRich, useLang } from '../../../i18n';

interface Props {
  open: boolean;
  // Create mode: directory the link is created in ('' = root).
  parentPath?: string;
  // Edit mode: the existing `.mdplink` path (its config is loaded and saved back).
  editPath?: string;
  onClose: () => void;
  onCreated: (path: string) => void;   // refresh the tree (the link's path)
  // Edit mode, the name changed: the link is saved under the new name and the old
  // file dropped — the open tabs and the bookmarks inside it follow.
  onRenamed?: (oldPath: string, newPath: string) => void;
}

const fieldSx = {
  '& .MuiInputBase-input': { color: 'var(--app-text)', fontSize: '0.85rem' },
  '& .MuiInputBase-input::placeholder': { color: 'var(--app-text-disabled)', opacity: 1 },
  '& .MuiInputLabel-root': { color: 'var(--app-text-disabled)' },
  '& .MuiInputLabel-root.Mui-focused': { color: 'var(--app-accent)' },
  // MUI's default helper text is near-black — unreadable on a dark dialog.
  '& .MuiFormHelperText-root': { color: 'var(--app-text-disabled)' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
  '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-strong)' },
};

// ToggleButton text defaults to MUI's dark palette colour (black on a dark dialog);
// theme both the idle and selected states explicitly.
const toggleSx = {
  textTransform: 'none', color: 'var(--app-text-secondary)', borderColor: 'var(--app-border-subtle)',
  '&.Mui-selected': { color: 'var(--app-accent-contrast, #fff)', bgcolor: 'var(--app-accent)' },
  '&.Mui-selected:hover': { bgcolor: 'color-mix(in srgb, var(--app-accent) 85%, black)' },
};

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p: string) => (p.split('/').pop() || '').replace(/\.mdplink$/i, '');

// Parse a `.mdplink`'s JSON, tolerating hand-edited Windows paths with unescaped
// backslashes (e.g. "C:\Users\me\.ssh\id" — invalid JSON). Mirrors the backend:
// escape every backslash (preserving any already-escaped pairs) and retry.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parseLinkLenient = (text: string): any => {
  try { return JSON.parse(text); }
  catch {
    const NUL = String.fromCharCode(0);
    return JSON.parse(text.split('\\\\').join(NUL).split('\\').join('\\\\').split(NUL).join('\\\\'));
  }
};

// Create or edit a `.mdplink` file — a symbolic-link-like pointer to another
// directory, LOCAL or a REMOTE dir over SSH/SFTP (with key-file auth). The link's
// <name> is the virtual directory name shown in the tree.
export const MdpLinkDialog: React.FC<Props> = ({ open, parentPath = '', editPath, onClose, onCreated, onRenamed }) => {
  useLang();
  const isEdit = !!editPath;
  const [name, setName] = useState('link');
  const [kind, setKind] = useState<'local' | 'ssh'>('local');
  const [localPath, setLocalPath] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [user, setUser] = useState('');
  const [remotePath, setRemotePath] = useState('');
  const [identityFile, setIdentityFile] = useState('');
  const [passphrase, setPassphrase] = useState('');
  // Optional jump/bastion host (OpenSSH ProxyJump / `ProxyCommand ssh -W %h:%p`).
  const [useJump, setUseJump] = useState(false);
  const [jumpHost, setJumpHost] = useState('');
  const [jumpPort, setJumpPort] = useState('22');
  const [jumpUser, setJumpUser] = useState('');
  const [jumpKey, setJumpKey] = useState('');
  const [jumpPass, setJumpPass] = useState('');
  const [busy, setBusy] = useState(false);

  // Load the existing config when opened in edit mode.
  useEffect(() => {
    if (!open) return;
    if (!editPath) {
      setName('link'); setKind('local'); setLocalPath(''); setHost(''); setPort('22'); setUser(''); setRemotePath(''); setIdentityFile(''); setPassphrase('');
      setUseJump(false); setJumpHost(''); setJumpPort('22'); setJumpUser(''); setJumpKey(''); setJumpPass('');
      return;
    }
    let cancelled = false;
    (async () => {
      setName(baseOf(editPath));
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const cfg: any = parseLinkLenient((await apiClient.getLinkConfig(editPath)) || '{}');
        if (cancelled) return;
        const t = (cfg.type || (cfg.host ? 'ssh' : 'local')) as 'local' | 'ssh';
        setKind(t);
        if (t === 'ssh') {
          setHost(cfg.host || ''); setPort(String(cfg.port || 22)); setUser(cfg.user || cfg.username || '');
          setRemotePath(cfg.path || ''); setIdentityFile(cfg.identityFile || cfg.privateKey || ''); setPassphrase(cfg.passphrase || '');
          // proxyJump may be an object or a "user@host:port" shorthand.
          let j = cfg.proxyJump || cfg.jump;
          if (typeof j === 'string') {
            const mm = j.trim().match(/^(?:([^@]+)@)?([^@:]+)(?::(\d+))?$/);
            j = mm ? { user: mm[1], host: mm[2], port: mm[3] } : null;
          }
          if (j && j.host) {
            setUseJump(true); setJumpHost(j.host); setJumpPort(String(j.port || 22));
            setJumpUser(j.user || j.username || ''); setJumpKey(j.identityFile || j.privateKey || ''); setJumpPass(j.passphrase || '');
          } else {
            setUseJump(false); setJumpHost(''); setJumpPort('22'); setJumpUser(''); setJumpKey(''); setJumpPass('');
          }
        } else {
          setLocalPath(cfg.path || '');
        }
      } catch (e) { if (!cancelled) reportError(t('Could not read the link configuration.'), { detail: e }); }
    })();
    return () => { cancelled = true; };
  }, [open, editPath]);

  const canSubmit = name.trim() && (kind === 'local' ? localPath.trim() : (host.trim() && remotePath.trim()));

  // Pick a private-key file and store it with forward slashes so the saved
  // `.mdplink` is valid JSON without backslash-escaping (Windows accepts them).
  const browseKeyInto = async (set: (v: string) => void) => {
    const p = await apiClient.pickFile({ title: t('Select SSH private key'), filters: [{ name: t('All files'), extensions: ['*'] }] });
    if (p) set(p.replace(/\\/g, '/'));
  };
  // Pick a LOCAL target folder (forward slashes → valid JSON, Windows accepts them).
  const browseFolder = async () => {
    const p = await apiClient.pickFile({ title: t('Select target folder'), directory: true });
    if (p) setLocalPath(p.replace(/\\/g, '/'));
  };

  const submit = async () => {
    if (!canSubmit || busy) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cfg: any = kind === 'local'
      ? { type: 'local', path: localPath.trim() }
      : { type: 'ssh', host: host.trim(), port: Number(port) || 22, user: user.trim() || undefined,
          path: remotePath.trim(), identityFile: identityFile.trim() || undefined, passphrase: passphrase || undefined };
    if (kind === 'ssh' && useJump && jumpHost.trim()) {
      cfg.proxyJump = {
        host: jumpHost.trim(), port: Number(jumpPort) || 22,
        user: jumpUser.trim() || undefined, identityFile: jumpKey.trim() || undefined,
        passphrase: jumpPass || undefined,
      };
    }
    const base = name.trim().replace(/\.mdplink$/i, '').replace(/[\\/:*?"<>|]/g, '_');
    const parent = isEdit ? dirOf(editPath!) : parentPath;
    const newPath = `${parent ? parent + '/' : ''}${base}.mdplink`;
    setBusy(true);
    try {
      await apiClient.setLinkConfig(newPath, JSON.stringify(cfg, null, 2));
      // A name change in edit mode means the file was renamed — drop the old one.
      if (isEdit && newPath !== editPath) {
        await apiClient.deleteFiles([editPath!]);
        // …a rename for whatever was open or bookmarked inside the link.
        onRenamed?.(editPath!, newPath);
      }
      onCreated(newPath);
      onClose();
    } catch (e) {
      reportError(isEdit ? t('Failed to update the link.') : t('Failed to create the link.'), { detail: e });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm"
      slotProps={{ paper: { sx: { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text-secondary)' } } }}>
      <DialogTitle>{isEdit ? t('Link settings') : t('Add Link (.mdplink)')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography sx={{ fontSize: '0.78rem', color: 'var(--app-text-disabled)' }}>
            {tRich('The link shows in the tree as a folder named <0>{name}</0> whose contents are the target\'s.', { 0: <b /> }, { name: (name.trim() || 'link').replace(/\.mdplink$/i, '') })}
            {isEdit ? '' : (parentPath ? t(' Created in /{parentPath}.', { parentPath }) : t(' Created at the workspace root.'))}
          </Typography>
          <TextField label={t('Name (virtual folder)')} size="small" value={name} onChange={(e) => setName(e.target.value)}
            helperText={t('File: {name}.mdplink', { name: (name.trim() || 'link').replace(/\.mdplink$/i, '') })} sx={fieldSx} />

          <ToggleButtonGroup exclusive size="small" value={kind} onChange={(_, v) => v && setKind(v)}>
            <ToggleButton value="local" sx={toggleSx}>{t('Local folder')}</ToggleButton>
            <ToggleButton value="ssh" sx={toggleSx}>{t('SSH remote')}</ToggleButton>
          </ToggleButtonGroup>

          {kind === 'local' ? (
            <TextField label={t('Target folder path')} size="small" value={localPath} onChange={(e) => setLocalPath(e.target.value)}
              placeholder={t('D:/shared/decks  or  ../sibling-folder')} sx={fieldSx}
              slotProps={isElectron() ? { input: { endAdornment: (
                <InputAdornment position="end">
                  <IconButton size="small" title={t('Browse for folder…')} onClick={browseFolder} sx={{ color: 'var(--app-text-muted)' }}><FolderOpenIcon fontSize="small" /></IconButton>
                </InputAdornment>
              ) } } : undefined} />
          ) : (
            <>
              <Stack direction="row" spacing={1}>
                <TextField label={t('Host')} size="small" value={host} onChange={(e) => setHost(e.target.value)} placeholder="example.com" sx={{ ...fieldSx, flex: 2 }} />
                <TextField label={t('Port')} size="small" value={port} onChange={(e) => setPort(e.target.value)} sx={{ ...fieldSx, flex: 1 }} />
                <TextField label={t('User')} size="small" value={user} onChange={(e) => setUser(e.target.value)} placeholder="tatke" sx={{ ...fieldSx, flex: 2 }} />
              </Stack>
              <TextField label={t('Remote folder path')} size="small" value={remotePath} onChange={(e) => setRemotePath(e.target.value)} placeholder="/home/tatke/decks" sx={fieldSx} />
              <TextField label={t('SSH key file (identity file)')} size="small" value={identityFile} onChange={(e) => setIdentityFile(e.target.value)}
                placeholder={t('C:/Users/tatke/.ssh/id_ed25519  (~ allowed)')} sx={fieldSx}
                slotProps={isElectron() ? { input: { endAdornment: (
                  <InputAdornment position="end">
                    <IconButton size="small" title={t('Browse…')} onClick={() => browseKeyInto(setIdentityFile)} sx={{ color: 'var(--app-text-muted)' }}><FolderOpenIcon fontSize="small" /></IconButton>
                  </InputAdornment>
                ) } } : undefined} />
              <TextField label={t('Key passphrase (optional)')} size="small" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} sx={fieldSx} />

              <Divider sx={{ borderColor: 'var(--app-border-subtle)' }} />
              <FormControlLabel
                control={<Checkbox size="small" checked={useJump} onChange={(e) => setUseJump(e.target.checked)} sx={{ color: 'var(--app-text-muted)' }} />}
                label={<Typography sx={{ fontSize: '0.85rem', color: 'var(--app-text-secondary)' }}>{t('Connect through a jump host (ProxyJump)')}</Typography>}
              />
              {useJump && (
                <>
                  <Typography sx={{ fontSize: '0.75rem', color: 'var(--app-text-disabled)', mt: -1 }}>
                    {tRich('Equivalent to <0>ProxyJump</0> / <1>ProxyCommand ssh -W %h:%p jump</1>. The session tunnels through this host to reach the target. User & key default to the target\'s when left blank.', { 0: <code />, 1: <code /> })}
                  </Typography>
                  <Stack direction="row" spacing={1}>
                    <TextField label={t('Jump host')} size="small" value={jumpHost} onChange={(e) => setJumpHost(e.target.value)} placeholder="sss.eng.kagawa-u.ac.jp" sx={{ ...fieldSx, flex: 2 }} />
                    <TextField label={t('Port')} size="small" value={jumpPort} onChange={(e) => setJumpPort(e.target.value)} sx={{ ...fieldSx, flex: 1 }} />
                    <TextField label={t('Jump user')} size="small" value={jumpUser} onChange={(e) => setJumpUser(e.target.value)} placeholder={t('(defaults to target)')} sx={{ ...fieldSx, flex: 2 }} />
                  </Stack>
                  <TextField label={t('Jump SSH key file (optional)')} size="small" value={jumpKey} onChange={(e) => setJumpKey(e.target.value)}
                    placeholder={t('(defaults to the target\'s key)')} sx={fieldSx}
                    slotProps={isElectron() ? { input: { endAdornment: (
                      <InputAdornment position="end">
                        <IconButton size="small" title={t('Browse…')} onClick={() => browseKeyInto(setJumpKey)} sx={{ color: 'var(--app-text-muted)' }}><FolderOpenIcon fontSize="small" /></IconButton>
                      </InputAdornment>
                    ) } } : undefined} />
                  <TextField label={t('Jump key passphrase (optional)')} size="small" type="password" value={jumpPass} onChange={(e) => setJumpPass(e.target.value)} sx={fieldSx} />
                </>
              )}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ color: 'var(--app-text-muted)', textTransform: 'none' }}>{t('Cancel')}</Button>
        <Button variant="contained" onClick={submit} disabled={!canSubmit || busy}
          sx={{ textTransform: 'none', bgcolor: 'var(--app-accent)' }}>{busy ? t('Saving…') : (isEdit ? t('Save') : t('Create'))}</Button>
      </DialogActions>
    </Dialog>
  );
};
