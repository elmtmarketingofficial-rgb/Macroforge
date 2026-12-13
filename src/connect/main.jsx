/* Entry for /connect (connect.html): the page an assistant sends the member to
   when they add MacroForge as a connector. Deliberately small — it does not
   load the app. */
import React from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { Connect } from './Connect.jsx';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Connect />
  </React.StrictMode>,
);
