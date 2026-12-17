import React from "react";
import { createRoot } from "react-dom/client";
import Summit from "./summit";
import "./globals.css";
const url = import.meta.env.VITE_TICKET_URL || "";
createRoot(document.getElementById("root")).render(
  <Summit link={/^https:\/\//.test(url) ? url : ""} />,
);
