import React from "react";
import { createRoot } from "react-dom/client";
import Summit from "./summit";
import Organizer from "./organizer";
import Admin from "./admin";
import "./globals.css";
const url = import.meta.env.VITE_TICKET_URL || "";
const path = window.location.pathname;
createRoot(document.getElementById("root")).render(
  path === "/admin" ? (
    <Admin />
  ) : path === "/organizer" ? (
    <Organizer />
  ) : (
    <Summit link={/^https:\/\//.test(url) ? url : ""} />
  ),
);
