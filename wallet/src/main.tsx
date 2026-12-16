import "@scarecrow/ui/styles.css";
import "./wallet.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { WalletState } from "./state";

const root = document.getElementById("root");
if (!root) {
  throw new Error("index.html has no root element");
}
createRoot(root).render(
  <StrictMode>
    <WalletState>
      <App />
    </WalletState>
  </StrictMode>,
);
