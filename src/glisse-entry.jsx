import React from "react";
import { createRoot } from "react-dom/client";
import "./liquid-glass-compat.css";
import GlisseBridgeApp from "./GlisseBridgeApp.jsx";

function mountGlisseBridge() {
  const rootEl = document.getElementById("glisse-react-root");
  if (!rootEl || rootEl.dataset.mounted === "1") return;
  rootEl.dataset.mounted = "1";
  createRoot(rootEl).render(<GlisseBridgeApp />);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountGlisseBridge);
} else {
  mountGlisseBridge();
}
