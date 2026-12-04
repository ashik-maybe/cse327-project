import { app } from "./app";
import { assertAiConfig, assertProductionSecrets, env } from "./env";

assertProductionSecrets();
assertAiConfig();

app.listen(env.port);
console.log(`CampBridge API listening on ${env.port}`);
