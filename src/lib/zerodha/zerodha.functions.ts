import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { kiteCreateSession, kiteStatus } from "./kite";

/** Is Zerodha set up in .env, and is today's login still valid? */
export const getZerodhaStatus = createServerFn({ method: "GET" }).handler(async () => kiteStatus());

/** Called by /zerodha/callback with the request token from Zerodha's login redirect. */
export const connectZerodha = createServerFn({ method: "POST" })
  .inputValidator((input: { requestToken: string }) => z.object({ requestToken: z.string().trim().min(6).max(100).regex(/^[A-Za-z0-9]+$/) }).parse(input))
  .handler(async ({ data }) => kiteCreateSession(data.requestToken));
