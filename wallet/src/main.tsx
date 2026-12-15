import "@scarecrow/ui/styles.css";
import { TestNetworkBadge } from "@scarecrow/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

const root = document.getElementById("root");
if (!root) {
  throw new Error("index.html has no root element");
}
createRoot(root).render(
  <StrictMode>
    <main>
      <h1>Scarecrow</h1>
      <TestNetworkBadge />
    </main>
  </StrictMode>,
);
