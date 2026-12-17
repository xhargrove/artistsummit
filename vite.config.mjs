const api = process.env.SIGNUP_API || "http://127.0.0.1:8787";
export default {
  esbuild: { jsx: "automatic" },
  server: { proxy: { "/api": api } },
  preview: { proxy: { "/api": api } },
};
