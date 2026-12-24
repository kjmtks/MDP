import React, { useEffect, useState } from 'react';
import { Dialog, DialogTitle, DialogContent, DialogActions, TextField, Button, Stack, Typography, InputAdornment, IconButton, Checkbox, FormControlLabel, Divider, Alert } from '@mui/material';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import { apiClient, isElectron } from '../../../api/apiClient';
import { isSharedMode, sharedGitPortalHosts } from '../../../api/base';
import { gitProblemText } from '../gitLinkPaths';
import { reportError, notify } from '../../../components/error/errorReporter';
import type { LinkProblem } from '../../../types';
import { t, tRich, useLang } from '../../../i18n';

// A git link (`.mdpgitrepos`, app/gitLink.cjs) shows the newest commit of a branch of a git
// repository as a READ-ONLY folder. Its file holds no secret: a key's passphrase or a
// password is kept only on this computer (app/sshTunnel.cjs), entered when it is asked for.

const fieldSx = {
  '& .MuiInputBase-input': { color: 'var(--app-text)', fontSize: '0.85rem' },
  '& .MuiInputBase-input::placeholder': { color: 'var(--app-text-disabled)', opacity: 1 },
  '& .MuiInputLabel-root': { color: 'var(--app-text-disabled)' },
  '& .MuiInputLabel-root.Mui-focused': { color: 'var(--app-accent)' },
  '& .MuiFormHelperText-root': { color: 'var(--app-text-disabled)' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
  '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-strong)' },
};
const paperSx = { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text-secondary)' };
// a key file's path is one long word: it wraps anywhere rather than running past the dialog
const noteSx = { fontSize: '0.78rem', color: 'var(--app-text-disabled)', overflowWrap: 'anywhere' as const };
const bodySx = { fontSize: '0.85rem', overflowWrap: 'anywhere' as const };
const monoSx = { fontFamily: 'var(--mdp-font-mono, "JetBrains Mono", Consolas, monospace)', fontSize: '0.8rem', color: 'var(--app-text)', wordBreak: 'break-all' as const };

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p: string) => (p.split('/').pop() || '').replace(/\.mdpgitrepos$/i, '');

// The file's JSON, tolerating unescaped Windows backslashes (as the backend does).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parseLenient = (text: string): any => {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  try { return JSON.parse(body); }
  catch {
    const NUL = String.fromCharCode(0);
    return JSON.parse(body.split('\\\\').join(NUL).split('\\').join('\\\\').split(NUL).join('\\\\'));
  }
};

const SECRET_KEYS = ['password', 'passphrase', 'token', 'secret', 'privateKeyData'];

