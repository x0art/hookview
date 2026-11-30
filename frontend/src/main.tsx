import React from "react";
import { createRoot } from "react-dom/client";
import { ToastsProvider } from "./hooks/useToasts";
import App from "./App";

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
