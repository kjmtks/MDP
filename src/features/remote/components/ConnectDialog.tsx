import { WEB_BASE } from '../../../api/base';
import React, { useState, useEffect } from 'react';
import { Dialog, DialogTitle, DialogContent, Typography, Box, IconButton, TextField, Button, MenuItem, ToggleButton, ToggleButtonGroup } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import QRCode from 'qrcode';
import type { RemoteView } from '../liveRemote';
import { t, tRich, useLang } from '../../../i18n';

interface ConnectDialogProps {
  open: boolean;
  onClose: () => void;
  channelId: string;
  token?: string;
  ipCandidates?: { name: string; address: string }[];
  port?: number | null;
  // What the device shows: pictures of the slides, or the live deck (HTML).
  view?: RemoteView;
  onViewChange?: (v: RemoteView) => void;
  liveSupported?: boolean;
}

export const ConnectDialog: React.FC<ConnectDialogProps> = ({ open, onClose, channelId, token, ipCandidates, port: embeddedPort, view = 'image', onViewChange, liveSupported = false }) => {
  useLang();
  const [copied, setCopied] = useState(false);
  const [qrCodeUrl, setQrCodeUrl] = useState('');

  const isEmbedded = !!(ipCandidates && ipCandidates.length && embeddedPort);

  // In Electron the app runs from file://, so default to the embedded server's LAN IP + port.
  const [hostOverride, setHostOverride] = useState<string | null>(null);
  const [portOverride, setPortOverride] = useState<string | null>(null);
  const hostname = hostOverride ?? (isEmbedded ? ipCandidates![0].address : window.location.hostname);
  const port = portOverride ?? (isEmbedded ? String(embeddedPort) : window.location.port);
  const setHostname = setHostOverride;
  const setPort = setPortOverride;

  const protocol = isEmbedded ? 'http:' : window.location.protocol;
  const tokenParam = token ? `&token=${encodeURIComponent(token)}` : '';
  const remoteUrl = `${protocol}//${hostname}${port ? ':' + port : ''}${WEB_BASE}/remote?channel=${channelId}${tokenParam}`;

  useEffect(() => {
    if (open) {
      QRCode.toDataURL(remoteUrl, { width: 400, margin: 2 })
        .then(url => setQrCodeUrl(url))
        .catch(err => console.error(err));
    }
  }, [open, remoteUrl, channelId]);

  const handleCopy = () => {
    navigator.clipboard.writeText(channelId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        {t('Connect Remote Device')}
        <IconButton
          aria-label={t('close')}
          onClick={onClose}
          sx={{ position: 'absolute', right: 8, top: 8 }}
        >
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 4, py: 2 }}>
          <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <Typography variant="subtitle1" fontWeight="bold">{t('Scan QR Code')}</Typography>
            {qrCodeUrl ? (
              <img src={qrCodeUrl} alt={t('QR Code')} style={{ width: '100%', maxWidth: '250px', border: '1px solid #ddd', borderRadius: 8 }} />
            ) : (
              <Box sx={{ width: 200, height: 200, bgcolor: '#eee', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{t('Generating...')}</Box>
            )}

            <Box sx={{ mt: 2, width: '100%' }}>
              <Typography variant="caption" color="textSecondary">
                {t('If the QR code doesn\'t work (e.g. localhost), change the IP:')}
              </Typography>
              {isEmbedded && ipCandidates!.length > 0 && (
                <TextField
                  select
                  label={t('Network (IP)')}
                  size="small"
                  fullWidth
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                  sx={{ mt: 0.5 }}
                >
                  {ipCandidates!.map((ip) => (
                    <MenuItem key={ip.address} value={ip.address}>{ip.address} — {ip.name}</MenuItem>
                  ))}
                </TextField>
              )}
              <Box sx={{ display: 'flex', gap: 1, mt: 0.5 }}>
                <TextField
                  label={t('Host / IP')}
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                  size="small"
                  fullWidth
                />
                <TextField
                  label={t('Port')}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  size="small"
                  sx={{ width: 80 }}
                />
              </Box>
            </Box>
          </Box>

          <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 3 }}>
            {onViewChange && (
              <Box>
                <Typography variant="subtitle1" fontWeight="bold" gutterBottom>
                  {t('The device shows')}
                </Typography>
                <ToggleButtonGroup exclusive size="small" value={view} onChange={(_e, v) => v && onViewChange(v as RemoteView)} aria-label={t('What the device shows')}>
                  <ToggleButton value="image" sx={{ textTransform: 'none', px: 2 }}>{t('Pictures of the slides')}</ToggleButton>
                  <ToggleButton value="live" disabled={!liveSupported} sx={{ textTransform: 'none', px: 2 }}>{t('Live slides')}</ToggleButton>
                </ToggleButtonGroup>
                <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
                  {view === 'live' ? t('The device draws the slides itself with this deck’s own fonts: builds, transitions, interactive modules (timers, videos…) and focus cues work there too. Only the files this deck uses are handed out — to devices of this presentation.') : t('Pictures drawn on this computer — any device, exactly as here, but each slide in its final state: no builds, interactive modules or focus cues.')}
                  {!liveSupported && t(' Live slides: in the web version for now.')}
                </Typography>
              </Box>
            )}
            <Box>
              <Typography variant="subtitle1" fontWeight="bold" gutterBottom>
                {t('Or Enter Token Manually')}
              </Typography>
              <Typography variant="body2" color="textSecondary" gutterBottom>
                {tRich('Open <0>/remote</0> on your device and enter this token:', { 0: <b /> })}
              </Typography>

              <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                <TextField
                  value={channelId}
                  variant="outlined"
                  fullWidth
                  InputProps={{
                    readOnly: true,
                    style: { fontFamily: 'monospace', fontSize: '1.2rem', letterSpacing: '0.1em', textAlign: 'center', backgroundColor: '#f5f5f5' }
                  }}
                />
                <Button
                  variant="contained"
                  onClick={handleCopy}
                  startIcon={<ContentCopyIcon />}
                  color={copied ? "success" : "primary"}
                  sx={{ minWidth: 100 }}
                >
                  {copied ? t('Copied') : t('Copy')}
                </Button>
              </Box>
            </Box>

            <Box>
              <Typography variant="caption" display="block" color="textSecondary">
                {t('Direct URL:')}
              </Typography>
              <Typography variant="body2" sx={{ fontFamily: 'monospace', wordBreak: 'break-all', bgcolor: '#f9f9f9', p: 1, borderRadius: 1, border: '1px solid #eee' }}>
                {remoteUrl}
              </Typography>
            </Box>
          </Box>
        </Box>
      </DialogContent>
    </Dialog>
  );
};