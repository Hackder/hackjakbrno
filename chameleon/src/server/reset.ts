// `pnpm db:reset`: drop everything (faults included) and seed fresh data.
import { resetDatabase } from "./db/seed.ts";

resetDatabase("drop-faults");
console.log("Database re-created and seeded.");
