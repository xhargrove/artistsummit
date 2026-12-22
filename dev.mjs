import { spawn } from "node:child_process";
import { loadLocalEnv } from "./server.mjs";

loadLocalEnv();
const env = {
  ...process.env,
  PORT: process.env.PORT || "8787",
  HOST: "127.0.0.1",
  ALLOWED_ORIGINS:
    process.env.ALLOWED_ORIGINS ||
    "http://localhost:5173,http://127.0.0.1:5173",
};
const children = [
  spawn(process.execPath, ["server.mjs"], { stdio: "inherit", env }),
  spawn(process.execPath, ["node_modules/vite/bin/vite.js"], {
    stdio: "inherit",
    env: process.env,
  }),
];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 50);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
for (const child of children) {
  child.on("exit", (code, signal) => {
    if (!stopping && code) stop(code);
    if (!stopping && signal) stop(0);
  });
}