/** The secrets a link file holds (never used by MDP): where each would go on this computer. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function secretsIn(cfg: any): { field: string; req: Record<string, unknown> | null }[] {
  const out: { field: string; req: Record<string, unknown> | null }[] = [];
  if (!cfg || typeof cfg !== 'object') return out;
  const url = String(cfg.url || '');
  const http = /^https?:\/\//i.exec(url) ? (() => { try { return new URL(url); } catch { return null; } })() : null;
  const sshHost = (() => {
    const m = /^ssh:\/\/(?:([^@/]+)@)?([^/:]+)(?::(\d+))?/i.exec(url) || /^(?:([^@/]+)@)?([^/:]+):(?!\/\/)/.exec(url);
    return m ? { user: cfg.user || m[1] || 'git', host: m[2], port: Number(m[3] || 22) } : null;
  })();
  for (const k of SECRET_KEYS) {
    if (cfg[k] == null || cfg[k] === '') continue;
    if (k === 'passphrase' && cfg.identityFile) out.push({ field: k, req: { kind: 'passphrase', keyPath: cfg.identityFile, value: String(cfg[k]) } });
    else if ((k === 'password' || k === 'token') && http) out.push({ field: k, req: { kind: 'password', host: http.hostname, port: Number(http.port || (http.protocol === 'http:' ? 80 : 443)), user: cfg.user || decodeURIComponent(http.username) || 'git', value: String(cfg[k]) } });
    else if (k === 'password' && sshHost) out.push({ field: k, req: { kind: 'password', ...sshHost, value: String(cfg[k]) } });
    else out.push({ field: k, req: null });
  }
  const j = cfg.proxyJump && typeof cfg.proxyJump === 'object' ? cfg.proxyJump : null;
  if (j) {
    for (const k of SECRET_KEYS) {
      if (j[k] == null || j[k] === '') continue;
      const key = j.identityFile || cfg.identityFile;
      if (k === 'passphrase' && key) out.push({ field: `proxyJump.${k}`, req: { kind: 'passphrase', keyPath: key, value: String(j[k]) } });
      else if (k === 'password' && j.host) out.push({ field: `proxyJump.${k}`, req: { kind: 'password', host: j.host, port: Number(j.port || 22), user: j.user || sshHost?.user || 'git', value: String(j[k]) } });
      else out.push({ field: `proxyJump.${k}`, req: null });
    }
  }
  if (http && http.password) out.push({ field: 'url', req: { kind: 'password', host: http.hostname, port: Number(http.port || (http.protocol === 'http:' ? 80 : 443)), user: cfg.user || decodeURIComponent(http.username) || 'git', value: decodeURIComponent(http.password) } });
  return out;
}

// ---------------------------------------------------------------------------------------
// Create or edit a `.mdpgitrepos`.

interface LinkProps {
  open: boolean;
  parentPath?: string;      // create: the folder the link is made in ('' = the root)
  editPath?: string;        // edit: the `.mdpgitrepos` path
  onClose: () => void;
  onCreated: (path: string) => void;
  onRenamed?: (oldPath: string, newPath: string) => void;
}

export const GitLinkDialog: React.FC<LinkProps> = (props) => (
  <Dialog open={props.open} onClose={props.onClose} fullWidth maxWidth="sm" slotProps={{ paper: { sx: paperSx } }}>
    {props.open && <GitLinkForm key={`${props.editPath || ''}|${props.parentPath || ''}`} {...props} />}
  </Dialog>
);

const GitLinkForm: React.FC<LinkProps> = ({ parentPath = '', editPath, onClose, onCreated, onRenamed }) => {
  useLang();
  const isEdit = !!editPath;
  const [name, setName] = useState(editPath ? baseOf(editPath) : 'knowledge');
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [inPath, setInPath] = useState('');
  // the repository's web pages ("Open on the web"): '' = the host's own when MDP knows it,
  // 'none' = none, else a kind (github, gitlab, gitea, bitbucket) or an address with {repo} …
  const [web, setWeb] = useState('');
  const [user, setUser] = useState('');
  const [identityFile, setIdentityFile] = useState('');
  const [useJump, setUseJump] = useState(false);
  const [jumpHost, setJumpHost] = useState('');
  const [jumpPort, setJumpPort] = useState('22');
  const [jumpUser, setJumpUser] = useState('');
  const [jumpKey, setJumpKey] = useState('');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [extra, setExtra] = useState<Record<string, any>>({});   // fields this dialog does not show, kept
  const [secrets, setSecrets] = useState<{ field: string; req: Record<string, unknown> | null }[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editPath) return;
    let cancelled = false;
    (async () => {
      try {
        const cfg = parseLenient((await apiClient.getLinkConfig(editPath)) || '{}');
        if (cancelled) return;
        setUrl(String(cfg.url || '')); setBranch(String(cfg.branch || 'main')); setInPath(String(cfg.path || ''));
        setWeb(cfg.web === false ? 'none' : (typeof cfg.web === 'string' ? cfg.web : ''));
        setUser(String(cfg.user || '')); setIdentityFile(String(cfg.identityFile || ''));
        let j = cfg.proxyJump || cfg.jump;
        if (typeof j === 'string') {
          const mm = j.trim().match(/^(?:([^@]+)@)?([^@:]+)(?::(\d+))?$/);
          j = mm ? { user: mm[1], host: mm[2], port: mm[3] } : null;
        }
        if (j && j.host) {
          setUseJump(true); setJumpHost(String(j.host)); setJumpPort(String(j.port || 22));
          setJumpUser(String(j.user || '')); setJumpKey(String(j.identityFile || ''));
        }
        const known = new Set(['url', 'branch', 'path', 'web', 'user', 'identityFile', 'proxyJump', 'jump', ...SECRET_KEYS]);
        setExtra(Object.fromEntries(Object.entries(cfg).filter(([k]) => !known.has(k))));
        setSecrets(secretsIn(cfg));
      } catch (e) { if (!cancelled) reportError(t('Could not read the link configuration.'), { detail: e }); }
    })();
    return () => { cancelled = true; };
  }, [editPath]);

  const canSubmit = !!name.trim() && !!url.trim();

  const browseKeyInto = async (set: (v: string) => void) => {
    const p = await apiClient.pickFile({ title: t('Select SSH private key'), filters: [{ name: t('All files'), extensions: ['*'] }] });
    if (p) set(p.replace(/\\/g, '/'));
  };

  // The URL as written without a password in it (an https://user:pass@host one).
  const cleanUrl = (u: string) => {
    if (!/^https?:\/\//i.test(u)) return u;
    try { const x = new URL(u); if (!x.password) return u; x.password = ''; return x.toString(); } catch { return u; }
  };

  const save = async (moveSecrets: boolean) => {
    if (!canSubmit || busy) return;
    setBusy(true);
    try {
      if (moveSecrets) {
        for (const s of secrets) {
          if (!s.req) continue;
          const r = await apiClient.sshAction('secret', s.req);
          if (!r.ok) throw new Error(r.problem?.message || 'not stored');
        }
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cfg: Record<string, any> = { ...extra, url: cleanUrl(url.trim()) };
      if (branch.trim() && branch.trim() !== 'main') cfg.branch = branch.trim();
      if (inPath.trim().replace(/^\/+|\/+$/g, '')) cfg.path = inPath.trim().replace(/^\/+|\/+$/g, '');
      if (web.trim().toLowerCase() === 'none') cfg.web = false;
      else if (web.trim()) cfg.web = web.trim();
      if (user.trim()) cfg.user = user.trim();
      if (identityFile.trim()) cfg.identityFile = identityFile.trim();
      if (useJump && jumpHost.trim()) {
        cfg.proxyJump = { host: jumpHost.trim(), port: Number(jumpPort) || 22 };
        if (jumpUser.trim()) cfg.proxyJump.user = jumpUser.trim();
        if (jumpKey.trim()) cfg.proxyJump.identityFile = jumpKey.trim();
      }
      const base = name.trim().replace(/\.mdpgitrepos$/i, '').replace(/[\\/:*?"<>|]/g, '_');
      const parent = isEdit ? dirOf(editPath!) : parentPath;
      const newPath = `${parent ? parent + '/' : ''}${base}.mdpgitrepos`;
      await apiClient.setLinkConfig(newPath, JSON.stringify(cfg, null, 2) + '\n');
      if (isEdit && newPath !== editPath) {
        await apiClient.deleteFiles([editPath!]);
        onRenamed?.(editPath!, newPath);
      }
      if (moveSecrets) notify(t('The secrets were moved to this computer and left out of the file.'), { severity: 'success' });
      onCreated(newPath);
      onClose();
    } catch (e) {
      reportError(isEdit ? t('Failed to update the link.') : t('Failed to create the link.'), { detail: e });
    } finally {
      setBusy(false);
    }
  };

  // The shared server stores no secret and signs in nowhere: no user, key or jump host here
  // (those of a link made on a computer are kept in the file as they are).
  const shared = !isElectron() && isSharedMode();
  const portalHosts = shared ? sharedGitPortalHosts() : [];
  const movable = shared ? [] : secrets.filter((s) => s.req);
  const kept = shared ? secrets : secrets.filter((s) => !s.req);
  const shown = (name.trim() || 'knowledge').replace(/\.mdpgitrepos$/i, '');

  return (
    <>
      <DialogTitle>{isEdit ? t('Git link settings') : t('Add a git link (.mdpgitrepos)')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography sx={noteSx}>
            {tRich('The link shows in the tree as a read-only folder named <0>{name}</0>: the files of the newest commit of the branch.', { 0: <b /> }, { name: shown })}
            {isEdit ? '' : (parentPath ? t(' Created in /{parentPath}.', { parentPath }) : t(' Created at the workspace root.'))}
          </Typography>
          {secrets.length > 0 && (
            <Alert severity="warning" sx={{ fontSize: '0.8rem' }}>
              {t('This file holds a password or a passphrase ({fields}). MDP does not use secrets from a file: they would travel with it.', { fields: secrets.map((s) => s.field).join(', ') })}
              {' '}
              {shared
                ? t('This server uses no secret at all: saving here leaves them out of the file.')
                : movable.length > 0
                  ? t('“Move to this computer” keeps them only here, encrypted, and saves the file without them.')
                  : t('Saving here leaves them out of the file; MDP asks for them when they are needed.')}
              {kept.length > 0 && movable.length > 0 ? ' ' + t('Those it cannot place ({fields}) are left out; MDP asks for them when they are needed.', { fields: kept.map((s) => s.field).join(', ') }) : ''}
            </Alert>
          )}
          {shared && (
            <Alert severity="info" sx={{ fontSize: '0.8rem' }} data-part="git-shared-note">
              {portalHosts.length > 0
                ? t('On this server a link to {hosts} is read as you: you see what you may read there. Other repositories are read only when they are public over HTTPS.', { hosts: portalHosts.join(', ') })
                : t('On this server repositories are read only when they are public over HTTPS.')}
            </Alert>
          )}
          <TextField label={t('Name (virtual folder)')} size="small" value={name} onChange={(e) => setName(e.target.value)}
            helperText={t('File: {name}.mdpgitrepos', { name: shown })} sx={fieldSx} />
          <TextField label={t('Repository URL')} size="small" value={url} onChange={(e) => setUrl(e.target.value)}
            placeholder="git@github.com:owner/statistics.git"
            helperText={t('SSH (git@host:owner/name.git, ssh://…) or HTTPS. A password in the URL is not used.')} sx={fieldSx} />
          <Stack direction="row" spacing={1}>
            <TextField label={t('Branch')} size="small" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" sx={{ ...fieldSx, flex: 1 }} />
            <TextField label={t('Folder in the repository (optional)')} size="small" value={inPath} onChange={(e) => setInPath(e.target.value)} placeholder="knowledge" sx={{ ...fieldSx, flex: 2 }} />
          </Stack>
          <TextField label={t('Web pages (optional)')} size="small" value={web} onChange={(e) => setWeb(e.target.value)}
            placeholder="https://git.example.org/{repo}/{kind}/{branch}/{path}" slotProps={{ htmlInput: { 'data-field': 'web' } }}
            helperText={t('For “Open on the web”. Empty: the host’s own, where MDP knows it (GitHub, GitLab, Bitbucket, Codeberg). Another host: its software (github, gitlab, gitea or bitbucket), or an address with {repo} {branch} {path} {kind} (blob or tree). none: no web pages.')} sx={fieldSx} />
          {!shared && <>
          <Stack direction="row" spacing={1}>
            <TextField label={t('User (optional)')} size="small" value={user} onChange={(e) => setUser(e.target.value)} placeholder={t('(from the URL)')} sx={{ ...fieldSx, flex: 1 }} />
            <TextField label={t('SSH key file (optional)')} size="small" value={identityFile} onChange={(e) => setIdentityFile(e.target.value)}
              placeholder="~/.ssh/id_ed25519" sx={{ ...fieldSx, flex: 2 }}
              slotProps={isElectron() ? { input: { endAdornment: (
                <InputAdornment position="end">
                  <IconButton size="small" title={t('Browse…')} onClick={() => browseKeyInto(setIdentityFile)} sx={{ color: 'var(--app-text-muted)' }}><FolderOpenIcon fontSize="small" /></IconButton>
                </InputAdornment>
              ) } } : undefined} />
          </Stack>
          <Typography sx={noteSx}>
            {t('Passphrases and passwords are never written into this file. When one is needed, MDP asks once and keeps it only on this computer, encrypted.')}
          </Typography>
          <Divider sx={{ borderColor: 'var(--app-border-subtle)' }} />
          <FormControlLabel
            control={<Checkbox size="small" checked={useJump} onChange={(e) => setUseJump(e.target.checked)} sx={{ color: 'var(--app-text-muted)' }} />}
            label={<Typography sx={{ fontSize: '0.85rem', color: 'var(--app-text-secondary)' }}>{t('Connect through a jump host (ProxyJump)')}</Typography>}
          />
          {useJump && (
            <>
              <Typography sx={{ ...noteSx, mt: -1 }}>
                {t('Off campus the server is reached through this host. The switch “connect directly” of this computer (the KJNAS links’ own) skips it. User and key default to the ones above.')}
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
            </>
          )}
          </>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ color: 'var(--app-text-muted)', textTransform: 'none' }}>{t('Cancel')}</Button>
        {movable.length > 0 && (
          <Button variant="outlined" onClick={() => save(true)} disabled={!canSubmit || busy} sx={{ textTransform: 'none' }}>
            {t('Move to this computer')}
          </Button>
        )}
        <Button variant="contained" onClick={() => save(false)} disabled={!canSubmit || busy}
          sx={{ textTransform: 'none', bgcolor: 'var(--app-accent)' }}>{busy ? t('Saving…') : (isEdit ? t('Save') : t('Create'))}</Button>
      </DialogActions>
    </>
  );
};

// ---------------------------------------------------------------------------------------
// What the person does when a link could not be read: trust a host key (after comparing its
// fingerprint), forget one that changed, enter a passphrase or a password for this computer.

interface ProblemProps {
  open: boolean;
  linkName: string;
  problem: LinkProblem | null;
  onClose: () => void;
  onResolved: () => void;      // read the link again
}

export const GitLinkProblemDialog: React.FC<ProblemProps> = (props) => (
  <Dialog open={props.open && !!props.problem} onClose={props.onClose} fullWidth maxWidth="sm" slotProps={{ paper: { sx: paperSx } }}>
    {props.open && props.problem && (
      <ProblemBody key={`${props.problem.code}|${props.problem.fingerprint || props.problem.keyPath || props.problem.user || ''}`} {...props} problem={props.problem} />
    )}
  </Dialog>
);

const ProblemBody: React.FC<ProblemProps & { problem: LinkProblem }> = ({ linkName, problem, onClose, onResolved }) => {
  useLang();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const who = problem.role === 'bastion' ? t('the jump host') : t('the git server');
  const where = `${problem.host || ''}${problem.port && problem.port !== 22 ? `:${problem.port}` : ''}`;
  const code = problem.code;

  const act = async (action: 'trust' | 'forget' | 'secret') => {
    setBusy(true); setError('');
    try {
      const req: Record<string, unknown> = { host: problem.host, port: problem.port, user: problem.user, role: problem.role };
      if (action === 'trust') req.fingerprint = problem.fingerprint;
      if (action === 'secret') {
        if (problem.need === 'passphrase') Object.assign(req, { kind: 'passphrase', keyPath: problem.keyPath, value });
        else Object.assign(req, { kind: 'password', value });
      }
      const r = await apiClient.sshAction(action, req);
      if (!r.ok) { setError(r.problem?.message || t('That did not work.')); return; }
      onClose();
      onResolved();
    } catch (e) {
      setError(String((e as Error)?.message || e));
    } finally {
      setBusy(false);
    }
  };

  let body: React.ReactNode;
  let actions: React.ReactNode;
  if (code === 'hostkey-unknown') {
    body = (
      <>
        <Typography sx={bodySx}>
          {t('This computer has not connected to {who} {where} before. Compare its host key with the one the administrator gives, then trust it. Nothing is sent before you do.', { who, where })}
        </Typography>
        <Typography sx={monoSx}>{problem.keyType ? `${problem.keyType} ` : ''}{problem.fingerprint}</Typography>
      </>
    );
    actions = <Button variant="contained" disabled={busy} onClick={() => act('trust')} sx={{ textTransform: 'none' }}>{t('Trust this key')}</Button>;
  } else if (code === 'hostkey-mismatch') {
    body = (
      <>
        <Typography sx={bodySx}>
          {t('The host key of {who} {where} is not the one this computer trusted. Forget the old key only when the administrator says the key was replaced; otherwise do not connect.', { who, where })}
        </Typography>
        {problem.expected && <Typography sx={monoSx}>{t('Trusted: {fp}', { fp: problem.expected })}</Typography>}
        {problem.fingerprint && <Typography sx={monoSx}>{t('Presented: {fp}', { fp: `${problem.keyType ? problem.keyType + ' ' : ''}${problem.fingerprint}` })}</Typography>}
      </>
    );
    actions = <Button variant="outlined" color="warning" disabled={busy} onClick={() => act('forget')} sx={{ textTransform: 'none' }}>{t('Forget the old key')}</Button>;
  } else if (code === 'no-secret' || (code === 'auth' && problem.need)) {
    const isPass = problem.need === 'passphrase';
    body = (
      <>
        <Typography sx={bodySx}>
          {isPass
            ? (problem.wrong
              ? t('The passphrase stored on this computer for the key {key} was not accepted. Enter it again.', { key: problem.keyPath || '' })
              : t('This computer has no passphrase for the key {key}. Enter it once: it is kept only on this computer, encrypted, and used by every link with this key.', { key: problem.keyPath || '' }))
            : (problem.wrong
              ? t('The password stored on this computer for {user}@{where} was not accepted. Enter it again.', { user: problem.user || '', where })
              : t('This computer has no password for {user}@{where}. Enter it (or an access token) once: it is kept only on this computer, encrypted.', { user: problem.user || '', where }))}
        </Typography>
        <TextField autoFocus size="small" type="password" label={isPass ? t('Passphrase') : t('Password or token')} value={value}
          onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && value) void act('secret'); }} sx={fieldSx} />
      </>
    );
    actions = <Button variant="contained" disabled={busy || !value} onClick={() => act('secret')} sx={{ textTransform: 'none' }}>{t('Keep on this computer')}</Button>;
  } else {
    body = (
      <>
        <Typography sx={bodySx}>{gitProblemText(problem)}</Typography>
        {problem.branches && problem.branches.length > 0 && (
          <Typography sx={noteSx}>{t('Branches of this repository: {list}', { list: problem.branches.join(', ') })}</Typography>
        )}
      </>
    );
    actions = <Button variant="contained" disabled={busy} onClick={() => { onClose(); onResolved(); }} sx={{ textTransform: 'none' }}>{t('Try again')}</Button>;
  }

  return (
    <>
      <DialogTitle>{problem.role === 'link' ? t('Link “{name}”', { name: linkName }) : t('Git link “{name}”', { name: linkName })}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ mt: 0.5 }}>
          {code !== 'hostkey-unknown' && code !== 'hostkey-mismatch' && code !== 'no-secret' && !(code === 'auth' && problem.need) ? null : (
            <Typography sx={noteSx}>{problem.message}</Typography>
          )}
          {body}
          {error && <Alert severity="error" sx={{ fontSize: '0.8rem' }}>{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ color: 'var(--app-text-muted)', textTransform: 'none' }}>{t('Cancel')}</Button>
        {actions}
      </DialogActions>
    </>
  );
};
