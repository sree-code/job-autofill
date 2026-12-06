import * as blob from "@vercel/blob";
import { makeAccountHandler } from "../lib/accounts.mjs";
// Large backups (resume included): let the platform hand us the raw body.
export const config = { api: { bodyParser: { sizeLimit: "4mb" } } };
const handler = makeAccountHandler(blob);
export default (req, res) => handler(req, res);
