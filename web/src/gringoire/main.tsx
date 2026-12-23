import "../renamed";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/im-fell-double-pica/latin-400.css";
import "@fontsource/im-fell-double-pica/latin-400-italic.css";
import { fontStack } from "../fonts";
import { readPrefs } from "../prefs";
import { App } from "./App";
import "./gringoire.css";

// It is always night here. The lyric font still follows Verse's setting.
document.documentElement.dataset.theme = "dark";
document.documentElement.style.setProperty("--font-lyric", fontStack(readPrefs().font));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
