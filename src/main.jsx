import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import App from './App';
import { store } from './app/store';
import './index.css';

// Remember where a visitor came from for the session, so an artist sign-up
// several pages later can still be credited to its campaign (utm_source).
try {
  const utm = new URLSearchParams(window.location.search).get('utm_source');
  if (utm) sessionStorage.setItem('ip_utm', utm.slice(0, 40));
} catch {
  /* storage blocked: attribution is optional */
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Provider store={store}>
      <App />
    </Provider>
  </React.StrictMode>
);
