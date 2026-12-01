import os from "node:os";
import path from "node:path";

const localApplicationData = path.join(os.homedir(), "AppData", "Local");
process.env.LOCALAPPDATA = localApplicationData;
process.env.PROMOBANK_ENV_FILE = path.join(localApplicationData, "PromobankWhatsAppBot", ".env");
process.env.BOT_HEALTH_FILE = path.join(process.cwd(), "runtime", "bot-health.json");

await import("./main.js");
