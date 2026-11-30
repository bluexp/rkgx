import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const data = require("../../miniprogram/utils/learning-concept-data.js");
writeFileSync(new URL("../src/lib/learning-concept-data.json", import.meta.url), JSON.stringify(data) + "\n");
