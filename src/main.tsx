import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from '@/App';
import { initWebPwaSupport } from '@/platform/web/pwa-register';
import '@/styles/index.css';

initWebPwaSupport();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
