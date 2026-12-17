import React from 'react';
import { Box, Typography } from '@mui/material';
import { t, useLang } from '../../../i18n';

export const EmptyState: React.FC = React.memo(() => { useLang(); return (
  <Box sx={{
    height: '100%', width: '100%', display: 'flex', flexDirection: 'column',
    alignItems: 'center', justifyContent: 'center', bgcolor: '#202020', color: '#888', gap: 2
  }}>
    <Typography variant="h5" color="#ccc">{t('No File Selected')}</Typography>
    <Typography variant="body2">{t('Select a file from the list on the left to start editing.')}</Typography>
  </Box>
); });