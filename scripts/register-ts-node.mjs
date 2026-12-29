import { register } from "node:module";
import { pathToFileURL } from "node:url";

process.env.TS_NODE_PROJECT ??= "tsconfig.test.json";
// Parallel test processes share one compile cache file; a save during a read crashes node.
process.env.DISABLE_V8_COMPILE_CACHE ??= "1";

register("ts-node/esm", pathToFileURL("./"));
