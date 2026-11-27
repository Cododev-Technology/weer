import type { EvalCase } from "../types.js";
import { createCases } from "./create.js";
import { findCases } from "./find.js";
import { changeCases } from "./change.js";
import { deleteCases } from "./delete.js";
import { statsCases } from "./stats.js";
import { accountCases } from "./account.js";
import { safetyCases } from "./safety.js";

export const allCases: EvalCase[] = [
  ...createCases,
  ...findCases,
  ...changeCases,
  ...deleteCases,
  ...statsCases,
  ...accountCases,
  ...safetyCases,
];
