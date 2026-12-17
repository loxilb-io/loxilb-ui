// Real page and real grid; the card bodies and server-facing hooks are fixtures.
// CssBaseline as in App.tsx: the cards' border is inside their width there.
import React from 'react';
import {createRoot} from 'react-dom/client';
import CssBaseline from '@mui/material/CssBaseline';
import '../../../src/locales/i18n';
import DashboardPage from '../../../src/pages/DashboardPage';
createRoot(document.getElementById('root')).render(<><CssBaseline /><main style={{padding: 24}}><DashboardPage /></main></>);
