// Real page and real grid; the card bodies and server-facing hooks are fixtures.
import React from 'react';
import {createRoot} from 'react-dom/client';
import '../../../src/locales/i18n';
import DashboardPage from '../../../src/pages/DashboardPage';
createRoot(document.getElementById('root')).render(<main style={{padding: 24}}><DashboardPage /></main>);
