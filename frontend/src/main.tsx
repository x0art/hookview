import React from "react";
import { createRoot } from "react-dom/client";
import { ToastsProvider } from "./hooks/useToasts";
import App from "./App";

// Import the design tokens first so all CSS variables (--canvas-bg, --fg-default,
// --font-sans, --border-default, --radius, --shadow-md, ...) are defined globally
// before any component CSS references them. Without this, every var() in
// chrome.css, log-table.css, modal.css, etc. is undefined and the app renders
// unstyled (browser defaults) despite JS mounting fine.
import "./tokens.css";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <ToastsProvider>
        <App />
      </ToastsProvider>
    </React.StrictMode>,
  );
}
