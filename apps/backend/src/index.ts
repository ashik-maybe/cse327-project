import { app } from "./app";
import { assertProductionSecrets, env } from "./env";

assertProductionSecrets();

app.listen(env.port);
console.log(`CampBridge API listening on ${env.port}`);
