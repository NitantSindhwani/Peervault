import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/** @see https://opennext.js.org/cloudflare/configuration */
const openNextConfig = {
  ...defineCloudflareConfig(),
  buildCommand: "npm run build:next",
};

export default openNextConfig;
