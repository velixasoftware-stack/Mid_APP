import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import './styles.css';
import { startResponsiveTables } from './utils/responsiveTables';
import { installMobileAppBridge } from './utils/nativeApp';

startResponsiveTables();
installMobileAppBridge(); // only does anything inside the Velixa LIMS mobile app

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
