// Install browser WebSocket <-> MessagePort bridge BEFORE evaluating PiBot's renderer modules.
import "./web-bridge.ts";

await import("../renderer/main.tsx");
