import { createServerFn } from "@tanstack/react-start";
import { startSync, syncStatus } from "./sync";

/** Start replacing the stock list from the Screener screen (runs in the background). */
export const startScreenerSync = createServerFn({ method: "POST" }).handler(async () => startSync());

/** Progress of the current / last sync, polled by the page. */
export const getScreenerSyncStatus = createServerFn({ method: "GET" }).handler(async () => syncStatus());
